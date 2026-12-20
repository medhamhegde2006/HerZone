const { getConfig } = require('../config/env');
const { getFirebaseAdminConfigStatus } = require('../config/firebaseAdmin');
const checkInService = require('./checkInService');
const userService = require('./userService');

const DEFAULT_ORPHAN_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

let schedulerTimer = null;
let inFlightTick = null;
let lastOrphanCleanupAt = 0;

/**
 * Executes one idempotent safety check-in, expiration escalation, and periodic
 * orphaned-account cleanup cycle. Guards against overlapping concurrent executions.
 */
async function runSafetySchedulerTick({
  db = null,
  auth = null,
  forceOrphanCleanup = false,
  orphanCleanupIntervalMs = DEFAULT_ORPHAN_CLEANUP_INTERVAL_MS,
} = {}) {
  if (inFlightTick) {
    return { skipped: true, reason: 'tick_in_progress' };
  }

  const run = (async () => {
    const overdueTriggered = await checkInService.checkOverdueJourneys(db);
    const expiredEscalated = await checkInService.processExpiredCheckIns(db);

    let recoveredOrphans = [];
    const now = Date.now();
    if (forceOrphanCleanup || now - lastOrphanCleanupAt >= orphanCleanupIntervalMs) {
      lastOrphanCleanupAt = now;
      const recovery = await userService.recoverOrphanedAccountDeletions(db, auth);
      recoveredOrphans = recovery?.recoveredUids || [];
    }

    return {
      skipped: false,
      overdueCount: overdueTriggered.length,
      escalatedCount: expiredEscalated.length,
      recoveredOrphanCount: recoveredOrphans.length,
    };
  })();

  inFlightTick = run;
  try {
    return await run;
  } finally {
    inFlightTick = null;
  }
}

function startSafetyScheduler({ intervalMs } = {}) {
  if (schedulerTimer) {
    return schedulerTimer;
  }

  const status = getFirebaseAdminConfigStatus();
  if (!status.configured) {
    return null;
  }

  const { checkInSchedulerIntervalMs } = getConfig();
  const effectiveIntervalMs = Number(intervalMs || checkInSchedulerIntervalMs || 30000);

  // Run initial orphan cleanup + escalation pass immediately on boot without crashing on transient errors
  runSafetySchedulerTick({ forceOrphanCleanup: true }).catch((err) => {
    console.warn('[HerZone Scheduler Warning]', err?.message || err);
  });

  schedulerTimer = setInterval(() => {
    runSafetySchedulerTick().catch((err) => {
      console.warn('[HerZone Scheduler Warning]', err?.message || err);
    });
  }, effectiveIntervalMs);

  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }

  return schedulerTimer;
}

function stopSafetyScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

function resetSchedulerForTests() {
  stopSafetyScheduler();
  inFlightTick = null;
  lastOrphanCleanupAt = 0;
}

module.exports = {
  runSafetySchedulerTick,
  startSafetyScheduler,
  stopSafetyScheduler,
  resetSchedulerForTests,
};
