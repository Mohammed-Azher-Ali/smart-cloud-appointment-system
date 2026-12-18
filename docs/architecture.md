# Architecture and design notes

## Multi-tenant strategy

One Firebase project hosts multiple businesses. Business-specific operational data is nested under `businesses/{businessId}`. This makes the tenant boundary explicit in every query and in every Firestore rule. The platform administrator can manage all tenants; a business administrator can access only business documents whose `adminUids` list contains their UID; customers can read and modify only their own appointment records, subject to the permitted status transition.

## Booking consistency

A booking writes two documents in one Firestore transaction:

1. `businesses/{businessId}/slots/{date_time}` — unique lock for a business/date/time.
2. `businesses/{businessId}/appointments/{appointmentId}` — customer and appointment record.

The transaction reads the slot before writing. If another customer has already reserved the same slot, the transaction fails. Security rules also use `getAfter()` to require the matching appointment and slot to be created together.

## Roles

- `platformAdmin`: trusted project owner role, provisioned manually in Firestore by the Firebase project owner for the first account. Callable Functions require this role for platform-wide mutations.
- `businessAdmin`: assigned by a platform-admin callable function. `adminUids` on the business document defines the tenant access list.
- `customer`: default role on account creation. Cannot self-assign elevated roles.

## Notification flow

- Booking-created Firestore trigger sends the confirmation email.
- Scheduled Cloud Function runs every ten minutes and queries scheduled and confirmed appointments in a roughly two-hour reminder window. It writes `reminderSentAt` after successful email delivery to avoid duplicate reminders.

## Future extension points

Add a staff collection and staff-specific availability, exception/holiday documents, tenant-level notification preferences, reporting aggregates, audit events, App Check enforcement, payment webhooks and a business onboarding workflow.
