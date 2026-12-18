const admin = require('firebase-admin');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineString, defineSecret } = require('firebase-functions/params');
const { randomUUID } = require('crypto');
const nodemailer = require('nodemailer');

admin.initializeApp();
const db = admin.firestore();
const REGION = 'asia-south1';
const SMTP_HOST = defineString('SMTP_HOST', { default: '' });
const SMTP_PORT = defineString('SMTP_PORT', { default: '587' });
const SMTP_USER = defineString('SMTP_USER', { default: '' });
const SMTP_PASS = defineSecret('SMTP_PASS');
const MAIL_FROM = defineString('MAIL_FROM', { default: '' });
const APP_NAME = defineString('APP_NAME', { default: 'Appointly' });

// Turns unexpected exceptions into a readable error (and logs the full stack) instead of a bare "internal".
function guard(name, handler) {
  return async request => {
    try { return await handler(request); }
    catch (e) {
      if (e instanceof HttpsError) throw e;
      console.error(name + ' failed', e);
      throw new HttpsError('internal', name + ' failed: ' + (e.code || e.message || 'unknown error'));
    }
  };
}

async function requirePlatformAdmin(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in required.');
  const snap = await db.doc(`users/${request.auth.uid}`).get();
  if (!snap.exists || snap.data().role !== 'platformAdmin') throw new HttpsError('permission-denied', 'Platform administrator access required.');
  return snap.data();
}
function mailer() {
  if (!SMTP_HOST.value() || !SMTP_USER.value() || !SMTP_PASS.value()) return null;
  return nodemailer.createTransport({ host: SMTP_HOST.value(), port: Number(SMTP_PORT.value()), secure: Number(SMTP_PORT.value()) === 465, auth: { user: SMTP_USER.value(), pass: SMTP_PASS.value() } });
}
async function sendEmail(to, subject, html, text) {
  const transport = mailer();
  if (!transport) { console.warn('Email not sent: SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM are not configured.'); return false; }
  if (!to) return false;
  await transport.sendMail({ from: MAIL_FROM.value() || SMTP_USER.value(), to, subject, html, text });
  return true;
}

exports.createBusiness = onCall({ region: REGION }, guard('createBusiness', async request => {
  await requirePlatformAdmin(request);
  const { name, category, city = '', adminEmail, workingHours = {} } = request.data || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100 || typeof category !== 'string' || !category.trim() || category.trim().length > 60) throw new HttpsError('invalid-argument', 'Business name and category are required (maximum 100 and 60 characters).');
  const start = String(workingHours.start || '09:00');
  const end = String(workingHours.end || '18:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || start >= end) throw new HttpsError('invalid-argument', 'Working hours must be valid and closing time must be after opening time.');
  const email = String(adminEmail || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpsError('invalid-argument', 'Enter a valid business administrator email.');
  const ref = db.collection('businesses').doc();
  await ref.set({ name: name.trim(), category: category.trim(), city: String(city).trim(), adminEmail: email, adminUids: [], active: true, workingHours: { start, end }, timezone: 'Asia/Kolkata', createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: request.auth.uid });
  return { businessId: ref.id };
}));

exports.assignBusinessAdmin = onCall({ region: REGION }, guard('assignBusinessAdmin', async request => {
  await requirePlatformAdmin(request);
  const { businessId, email } = request.data || {};
  if (typeof businessId !== 'string' || typeof email !== 'string') throw new HttpsError('invalid-argument', 'Business and email are required.');
  const businessRef = db.doc(`businesses/${businessId}`);
  const business = await businessRef.get();
  if (!business.exists) throw new HttpsError('not-found', 'Business not found.');
  let target;
  try { target = await admin.auth().getUserByEmail(email.trim().toLowerCase()); }
  catch (e) { if (e.code === 'auth/user-not-found') throw new HttpsError('not-found', 'Ask this person to create an Appointly account first.'); throw e; }
  const userRef = db.doc(`users/${target.uid}`);
  const userSnap = await userRef.get();
  if (!userSnap.exists) throw new HttpsError('failed-precondition', 'The user profile is not ready yet. Ask them to sign in once.');
  if (userSnap.data().role === 'platformAdmin') throw new HttpsError('failed-precondition', 'A platform administrator cannot be reassigned as a business administrator.');
  const batch = db.batch();
  batch.update(businessRef, { adminUids: admin.firestore.FieldValue.arrayUnion(target.uid), adminEmail: target.email });
  batch.update(userRef, { role: 'businessAdmin', updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  await batch.commit();
  return { ok: true, uid: target.uid };
}));

exports.deleteBusiness = onCall({ region: REGION }, guard('deleteBusiness', async request => {
  await requirePlatformAdmin(request);
  const { businessId } = request.data || {};
  if (typeof businessId !== 'string' || !businessId.trim() || businessId.includes('/')) throw new HttpsError('invalid-argument', 'A valid business is required.');
  const ref = db.doc(`businesses/${businessId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Business not found.');
  const upcoming = await ref.collection('appointments').where('status', 'in', ['scheduled', 'confirmed']).where('startAt', '>=', admin.firestore.Timestamp.now()).count().get();
  if (upcoming.data().count > 0) throw new HttpsError('failed-precondition', `This business still has ${upcoming.data().count} upcoming appointment(s). Cancel or complete them first, then remove the business.`);
  const adminUids = snap.data().adminUids || [];
  const total = (await ref.collection('appointments').count().get()).data().count;
  // Removes the business document together with its services, slots and appointments.
  await db.recursiveDelete(ref);
  // Administrators who no longer manage any business go back to the customer role.
  for (const uid of adminUids) {
    const others = await db.collection('businesses').where('adminUids', 'array-contains', uid).limit(1).get();
    if (!others.empty) continue;
    const userRef = db.doc(`users/${uid}`);
    const user = await userRef.get();
    if (user.exists && user.data().role === 'businessAdmin') await userRef.update({ role: 'customer', updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  }
  console.log(`Business ${businessId} removed by ${request.auth.uid}; ${total} appointment record(s) deleted.`);
  return { ok: true, deletedAppointments: total };
}));

const emailShell = (title, body) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px"><h2>${title}</h2>${body}<p style="color:#667085;font-size:13px">— ${APP_NAME.value()}</p></div>`;

// A new booking starts as "scheduled"; the business confirms it afterwards.
exports.appointmentConfirmation = onDocumentCreated({ document: 'businesses/{businessId}/appointments/{appointmentId}', region: REGION, secrets: [SMTP_PASS] }, async event => {
  const a = event.data.data();
  if (!a.customerEmail) return;
  const business = (await db.doc(`businesses/${event.params.businessId}`).get()).data() || {};
  const when = `${a.date} at ${a.time}`;
  const html = emailShell(`${APP_NAME.value()} appointment scheduled`, `<p>Hello ${escapeHtml(a.customerName || 'there')},</p><p>Your appointment with <b>${escapeHtml(business.name || a.businessName || 'the business')}</b> is scheduled.</p><p><b>${escapeHtml(a.serviceName || 'Appointment')}</b><br>${escapeHtml(when)}</p><p>The business will confirm it shortly. You can reschedule or cancel from <i>My appointments</i> up to 2 hours before the start time.</p>`);
  try { await sendEmail(a.customerEmail, `Appointment scheduled — ${business.name || APP_NAME.value()}`, html, `Your appointment is scheduled: ${a.serviceName}, ${when}. The business will confirm it shortly.`); }
  catch (err) { console.error('Scheduled email failed', err); }
});

// Emails the customer when the business confirms, or when the customer reschedules.
exports.appointmentStatusEmail = onDocumentUpdated({ document: 'businesses/{businessId}/appointments/{appointmentId}', region: REGION, secrets: [SMTP_PASS] }, async event => {
  const before = event.data.before.data() || {};
  const after = event.data.after.data() || {};
  if (!after.customerEmail) return;
  const confirmed = before.status !== 'confirmed' && after.status === 'confirmed';
  const rescheduled = after.status === 'scheduled' && (before.date !== after.date || before.time !== after.time);
  if (!confirmed && !rescheduled) return;
  const business = (await db.doc(`businesses/${event.params.businessId}`).get()).data() || {};
  const name = business.name || after.businessName || 'the business';
  const when = `${after.date} at ${after.time}`;
  const subject = confirmed ? `Appointment confirmed — ${name}` : `Appointment rescheduled — ${name}`;
  const intro = confirmed
    ? `Good news — <b>${escapeHtml(name)}</b> has confirmed your appointment.`
    : `Your appointment with <b>${escapeHtml(name)}</b> was moved from ${escapeHtml(`${before.date} at ${before.time}`)}. It is scheduled again and the business will confirm the new time.`;
  const html = emailShell(subject, `<p>Hello ${escapeHtml(after.customerName || 'there')},</p><p>${intro}</p><p><b>${escapeHtml(after.serviceName || 'Appointment')}</b><br>${escapeHtml(when)}</p>`);
  try { await sendEmail(after.customerEmail, subject, html, `${confirmed ? 'Confirmed' : 'Rescheduled'}: ${after.serviceName}, ${when}.`); }
  catch (err) { console.error('Status email failed', err); }
});

exports.sendAppointmentReminders = onSchedule({ schedule: 'every 10 minutes', timeZone: 'Asia/Kolkata', region: REGION, memory: '256MiB', secrets: [SMTP_PASS] }, async () => {
  const now = admin.firestore.Timestamp.now();
  const windowEnd = admin.firestore.Timestamp.fromMillis(now.toMillis() + 130 * 60 * 1000);
  const windowStart = admin.firestore.Timestamp.fromMillis(now.toMillis() + 110 * 60 * 1000);
  const businesses = await db.collection('businesses').where('active', '==', true).get();
  for (const businessDoc of businesses.docs) {
    const q = await businessDoc.ref.collection('appointments')
      .where('status', 'in', ['scheduled', 'confirmed'])
      .where('startAt', '>=', windowStart)
      .where('startAt', '<=', windowEnd).get();
    for (const doc of q.docs) {
      const claimToken = randomUUID();
      const claimed = await db.runTransaction(async tx => {
        const fresh = await tx.get(doc.ref);
        if (!fresh.exists) return false;
        const current = fresh.data();
        const claimExpiry = current.reminderClaimExpiresAt;
        if (!['scheduled', 'confirmed'].includes(current.status) || current.reminderSentAt ||
            (claimExpiry && claimExpiry.toMillis() > Date.now())) return false;
        tx.update(doc.ref, {
          reminderClaimToken: claimToken,
          reminderClaimExpiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + 15 * 60 * 1000)
        });
        return true;
      });
      if (!claimed) continue;
      try {
        const a = (await doc.ref.get()).data() || {};
        const businessName = businessDoc.data().name || APP_NAME.value();
        const sent = await sendEmail(
          a.customerEmail,
          `Reminder: appointment coming up with ${businessName}`,
          `<p>Hello ${escapeHtml(a.customerName || 'there')},</p><p>This is a reminder of your <b>${escapeHtml(a.serviceName || 'appointment')}</b> on <b>${escapeHtml(a.date)} at ${escapeHtml(a.time)}</b>.</p><p>— ${APP_NAME.value()}</p>`,
          `Reminder: ${a.serviceName} on ${a.date} at ${a.time}.`
        );
        await db.runTransaction(async tx => {
          const fresh = await tx.get(doc.ref);
          if (!fresh.exists || fresh.data().reminderClaimToken !== claimToken) return;
          if (sent) {
            tx.update(doc.ref, {
              reminderSentAt: admin.firestore.FieldValue.serverTimestamp(),
              reminderChannel: 'email',
              reminderClaimToken: admin.firestore.FieldValue.delete(),
              reminderClaimExpiresAt: admin.firestore.FieldValue.delete()
            });
          } else {
            tx.update(doc.ref, {
              reminderClaimToken: admin.firestore.FieldValue.delete(),
              reminderClaimExpiresAt: admin.firestore.FieldValue.delete()
            });
          }
        });
      } catch (err) {
        console.error('Reminder failed', doc.id, err);
        await db.runTransaction(async tx => {
          const fresh = await tx.get(doc.ref);
          if (fresh.exists && fresh.data().reminderClaimToken === claimToken) {
            tx.update(doc.ref, {
              reminderClaimToken: admin.firestore.FieldValue.delete(),
              reminderClaimExpiresAt: admin.firestore.FieldValue.delete()
            });
          }
        });
      }
    }
  }
});

function escapeHtml(value) { return String(value || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
