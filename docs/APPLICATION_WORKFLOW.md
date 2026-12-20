# HerZone Application Workflow

## Primary End-to-End Travel Safety Flow
1. **Register & Login:** User creates an account (Full Name, Email, Phone, Password) and receives a JWT session.
2. **Configure Emergency Contacts:** User adds trusted contacts on the Emergency Contacts page (or inline during journey planning).
3. **Plan & Start Journey:**
   - User grants browser geolocation (or enters coordinates manually) and chooses destination (via Google Places Autocomplete when configured).
   - Selects travel mode, expected duration, and trusted contacts.
   - Backend validates ownership, saves the `Journey` (`ACTIVE`) and `JourneyContact` records, enables `isLocationSharingActive`, records initial coordinates, and notifies selected contacts.
4. **Live Tracking & Adaptive Monitoring:**
   - Frontend watches browser geolocation strictly during the active journey and emits updates via Socket.IO.
   - Backend evaluates route deviation and unexpected stops against configurable thresholds and logs `SafetyEvent` records.
5. **Safety Check-in & Two-Minute Escalation:**
   - When expected arrival is exceeded (or an anomaly occurs), backend creates a `SafetyCheckIn` with `deadlineAt = now + 2 minutes` and pushes `checkin:required`.
   - **I'm Safe:** Marks `SAFE`, stops escalation.
   - **I Need Help:** Marks `HELP_REQUESTED` and immediately creates an `EmergencyEvent` + notifies contacts.
   - **No Response Within 2 Minutes:** Backend scheduler detects expiry, atomically marks `NO_RESPONSE`, creates a single `EmergencyEvent`, and dispatches notifications.
6. **Stop Journey:**
   - User confirms Stop Journey. Backend sets status to `COMPLETED` or `CANCELLED`, sets `isLocationSharingActive = false`, cancels pending check-in timers, notifies contacts, and archives the trip in Journey History.

## Independent SOS Emergency Flow
1. User clicks the red circular **SOS** button on the Dashboard.
2. Client captures latest available GPS coordinates (non-blocking if denied) and calls `POST /api/sos/trigger`.
3. Backend creates an `EmergencyEvent` (`PENDING_UNDO` for 5 seconds, or immediate dispatch via "Send Alert Now").
4. If not cancelled within the undo window, backend transitions to `ACTIVE`, notifies emergency contacts via configured channels, and records delivery logs.
