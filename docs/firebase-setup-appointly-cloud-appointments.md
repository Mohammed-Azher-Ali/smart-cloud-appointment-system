# Firebase integration — appointly-cloud-appointments

## Project binding

The project is already selected in `.firebaserc` as `appointly-cloud-appointments`. Do not run `firebase use --add` unless you intend to change the alias.

## Complete the Web App config

1. Firebase Console → Project settings → General → Your apps.
2. If no web app exists, register one named `Appointly Web`.
3. Copy `apiKey`, `messagingSenderId`, `appId` and the exact `storageBucket` value into `public/firebase-config.js`. The project ID and auth domain are already filled in.
4. Save and verify no `PASTE_...` placeholders remain.

## Confirm services

- Authentication → Sign-in method → Email/Password: enabled.
- Firestore Database: `(default)` database exists.
- Firestore location: confirm the actual location in Firebase Console; Functions are configured for `asia-south1` (Mumbai). A different database region can increase latency and should be intentionally reviewed.
- Functions: billing-enabled (Blaze) project required for deployment and scheduled reminders. Set a Google Cloud budget alert before enabling billing.

## Windows PowerShell deployment

Run from this directory (the folder containing `firebase.json`):

```powershell
firebase login
firebase projects:list
# Confirm appointly-cloud-appointments appears
cd functions
npm install
cd ..
firebase deploy --only firestore:rules,firestore:indexes
```

Deploy backend after email parameters are configured (see below):

```powershell
firebase deploy --only functions
firebase deploy --only hosting
```

## SMTP parameters

Copy `functions/.env.example` to `functions/.env.appointly-cloud-appointments` and fill in SMTP_HOST, SMTP_PORT, SMTP_USER and MAIL_FROM. Set the password separately with `firebase functions:secrets:set SMTP_PASS` (for Gmail, use a Google App Password, not your normal account password). Never put the password in `public/` or commit the project-specific `.env` file. Then deploy Functions.

## First platform administrator

1. Register your own account through the Appointly web app.
2. Firebase Console → Firestore → `users` → open the document whose ID is your Firebase Authentication UID.
3. Change only the `role` field to `platformAdmin` using the trusted Firebase Console owner account.
4. Sign out and sign back in. The platform administration navigation should appear.

Do not let users set their own role from the client. The Cloud Functions use Firebase Admin SDK to assign business administrators.

## Local preview

```powershell
firebase emulators:start --only hosting,auth,firestore,functions
```

The app uses the live Firebase SDK by default; emulator connection wiring is a separate development task. For the first integration check, use the deployed Hosting preview or a local static server with the real project config. Do not treat an emulator start alone as proof the app is emulator-connected.

## Production safety

- Run the rules test plan before creating real customer data.
- Enable App Check after validating the app on the chosen hosting domain.
- Add `localhost` and the Hosting domain to Authentication authorized domains if needed.
- Configure SMTP and verify a real confirmation email and reminder.
- Check Functions logs and Firestore indexes after deployment.
