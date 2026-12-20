# HerZone Database Design (Firebase Cloud Firestore)

> **Migration Status (Stage 3):** This document defines the redesigned Cloud Firestore data model, `sharedJourneys` privacy architecture, composite indexes ([firestore.indexes.json](../firestore.indexes.json)), security rules ([firestore.rules](../firestore.rules)), and durable escalation model. Legacy PostgreSQL/Prisma artifacts remain temporarily in `server/prisma/` until Stage 9 cleanup.

---

## 1. Collection Overview (12 Collections)

1. `users/{uid}` — User profile keyed by Firebase Auth `uid` (no passwords stored).
2. `userSettings/{uid}` — Notification, sharing, and adaptive monitoring thresholds keyed by `uid`.
3. `emergencyContacts/{contactId}` — User-owned trusted contacts.
4. `journeys/{journeyId}` — Active and historical journeys, including denormalized `latestLocation` for dashboard reads.
5. `journeyContacts/{jcId}` — Journey-to-contact authorization links and `shareToken` references.
6. `sharedJourneys/{shareToken}` — **Dedicated privacy-preserving shared-view document** keyed by an unguessable 192-bit random `shareToken` (`base64url`).
7. `locationUpdates/{locationId}` — Separately queryable GPS trail points (never an unbounded array inside `journeys`) with 30-day TTL (`expiresAt`).
8. `safetyCheckIns/{checkInId}` — Backend-controlled `"Are you safe?"` prompts with 2-minute `deadlineAt` and `escalationProcessed` flag.
9. `safetyEvents/{eventId}` — Adaptive safety audit trail (`ROUTE_DEVIATION`, `UNEXPECTED_STOP`, `MISSED_ARRIVAL`, `RISK_ASSESSMENT`).
10. `emergencyEvents/{eventId}` — SOS and check-in escalation events. Check-in escalations use deterministic ID `checkin_${checkInId}` for at-most-once transaction safety.
11. `notifications/{notificationId}` — Persistent notification feed with delivery channel & delivery status.
12. `escalationTasks/{taskId}` — Durable scheduled execution records (`task_checkin_${checkInId}`) consumed by Cloud Functions / Cloud Tasks + Express recovery.

*(Obsolete Prisma models `RefreshToken` and `PasswordResetOtp` are eliminated because Firebase Authentication manages sessions, token revocation, and password resets natively.)*

---

## 2. Example Firestore Documents

### `users/{uid}`
```json
{
  "uid": "xY9aBc123...",
  "fullName": "Maya Lin",
  "email": "maya.lin@example.com",
  "phone": "+91 98765 43210",
  "profilePhotoUrl": null,
  "dateOfBirth": null,
  "gender": "Woman",
  "isVerified": true,
  "fcmTokens": ["fcm_device_token_1"],
  "createdAt": "2026-12-06T07:00:00.000Z",
  "updatedAt": "2026-12-06T07:00:00.000Z"
}
```

### `journeys/{journeyId}`
```json
{
  "userId": "xY9aBc123...",
  "originAddress": "Union Station, Gate B",
  "originAddressLower": "union station, gate b",
  "originLat": 12.9716,
  "originLng": 77.5946,
  "destinationAddress": "Oakwood Terrace, Apt 4B",
  "destinationAddressLower": "oakwood terrace, apt 4b",
  "destinationLat": 12.9822,
  "destinationLng": 77.6033,
  "travelMode": "PUBLIC_TRANSPORT",
  "routeDistanceMeters": 4200,
  "estimatedDurationMinutes": 18,
  "expectedDurationMinutes": 25,
  "plannedPolyline": "_p~iF~ps|U...",
  "routeSummary": "Market St & Oakwood Ave",
  "status": "ACTIVE",
  "isLocationSharingActive": true,
  "selectedContactIds": ["contact_1", "contact_2"],
  "latestLocation": {
    "latitude": 12.975,
    "longitude": 77.598,
    "accuracy": 12,
    "recordedAt": "2026-12-06T07:10:00.000Z"
  },
  "riskScore": 0,
  "riskLevel": "LOW",
  "startedAt": "2026-12-06T07:00:00.000Z",
  "expectedArrivalAt": "2026-12-06T07:25:00.000Z",
  "endedAt": null,
  "createdAt": "2026-12-06T07:00:00.000Z",
  "updatedAt": "2026-12-06T07:10:00.000Z"
}
```

### `sharedJourneys/{shareToken}` (Restricted Live Contact View)
```json
{
  "shareToken": "8fK2vL9q...",
  "journeyId": "journey_abc",
  "ownerUid": "xY9aBc123...",
  "travelerName": "Maya Lin",
  "contactId": "contact_1",
  "contactName": "Elena Patel",
  "originAddress": "Union Station, Gate B",
  "destinationAddress": "Oakwood Terrace, Apt 4B",
  "expectedArrivalAt": "2026-12-06T07:25:00.000Z",
  "status": "ACTIVE",
  "sharingActive": true,
  "latestLocation": {
    "latitude": 12.975,
    "longitude": 77.598,
    "accuracy": 12,
    "recordedAt": "2026-12-06T07:10:00.000Z"
  },
  "revokedAt": null,
  "createdAt": "2026-12-06T07:00:00.000Z",
  "updatedAt": "2026-12-06T07:10:00.000Z"
}
```

### `locationUpdates/{locationId}`
```json
{
  "journeyId": "journey_abc",
  "userId": "xY9aBc123...",
  "latitude": 12.975,
  "longitude": 77.598,
  "accuracy": 12,
  "speed": 4.5,
  "heading": 42,
  "recordedAt": "2026-12-06T07:10:00.000Z",
  "expiresAt": "2027-01-05T07:10:00.000Z"
}
```

### `safetyCheckIns/{checkInId}` & `escalationTasks/task_checkin_{checkInId}`
```json
{
  "journeyId": "journey_abc",
  "userId": "xY9aBc123...",
  "reason": "EXPECTED_ARRIVAL_EXCEEDED",
  "promptMessage": "Are you safe?",
  "status": "PENDING",
  "triggeredAt": "2026-12-06T07:25:05.000Z",
  "deadlineAt": "2026-12-06T07:27:05.000Z",
  "respondedAt": null,
  "escalatedAt": null,
  "escalationProcessed": false
}
```

---

## 3. Live Location Privacy & `sharedJourneys` Architecture

1. **No broad authenticated read access:** Authenticated users can read only documents where `resource.data.userId == request.auth.uid` (or `users/{uid}` where `uid == request.auth.uid`).
2. **Scoped `sharedJourneys/{shareToken}` documents:** When a journey starts, the Express backend generates one unguessable 192-bit `shareToken` per selected contact and writes a sanitized `sharedJourneys/{shareToken}` document via a batched write.
   - Owner email, phone, full contact list, password data, and unrelated trips are **never copied** into `sharedJourneys`.
   - `firestore.rules` sets `allow list: if false;` on `sharedJourneys` so collections cannot be queried or enumerated—only exact `get` by `shareToken` is allowed while `sharingActive == true && revokedAt == null`.
3. **Instant revocation on journey completion/cancellation:** When the user stops a journey (or revokes a contact share), the backend atomically updates all `sharedJourneys` docs for that journey to `{ sharingActive: false, status, latestLocation: null, revokedAt: now }`, immediately severing both Firestore rule `get` access and backend `/api/locations/shared/:shareToken` access.

---

## 4. Durable Two-Minute Escalation Design

1. When a `SafetyCheckIn` is created, the backend writes both `safetyCheckIns/{checkInId}` (with server-computed `deadlineAt`) and `escalationTasks/task_checkin_${checkInId}` (`status: 'SCHEDULED'`, `executeAt: deadlineAt`) inside a Firestore batch/transaction.
2. **Multiple durable execution layers (surviving Express restarts & browser closure):**
   - **Cloud Functions Scheduled Sweep (`functions/index.js` → `processDueCheckInEscalations`):** Runs independently in Google Cloud on a schedule, querying `safetyCheckIns` where `status == 'PENDING' && escalationProcessed == false && deadlineAt <= now`.
   - **Optional Cloud Tasks / Secured Express Escalation Endpoint:** Enqueues exact-deadline HTTP callbacks (`executeAt = deadlineAt`) to Express when `CLOUD_TASKS_QUEUE_PATH` is configured, backed by `FIREBASE_TASK_SECRET`.
   - **Express Startup Recovery & Interval Check:** Recovers pending tasks immediately on Express boot.
3. **Idempotent / Transactional Guarantee:** Every escalation executes inside `db.runTransaction(...)` checking `status === 'PENDING' && escalationProcessed === false` AND checking/creating `emergencyEvents/checkin_${checkInId}` by deterministic document ID. Duplicate emergency events are structurally prevented.

---

## 5. Location-Data Retention & Write Optimization

- Client GPS updates are throttled (`>= 10s`) and validated server-side (`POST /api/locations`) only while `journey.status === 'ACTIVE'`.
- `locationUpdates` stores an `expiresAt` timestamp (`recordedAt + 30 days`) compatible with a Firestore TTL policy on `locationUpdates.expiresAt`.
- Users can also clear past non-active journey coordinates immediately from Settings (`DELETE /api/settings/location-history`).
