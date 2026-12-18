// Firebase project binding for Appointly.
// Fill apiKey, messagingSenderId and appId from Firebase Console → Project settings → Your apps.
// Do not commit private service-account keys or SMTP credentials.
const firebaseConfig = {
  apiKey: "AIzaSyAeK_2vnYWJNWmtNsvjTaJGGAtBpzCDvU4",
  authDomain: "appointly-cloud-appointments.firebaseapp.com",
  projectId: "appointly-cloud-appointments",
  storageBucket: "appointly-cloud-appointments.firebasestorage.app",
  messagingSenderId: "20544879493",
  appId: "1:20544879493:web:791b83d10b47740368a2ec",
  measurementId: "G-EFHYPLDB9H"
}
;

// app.js reads window.FIREBASE_CONFIG (a top-level const is not a window property)
window.FIREBASE_CONFIG = firebaseConfig;
