# Initial test plan (execute and record actual outcomes)

| ID | Test | Expected result |
|---|---|---|
| AUTH-01 | Register a new customer | Profile created with `customer` role |
| AUTH-02 | Attempt to set own role to platformAdmin | Firestore rejects the update |
| TEN-01 | Customer reads another customer's appointment | Access denied |
| TEN-02 | Business admin A reads business B appointments | Access denied |
| TEN-03 | Platform admin creates a business | Business document created |
| TEN-04 | Platform admin assigns an existing user as business admin | UID added to business admin list and role updated |
| PRIV-01 | Unauthenticated visitor reads a slot document | Only date/time and opaque appointment ID are present; no customer UID/email/name |
| PRIV-02 | Customer attempts to write customerUid into a slot document | Firestore rejects the write |
| BOOK-01 | Customer books an available slot | Appointment and slot lock created atomically |
| BOOK-02 | Two customers book the same business/date/time concurrently | Only one transaction succeeds |
| BOOK-03 | Customer cancels own appointment more than two hours before start | Appointment cancelled and slot released |
| BOOK-04 | Customer attempts cancellation within two hours of appointment | Firestore rejects the cancellation |
| BIZ-01 | Business admin completes an appointment | Status becomes completed |
| EMAIL-01 | Booking created with SMTP configured | Confirmation email received |
| REM-01 | Appointment enters the reminder window | One reminder email sent and reminder timestamp stored |

Run rules tests with Firebase Emulator Suite before deployment. Confirm the public slot document schema contains no customer identifiers or contact details. Record date, environment, input, actual result, screenshot/log evidence and pass/fail for each test. These are test cases, not claimed test results.

## Automated rules tests

From the project root, run:

```powershell
npm install
npm run test:rules
```

This starts the Firestore Emulator for the test run and executes `tests/firestore.rules.test.cjs`. The tests use a demo project ID and do not read or write the production database. Review actual test output and capture it for the project report; do not report a pass until the command has completed successfully.
