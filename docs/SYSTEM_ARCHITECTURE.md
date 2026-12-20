# HerZone System Architecture

## Architectural Overview
HerZone follows a decoupled client-server architecture:
1. **Presentation Layer (`client/`):** React 19 + Vite single-page application structured around exactly 9 main pages (2 public, 7 authenticated inside a shared layout).
2. **Application & Real-Time Layer (`server/`):** Express.js REST APIs + Socket.IO server sharing a single HTTP server, protected by JWT authentication, rate limiters, Helmet security headers, and Zod input validation.
3. **Persistence Layer (`server/prisma/`):** PostgreSQL relational database accessed through Prisma ORM.

## Core Subsystems

### 1. Authentication & Isolation
- Passwords hashed with `bcryptjs` (12 salt rounds).
- Short-lived JWT access tokens (`Authorization: Bearer <token>`) paired with rotated, SHA-256-hashed `RefreshToken` records stored in PostgreSQL for real logout revocation.
- All user-owned resources derive ownership strictly from `req.user.id` verified by JWT middleware—never from frontend-supplied user IDs.

### 2. Scoped Live Location Sharing
- Browser `navigator.geolocation.watchPosition` runs **only** when `activeJourney.status === 'ACTIVE'` and `isLocationSharingActive === true`.
- Coordinates stream over authenticated Socket.IO (`location:update`) or fallback REST (`POST /api/locations`) and are stored in `LocationUpdate`.
- Ending a journey sets `isLocationSharingActive = false`, cancels pending check-in timers, and stops accepting location updates.

### 3. Adaptive Safety Monitoring (`safetyMonitoringService.js`)
Evaluates each incoming location point against modular, configurable thresholds:
- **Route Deviation:** Compares the coordinate's perpendicular distance against the decoded Google Maps `plannedPolyline` (or origin–destination corridor). Coarse GPS fixes (`accuracy > threshold / 2`) are ignored to avoid false positives.
- **Unexpected Prolonged Stop:** Checks whether consecutive coordinates over `unexpectedStopMinutes` remain within `unexpectedStopRadiusMeters` while still far from the destination (`> 120m`).
- **Missed Expected Arrival:** Background scheduler checks `ACTIVE` journeys past `expectedArrivalAt`.
- **Combined Risk Score:** Aggregates risk deltas into `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL` (`SafetyEvent` audit logs) and initiates non-alarmist `"Are you safe?"` check-ins.

### 4. Backend-Controlled Two-Minute Check-In Escalation (`checkInService.js`)
- Deadlines (`deadlineAt = now + CHECKIN_DEADLINE_MS`, default `120000ms`) are persisted in PostgreSQL (`SafetyCheckIn`).
- On server startup, `recoverPendingCheckInsOnStartup()` restores exact timers and processes any check-ins that expired while offline.
- Atomic conditional `updateMany` (`WHERE id = ? AND status = 'PENDING' AND escalationProcessed = false`) plus a `@unique` constraint on `EmergencyEvent.checkInId` prevents duplicate emergency escalations.

### 5. SOS Emergency Workflow (`sosService.js`)
- Creates an `EmergencyEvent` with an optional brief undo window (`undoWindowSeconds`, default `5s`) to prevent accidental triggers while allowing immediate dispatch (`POST /api/sos/:id/dispatch`).
- Dispatches notifications through configured SMTP/SMS providers and records honest delivery outcomes (`SENT`, `FAILED`, or `UNAVAILABLE`) in `deliveryLogs` and `Notification`.
