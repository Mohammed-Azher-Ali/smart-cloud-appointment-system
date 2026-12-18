# Appointly — Smart Multi-Business Appointment Management

A cloud-based, multi-tenant appointment scheduling application built with HTML, CSS, JavaScript and Firebase. It is designed as a fresh implementation informed by the supplied ABC Booking App source code and the BCA major-project proposal.

## What is included

- Customer portal: discover businesses, view services, choose a date/time, book, review and cancel appointments.
- Business console: view business bookings, complete/cancel appointments, manage services, and see operational metrics.
- Platform administration: create business workspaces, assign business administrators, and view platform-level counts.
- Multi-tenant Firestore data layout: `businesses/{businessId}/services`, `slots`, and `appointments`.
- Atomic Firestore transaction for booking + slot reservation to prevent double booking.
- Cloud Functions: business creation, business-admin assignment, confirmation emails and scheduled email reminders.
- Firestore security rules to separate platform, business-admin and customer access.

## Technology

- Frontend: HTML5, CSS3, vanilla JavaScript
- Authentication: Firebase Authentication (Email/Password)
- Database: Cloud Firestore
- Backend: Firebase Cloud Functions (Node.js 22)
- Hosting: Firebase Hosting
- Analytics: in-dashboard operational counts and Chart.js 7-day / 30-day booking trends.

## 1. Create a Firebase project

1. Firebase project: `appointly-cloud-appointments` (already created).
2. Add a Web App and copy its configuration into `public/firebase-config.js`; the project ID and auth domain are prefilled.
3. Enable **Authentication → Sign-in method → Email/Password**.
4. Create the default Firestore database.
5. Install Node.js 22 LTS, npm and Firebase CLI: `npm install -g firebase-tools`.
6. Run `firebase login`.
7. Copy `.firebaserc.example` to `.firebaserc` and replace the project ID.

The Firebase web configuration is public client configuration, not an authorization boundary. Firestore Rules are the access-control boundary. Enable Firebase App Check before production use.

## 2. Install and deploy

From the project root:

```bash
firebase use --add
cd functions
npm install
cd ..
firebase deploy --only firestore:rules,firestore:indexes,functions,hosting
```

The Cloud Functions deployment and scheduled reminder workflow require a billing-enabled Google Cloud project (Blaze plan). Review current Firebase pricing, quotas and budget alerts before enabling billing. The current project is configured for Node.js 22 and bound to `appointly-cloud-appointments` in `.firebaserc`.

The rules have been revised so public slot reads expose only date, time and an opaque appointment document ID; customer UIDs are not stored in public slot documents. Run `npm install` and `npm run test:rules` from the project root to execute the included Firestore Rules unit tests against the emulator before production use.

## 3. Configure email

Copy `functions/.env.example` to the Firebase Functions parameter file for your project (for example `functions/.env.YOUR_PROJECT_ID`) and set SMTP_HOST, SMTP_PORT, SMTP_USER and MAIL_FROM. Store the SMTP password with `firebase functions:secrets:set SMTP_PASS` (use a Google App Password for Gmail, not your normal account password). Keep all secrets out of the `public/` directory and source control.

Deploy functions again after setting the values:

```bash
firebase deploy --only functions
```

Email confirmation is triggered after a booking is created. The scheduled reminder checks every 10 minutes and sends one email around 2 hours before the appointment. Delivery requires valid SMTP credentials and an enabled billing plan for scheduled functions.

## 4. Bootstrap the first Platform Admin

1. Open the deployed site and create your own account using Email/Password.
2. In Firebase Console → Firestore → `users`, find the document whose ID is your Firebase Authentication UID.
3. Change its `role` field from `customer` to `platformAdmin` using the Firebase Console (trusted project owner action).
4. Sign out and sign back in. The Platform Admin menu will appear.

Do not provide a client-side role editor. The platform role is intentionally not self-assignable through Firestore Rules.

## 5. Create a business and assign its admin

1. Sign in as Platform Admin.
2. Open **Platform administration → Add business**.
3. The business administrator must first create an Appointly account and sign in once.
4. In the business directory, choose **Manage**, enter that user's account email, and assign them.
5. Sign in as the business administrator. The Business Console becomes available.
6. Add services in the Business Console.

A business admin is granted access to only the business whose `adminUids` array contains their UID. A person assigned to multiple businesses can administer each assigned workspace.

## Data model

```text
users/{uid}
  displayName, email, role: customer | businessAdmin | platformAdmin

businesses/{businessId}
  name, category, city, active, adminEmail, adminUids[], workingHours, timezone

businesses/{businessId}/services/{serviceId}
  name, price, durationMinutes, active

businesses/{businessId}/slots/{YYYY-MM-DD_HH:mm}
  date, time, appointmentId, customerUid

businesses/{businessId}/appointments/{appointmentId}
  businessId, businessName, serviceId, serviceName, price, durationMinutes,
  customerUid, customerName, customerEmail, date, time, startAt,
  notes, status, createdAt, reminderSentAt
```

## Audit notes on the supplied source ZIP

The supplied source was a single-business Firebase app using Firebase JS SDK 8, top-level `bookings` and `slots` collections, and a manually assigned `admin` role. Its booking transaction atomically wrote a booking and slot lock, which is a useful concurrency-control pattern retained in this rebuild. The old `firestore.rules` did not model business tenancy, and the archive included references to a `functions/` directory in `firebase.json` and README but did not contain the application Functions source directory. The ZIP did contain `emailOtp.js` and a Nodemailer package, but those alone are not a deployable Functions codebase. The new project therefore uses a new tenant-scoped schema and deployable Functions source.

## Known limitations in this first implementation

- Appointment slots are generated in 30-minute increments from each business's configured opening/closing hours. Per-day exceptions, holidays, staff calendars and service-specific slot durations are not yet implemented.
- The dashboard currently includes operational counts and 7-day / 30-day business booking trends; a monthly summary and downloadable reports are future increments.
- Customer sign-in uses email/password in this increment; password reset and stricter email-verification enforcement should be added before production.
- The scheduled reminder currently sends email only. WhatsApp/SMS requires a provider account, approved templates and additional configuration.
- Payment integration, public business profile pages, business onboarding approval, audit logs, exportable reports and custom domains are future increments.
- This is a development baseline, not a production-certified service. Test security rules with the Firebase Emulator Suite and validate SMTP delivery before using real customers.

## Academic project evidence

Keep screenshots of the real deployed screens, Firebase collection structure, rule tests, booking conflict test, email delivery, reminder execution logs and user feedback. Do not invent survey results or test outcomes in the BCA report.


## Version 4 hotfix
- Guarded the Sign Out handler when Firebase Auth is not initialized.
- Sign Out is hidden until a user session is authenticated.
- Unauthenticated users are directed to the sign-in/create-account modal before accessing booking, appointments, or admin views.
- When Firebase configuration is missing, the setup prompt remains the expected first step; fill `public/firebase-config.js` with the actual Web App config before registration can work.
#   A p p o i n t l y - S m a r t - S c h e d u l i n g  
 