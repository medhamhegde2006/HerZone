# HerZone REST API & Socket.IO Documentation

Base URL: `http://localhost:5000/api`  
All protected endpoints require header: `Authorization: Bearer <accessToken>`

## 1. Authentication (`/api/auth`)
- `POST /register` — `{ fullName, email, phone, password, confirmPassword }` → `201` `{ user, accessToken, refreshToken }`
- `POST /login` — `{ email, password, rememberMe }` → `200` `{ user, accessToken, refreshToken }`
- `POST /refresh` — `{ refreshToken }` → `200` rotated tokens
- `POST /logout` *(auth)* — `{ refreshToken? }` → revokes refresh token(s)
- `POST /change-password` *(auth)* — `{ currentPassword, newPassword, confirmNewPassword }`
- `POST /forgot-password` — `{ email }` → sends 6-digit OTP via SMTP (`503` if SMTP unconfigured)
- `POST /verify-otp` — `{ email, otp }`
- `POST /reset-password` — `{ email, otp, newPassword, confirmNewPassword }`

## 2. Users & Dashboard (`/api/users`)
- `GET /me` *(auth)* — Current user profile + emergency contacts + counts
- `PUT /me` *(auth)* — `{ fullName, phone, dateOfBirth?, gender?, profilePhotoUrl? }`
- `DELETE /me` *(auth)* — Permanently deletes user account and cascade records
- `GET /dashboard` *(auth)* — Aggregated active journey, contact/journey counts, recent trips, unread notifications, latest check-in, active SOS

## 3. Emergency Contacts (`/api/contacts`)
- `GET /` *(auth)* — Optional `?search=` query
- `POST /` *(auth)* — `{ name, phone, relationship, email?, isPrimary? }` → `201`
- `PUT /:id` *(auth)* — Update owned contact
- `DELETE /:id` *(auth)* — Deletes owned contact (`409` if attached to an active/emergency journey)

## 4. Journeys (`/api/journeys`)
- `POST /` *(auth)* — Start journey `{ originAddress, originLat, originLng, destinationAddress, destinationLat, destinationLng, travelMode, routeDistanceMeters?, estimatedDurationMinutes?, expectedDurationMinutes, plannedPolyline?, routeSummary?, contactIds[] }` → `201`
- `GET /active` *(auth)* — Current `ACTIVE` journey or `null`
- `GET /` *(auth)* — Journey history with `?status=`, `?dateRange=7d|30d|all`, `?search=` + summary metrics
- `GET /:id` *(auth)* — Full journey details including contacts, check-ins, safety events, and emergency events
- `POST /:id/stop` *(auth)* — `{ status: "COMPLETED" | "CANCELLED" }` — stops sharing and cancels pending check-ins

## 5. Locations (`/api/locations`)
- `POST /` *(auth)* — `{ journeyId, latitude, longitude, accuracy?, speed?, heading? }` (only allowed while `ACTIVE`)
- `GET /journey/:journeyId` *(auth)* — Stored location updates for owned journey
- `GET /shared/:shareToken` — Authorized selected-contact read-only lookup (`sharingActive: false` once journey stops)

## 6. Safety Check-ins (`/api/check-ins`)
- `GET /` *(auth)* — User's check-in history
- `GET /pending` *(auth)* — Active `PENDING` check-in + `meta.serverTime`
- `POST /journey/:journeyId/trigger` *(auth)* — Manually initiate a safety check-in for an active journey
- `POST /:id/respond` *(auth)* — `{ response: "SAFE" | "HELP_REQUESTED" }` (single-use before backend 2-min deadline)

## 7. SOS Emergency (`/api/sos`)
- `GET /` *(auth)* — User's emergency events
- `POST /trigger` *(auth)* — `{ journeyId?, latitude?, longitude?, undoWindowSeconds? }` → `201`
- `POST /:id/cancel` *(auth)* — Cancel while `PENDING_UNDO`
- `POST /:id/dispatch` *(auth)* — Immediately dispatch notifications for `PENDING_UNDO` event
- `POST /:id/resolve` *(auth)* — Mark `ACTIVE` event resolved

## 8. Notifications (`/api/notifications`)
- `GET /` *(auth)* — `?category=all|journey|checkin|emergency` + summary counts
- `PATCH /:id/read` *(auth)* — Mark single notification read
- `PATCH /read-all` *(auth)* — Mark all notifications read

## 9. Settings (`/api/settings`)
- `GET /` *(auth)* — User settings, active sharing status, and notification provider configuration status
- `PUT /` *(auth)* — Update notification toggles and adaptive thresholds
- `DELETE /location-history` *(auth)* — Delete stored `LocationUpdate` points for non-active journeys

## Socket.IO Events
- Handshake auth: `{ auth: { token } }` (or `{ auth: { shareToken } }` for selected contact)
- Client → Server: `journey:subscribe`, `journey:unsubscribe`, `location:update`
- Server → Client: `notification:new`, `journey:started`, `journey:stopped`, `journey:risk-updated`, `location:updated`, `checkin:required`, `checkin:resolved`, `checkin:escalated`, `sos:activated`, `sos:updated`
