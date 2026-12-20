# HerZone — A Privacy-Preserving Adaptive Safety Journey and Emergency Response System

HerZone is a full-stack women's personal safety and journey-monitoring web application built with React + Vite, Node.js + Express, Firebase Authentication, Cloud Firestore, Firebase Cloud Messaging (FCM), and Firebase Cloud Functions v2.

## Key Capabilities
- **Firebase Authentication:** Email/password registration, login, persistence (`onAuthStateChanged`), password reset emails, and backend ID-token verification (`verifyIdToken`).
- **Active-Journey-Only Privacy:** Browser Geolocation tracks coordinates strictly while a journey is `ACTIVE` or `EMERGENCY`, writing throttled updates to Cloud Firestore and token-gated projections in `sharedJourneys/{shareToken}`.
- **Journey-Specific Location Sharing:** Selected emergency contacts receive unique 192-bit `shareToken` links (`/shared/:shareToken`) that stream live snapshots via Firestore listeners and revoke immediately when a journey ends or is manually revoked.
- **Adaptive Safety Monitoring & Risk Scoring:** Evaluates accurate GPS readings against planned routes (ignoring coarse GPS inaccuracies), detects prolonged unexpected stops away from destination, flags overdue arrivals, and computes an explainable `riskScore` (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`).
- **Durable Safety Check-in Escalation:** Two-minute `"Are you safe?"` check-ins backed by transactional Firestore updates (`escalationTasks` + Firebase Cloud Functions v2 `processDueCheckInEscalations`) and idempotent `emergencyEvents/checkin_${checkInId}` creation.
- **Manual SOS Alerting:** Prominent SOS buttons on the Dashboard and Active Journey screens with a 5-second accidental-tap undo window, duplicate SOS prevention, latest coordinate capture, and transparent SMS/Email/Push delivery logs.
- **Notifications & Push:** In-app Firestore real-time notification feed, unread badge counter, Firebase Cloud Messaging (FCM) Web Push (`firebase-messaging-sw.js`), plus optional SMTP Email & Webhook SMS contact alerts.

## Technology Stack
- **Frontend:** React 19, Vite, JavaScript, React Router DOM, Axios, Firebase Web SDK (`11.10.0`), Lucide React, Modular CSS
- **Backend:** Node.js (`v22.20.0`), Express.js, Firebase Admin SDK (`14.5.1`), Zod, Nodemailer
- **Database & Realtime:** Firebase Cloud Firestore + Real-time `onSnapshot` Listeners
- **Authentication & Messaging:** Firebase Authentication & Firebase Cloud Messaging (FCM)
- **Durable Scheduling:** Firebase Cloud Functions v2 (`functions/index.js`) + `/api/internal/process-escalations`
- **Maps & Geolocation:** Google Maps Platform (Maps JS, Places, Directions), Browser Geolocation API

## Project Structure
```text
HerZone/
├── client/                     # React + Vite frontend
│   ├── public/
│   │   └── firebase-messaging-sw.js
│   └── src/
│       ├── components/         # ProtectedRoute, PublicOnlyRoute, CheckInModal, SosModal, GoogleMapView
│       ├── config/firebase.js  # Firebase Web SDK (Auth, Firestore, FCM)
│       ├── context/            # AuthContext, SafetyContext (Firestore listeners, GPS tracking, FCM)
│       ├── pages/              # Landing, Auth, Dashboard, StartJourney, Contacts, History, Notifications, Profile, Settings, SharedJourney
│       └── services/api.js     # Axios client attaching verified Firebase ID tokens
├── server/                     # Node.js + Express + Firebase Admin API
│   └── src/
│       ├── config/             # env.js, firebaseAdmin.js, firestoreDb.js
│       ├── controllers/        # Auth, User, Contact, Journey, Location, CheckIn, SOS, Notification, Settings
│       ├── middleware/         # Firebase ID-token auth middleware, rateLimiter, errorHandler
│       ├── models/             # firestoreSchema.js (12 collections)
│       ├── routes/             # Express route modules (+ internal scheduler/recovery routes)
│       └── services/           # Business logic & Firestore transactions
├── functions/                  # Firebase Cloud Functions v2 (scheduled check-in escalation & orphan cleanup)
├── firestore.rules             # Strict owner-only & token-gated Firestore Security Rules
├── firestore.indexes.json      # Composite Firestore indexes
└── firebase.json               # Firestore, Functions, and Emulator configuration
```

## Configuration & Local Setup

### 1. Frontend Configuration (`client/.env`)
Copy `client/.env.example` to `client/.env` and set your Firebase Web App credentials from **Firebase Console -> Project Settings -> Your Apps**:
- `VITE_API_BASE_URL=http://localhost:5000/api`
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_VAPID_KEY` (optional; required for browser FCM push notifications)
- `VITE_GOOGLE_MAPS_API_KEY` (optional; enables Maps JS, Places Autocomplete, and Directions)
- `VITE_USE_FIREBASE_EMULATORS=false` (set `true` when running against local Firebase Emulators)

### 2. Backend Configuration (`server/.env`)
Copy `server/.env.example` to `server/.env` and configure Firebase Admin SDK:
- **Option A (Recommended local ADC):** Set `FIREBASE_PROJECT_ID` and download a Firebase Admin service account JSON to `./server/serviceAccountKey.json` (`GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json`). Never commit this file.
- **Option B (Env vars):** Set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`.
- **Option C (Emulators):** Run tests or local dev with Firebase Auth + Firestore Emulators (`127.0.0.1:9099` and `127.0.0.1:8080`).
- Optional integrations:
  - `FIREBASE_TASK_SECRET`: shared secret protecting `POST /api/internal/process-escalations`
  - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`: Email alerts
  - `SMS_PROVIDER_WEBHOOK_URL`, `SMS_PROVIDER_API_KEY`: SMS alerts

### 3. Install & Run Locally
```bash
# Backend
cd server && npm install && npm run dev

# Frontend (in another terminal)
cd client && npm install && npm run dev
```

## Verification & Tests
- **Backend Unit Tests:** `cd server && npm test`
- **Firebase Emulator Integration Tests:**
  `firebase emulators:exec --project herzone-b91aa --only "auth,firestore" "npm --prefix server run test -- tests/firebaseEmulator.auth.test.js tests/firebaseEmulator.stage5.test.js tests/firebaseEmulator.stage6to8.test.js"`
- **Frontend Tests:** `cd client && npm test`
- **Frontend Production Build:** `cd client && npm run build`

## Deployment Checklist
1. Deploy Firestore rules & indexes: `firebase deploy --only firestore:rules,firestore:indexes`
2. Deploy Cloud Functions v2 (`functions/`): `cd functions && npm install` then `firebase deploy --only functions`
3. Build frontend (`cd client && npm run build`) for static hosting (Firebase Hosting / Vercel / Netlify).
4. Host Express backend (`server/`) on Cloud Run / Render / Railway with `FIREBASE_*` Admin credentials configured as environment secrets.

## Honest Operational Limitations
- **Browser Geolocation:** Browser-based location tracking depends on granted permissions, network availability, and keeping the browser tab active. Web browsers do not guarantee continuous tracking after the tab or browser is closed/suspended.
- **Emergency Services:** HerZone alerts user-selected emergency contacts and logs emergency events in Cloud Firestore; it does **not** automatically dial police, ambulance, or public emergency services.
- **Two-Wheeler Routing:** Google Directions API approximates two-wheeler trips using driving routes where native two-wheeler routing is unavailable.
