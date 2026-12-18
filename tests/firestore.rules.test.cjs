const fs = require('node:fs');
const path = require('node:path');
const { before, after, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require('@firebase/rules-unit-testing');
const {
  collection, doc, getDoc, setDoc, updateDoc, runTransaction,
  Timestamp, serverTimestamp
} = require('firebase/firestore');

const PROJECT_ID = 'appointly-cloud-appointments';
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8')
    }
  });
});

after(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users/alice'), { uid:'alice', email:'alice@example.com', displayName:'Alice', role:'customer' });
    await setDoc(doc(db, 'users/bob'), { uid:'bob', email:'bob@example.com', displayName:'Bob', role:'customer' });
    await setDoc(doc(db, 'users/adminA'), { uid:'adminA', email:'adminA@example.com', displayName:'Admin A', role:'businessAdmin' });
    await setDoc(doc(db, 'users/platform'), { uid:'platform', email:'platform@example.com', displayName:'Platform', role:'platformAdmin' });
    await setDoc(doc(db, 'businesses/bizA'), { name:'Business A', active:true, adminUids:['adminA'], workingHours:{start:'09:00',end:'18:00'} });
    await setDoc(doc(db, 'businesses/bizB'), { name:'Business B', active:true, adminUids:['adminB'], workingHours:{start:'09:00',end:'18:00'} });
    await setDoc(doc(db, 'businesses/bizA/services/serviceA'), { name:'Consultation', price:500, durationMinutes:30, active:true });
    await setDoc(doc(db, 'businesses/bizA/appointments/otherAppointment'), { customerUid:'bob', status:'confirmed' });
    await setDoc(doc(db, 'businesses/bizA/slots/2030-01-01_09:00'), { date:'2030-01-01', time:'09:00', appointmentId:'otherAppointment' });
  });
});

test('a customer cannot promote their own profile to platform admin', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(updateDoc(doc(db, 'users/alice'), { role:'platformAdmin' }));
});

test('public slot reads expose no customer identifiers', async () => {
  const db = env.unauthenticatedContext().firestore();
  const snap = await assertSucceeds(getDoc(doc(db, 'businesses/bizA/slots/2030-01-01_09:00')));
  assert.equal(snap.data().customerUid, undefined);
  assert.equal(snap.data().customerEmail, undefined);
  assert.equal(snap.data().appointmentId, 'otherAppointment');
});

test('a client cannot add customer PII to a public slot document', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(setDoc(doc(db, 'businesses/bizA/slots/2030-01-02_09:00'), {
    date:'2030-01-02', time:'09:00', appointmentId:'fake', customerUid:'alice'
  }));
});

test('a customer cannot read another customer appointment', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(getDoc(doc(db, 'businesses/bizA/appointments/otherAppointment')));
});

test('a business administrator cannot read a different business workspace', async () => {
  const db = env.authenticatedContext('adminA', { email:'adminA@example.com' }).firestore();
  await assertFails(getDoc(doc(db, 'businesses/bizB/appointments/privateAppointment')));
});

test('a valid customer booking atomically creates a private appointment and a PII-free slot lock', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const appointmentId = 'aliceAppointment';
  const slotRef = doc(db, 'businesses/bizA/slots/2030-01-03_10:00');
  const appointmentRef = doc(db, `businesses/bizA/appointments/${appointmentId}`);
  const startAt = Timestamp.fromDate(new Date('2030-01-03T10:00:00+05:30'));
  await assertSucceeds(runTransaction(db, async tx => {
    const slot = await tx.get(slotRef);
    assert.equal(slot.exists(), false);
    tx.set(slotRef, { date:'2030-01-03', time:'10:00', appointmentId, createdAt:serverTimestamp() });
    tx.set(appointmentRef, {
      businessId:'bizA', businessName:'Business A', serviceId:'serviceA', serviceName:'Consultation',
      price:500, durationMinutes:30, customerUid:'alice', customerName:'Alice',
      customerEmail:'alice@example.com', date:'2030-01-03', time:'10:00', startAt,
      notes:'', status:'scheduled', createdAt:serverTimestamp(), reminderSentAt:null
    });
  }));
  const slotSnap = await getDoc(slotRef);
  assert.equal(slotSnap.data().customerUid, undefined);
  assert.equal(slotSnap.data().appointmentId, appointmentId);
});

// ---- scheduled -> confirmed flow and rescheduling ----
async function seedAppointment(status = 'scheduled', startAt = Timestamp.fromDate(new Date('2030-02-01T10:00:00+05:30'))) {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'businesses/bizA/appointments/aliceAppt'), {
      businessId:'bizA', businessName:'Business A', serviceId:'serviceA', serviceName:'Consultation',
      price:500, durationMinutes:30, customerUid:'alice', customerName:'Alice', customerEmail:'alice@example.com',
      date:'2030-02-01', time:'10:00', startAt, notes:'', status, reminderSentAt:null
    });
    await setDoc(doc(db, 'businesses/bizA/slots/2030-02-01_10:00'), { date:'2030-02-01', time:'10:00', appointmentId:'aliceAppt' });
  });
}

test('a business admin can confirm a scheduled appointment, then complete it', async () => {
  await seedAppointment('scheduled');
  const db = env.authenticatedContext('adminA', { email:'adminA@example.com' }).firestore();
  const ref = doc(db, 'businesses/bizA/appointments/aliceAppt');
  await assertSucceeds(updateDoc(ref, { status:'confirmed', confirmedAt:serverTimestamp(), updatedAt:serverTimestamp() }));
  await assertSucceeds(updateDoc(ref, { status:'completed', updatedAt:serverTimestamp() }));
});

test('a business admin cannot complete an appointment that was never confirmed', async () => {
  await seedAppointment('scheduled');
  const db = env.authenticatedContext('adminA', { email:'adminA@example.com' }).firestore();
  await assertFails(updateDoc(doc(db, 'businesses/bizA/appointments/aliceAppt'), { status:'completed', updatedAt:serverTimestamp() }));
});

test('a customer cannot confirm their own appointment', async () => {
  await seedAppointment('scheduled');
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(updateDoc(doc(db, 'businesses/bizA/appointments/aliceAppt'), { status:'confirmed' }));
});

test('a customer can reschedule atomically and the booking returns to scheduled', async () => {
  await seedAppointment('confirmed');
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const ref = doc(db, 'businesses/bizA/appointments/aliceAppt');
  await assertSucceeds(runTransaction(db, async tx => {
    await tx.get(ref);
    tx.set(doc(db, 'businesses/bizA/slots/2030-02-02_11:00'), { date:'2030-02-02', time:'11:00', appointmentId:'aliceAppt', createdAt:serverTimestamp() });
    tx.delete(doc(db, 'businesses/bizA/slots/2030-02-01_10:00'));
    tx.update(ref, {
      date:'2030-02-02', time:'11:00', startAt:Timestamp.fromDate(new Date('2030-02-02T11:00:00+05:30')),
      status:'scheduled', previousDate:'2030-02-01', previousTime:'10:00',
      rescheduledAt:serverTimestamp(), updatedAt:serverTimestamp(), reminderSentAt:null
    });
  }));
});

test('a customer cannot move an appointment without locking the new slot', async () => {
  await seedAppointment('scheduled');
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(updateDoc(doc(db, 'businesses/bizA/appointments/aliceAppt'), {
    date:'2030-02-02', time:'11:00', startAt:Timestamp.fromDate(new Date('2030-02-02T11:00:00+05:30')),
    status:'scheduled', previousDate:'2030-02-01', previousTime:'10:00', rescheduledAt:serverTimestamp(), updatedAt:serverTimestamp(), reminderSentAt:null
  }));
});

test('a customer cannot reschedule into a slot someone else already holds', async () => {
  await seedAppointment('scheduled');
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const ref = doc(db, 'businesses/bizA/appointments/aliceAppt');
  await assertFails(runTransaction(db, async tx => {
    await tx.get(ref);
    tx.set(doc(db, 'businesses/bizA/slots/2030-01-01_09:00'), { date:'2030-01-01', time:'09:00', appointmentId:'aliceAppt', createdAt:serverTimestamp() });
    tx.delete(doc(db, 'businesses/bizA/slots/2030-02-01_10:00'));
    tx.update(ref, {
      date:'2030-01-01', time:'09:00', startAt:Timestamp.fromDate(new Date('2030-01-01T09:00:00+05:30')),
      status:'scheduled', previousDate:'2030-02-01', previousTime:'10:00', rescheduledAt:serverTimestamp(), updatedAt:serverTimestamp(), reminderSentAt:null
    });
  }));
});

test('a customer cannot cancel within 2 hours of the start time', async () => {
  await seedAppointment('scheduled', Timestamp.fromMillis(Date.now() + 60 * 60 * 1000));
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(updateDoc(doc(db, 'businesses/bizA/appointments/aliceAppt'), { status:'cancelled', cancelledAt:serverTimestamp() }));
});

test('profile settings: a user can update their own name, phone, photo and preferences but not their role', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertSucceeds(updateDoc(doc(db, 'users/alice'), { displayName:'Alice K', phone:'+91 90000 00000', photoURL:'data:image/jpeg;base64,AAAA', preferences:{ theme:'dark', accent:'teal', scale:'110', timeFormat:'24', reminders:true }, updatedAt:serverTimestamp() }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { preferences:{ theme:'dark', isAdmin:true } }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { displayName:'' }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { role:'platformAdmin' }));
});

test('dashboard layout preference: valid shape saves, extra keys or oversized lists are rejected', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertSucceeds(updateDoc(doc(db, 'users/alice'), { preferences:{ theme:'light', dashboard:{ order:['stats','banner'], hidden:['next'] } }, updatedAt:serverTimestamp() }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { preferences:{ dashboard:{ order:[], hidden:[], role:'platformAdmin' } } }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { preferences:{ dashboard:{ order:Array.from({ length: 13 }, (_, i) => 's' + i), hidden:[] } } }));
});

// ---- blacklisted businesses ----
async function blacklistBizA() {
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'businesses/bizA'), { name:'Business A', active:true, blacklisted:true, adminUids:['adminA'], workingHours:{start:'09:00',end:'18:00'} });
  });
}

test('blacklisted business: admin keeps read access but cannot confirm, complete or cancel bookings', async () => {
  await seedAppointment('scheduled');
  await blacklistBizA();
  const db = env.authenticatedContext('adminA', { email:'adminA@example.com' }).firestore();
  const ref = doc(db, 'businesses/bizA/appointments/aliceAppt');
  await assertSucceeds(getDoc(ref));
  await assertFails(updateDoc(ref, { status:'confirmed', confirmedAt:serverTimestamp(), updatedAt:serverTimestamp() }));
  await assertFails(updateDoc(ref, { status:'cancelled', cancelledAt:serverTimestamp(), updatedAt:serverTimestamp() }));
});

test('blacklisted business: admin cannot add or change services', async () => {
  await blacklistBizA();
  const db = env.authenticatedContext('adminA', { email:'adminA@example.com' }).firestore();
  await assertFails(setDoc(doc(db, 'businesses/bizA/services/newService'), { name:'New', price:100, durationMinutes:30, active:true }));
  await assertFails(updateDoc(doc(db, 'businesses/bizA/services/serviceA'), { active:false }));
});

test('a business admin cannot blacklist or un-blacklist their own business', async () => {
  const db = env.authenticatedContext('adminA', { email:'adminA@example.com' }).firestore();
  await assertFails(updateDoc(doc(db, 'businesses/bizA'), { blacklisted:true }));
  await blacklistBizA();
  await assertFails(updateDoc(doc(db, 'businesses/bizA'), { blacklisted:false }));
});

test('a platform admin can blacklist a business and can still act on its bookings', async () => {
  await seedAppointment('scheduled');
  const db = env.authenticatedContext('platform', { email:'platform@example.com' }).firestore();
  await assertSucceeds(updateDoc(doc(db, 'businesses/bizA'), { blacklisted:true, blacklistReason:'Policy violation', blacklistedAt:serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(db, 'businesses/bizA/appointments/aliceAppt'), { status:'confirmed', confirmedAt:serverTimestamp(), updatedAt:serverTimestamp() }));
});

async function bookingAttempt(db, o = {}) {
  const {
    uid = 'alice', email = 'alice@example.com', name = 'Alice', apptId = 'newBooking',
    date = '2030-03-01', time = '10:00', serviceId = 'serviceA', serviceName = 'Consultation',
    price = 500, duration = 30, slotDuration = duration
  } = o;
  const slot = { date, time, appointmentId:apptId, createdAt:serverTimestamp() };
  if (slotDuration !== null) slot.durationMinutes = slotDuration;
  return runTransaction(db, async tx => {
    tx.set(doc(db, `businesses/bizA/slots/${date}_${time}`), slot);
    tx.set(doc(db, `businesses/bizA/appointments/${apptId}`), {
      businessId:'bizA', businessName:'Business A', serviceId, serviceName, price, durationMinutes:duration,
      customerUid:uid, customerName:name, customerEmail:email, date, time,
      startAt:Timestamp.fromDate(new Date(`${date}T${time}:00+05:30`)), notes:'', status:'scheduled',
      createdAt:serverTimestamp(), reminderSentAt:null
    });
  });
}

const BOB = { uid:'bob', email:'bob@example.com', name:'Bob', apptId:'bobBooking' };

test('control: a customer can book an active business', async () => {
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertSucceeds(bookingAttempt(db));
});

test('a customer cannot book a blacklisted business', async () => {
  await blacklistBizA();
  const db = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  await assertFails(bookingAttempt(db));
});

// ---- concurrent booking of the same slot ----
test('two customers cannot book the same slot (second attempt is refused)', async () => {
  const alice = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const bob = env.authenticatedContext('bob', { email:'bob@example.com' }).firestore();
  await assertSucceeds(bookingAttempt(alice));
  await assertFails(bookingAttempt(bob, BOB));
});

test('two customers booking the same slot at the same moment: exactly one succeeds', async () => {
  const alice = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const bob = env.authenticatedContext('bob', { email:'bob@example.com' }).firestore();
  const results = await Promise.allSettled([bookingAttempt(alice), bookingAttempt(bob, BOB)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected').length, 1);
});

test('customers can still book different slots of the same business', async () => {
  const alice = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const bob = env.authenticatedContext('bob', { email:'bob@example.com' }).firestore();
  await assertSucceeds(bookingAttempt(alice));
  await assertSucceeds(bookingAttempt(bob, { ...BOB, time:'11:00' }));
});

async function seedLongService() {
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'businesses/bizA/services/serviceLong'), { name:'Long session', price:900, durationMinutes:60, active:true });
  });
}

test('the slot lock must record the real service duration (used for overlap checks)', async () => {
  await seedLongService();
  const alice = env.authenticatedContext('alice', { email:'alice@example.com' }).firestore();
  const longBooking = { serviceId:'serviceLong', serviceName:'Long session', price:900, duration:60 };
  await assertFails(bookingAttempt(alice, { ...longBooking, slotDuration:30 }));
  await assertFails(bookingAttempt(alice, { ...longBooking, slotDuration:null }));
  await assertSucceeds(bookingAttempt(alice, { ...longBooking, slotDuration:60 }));
});
