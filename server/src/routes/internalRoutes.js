const crypto = require('crypto');
const express = require('express');
const { asyncHandler, sendSuccess } = require('../utils/response');
const { ForbiddenError, ServiceUnavailableError } = require('../utils/errors');
const checkInService = require('../services/checkInService');
const userService = require('../services/userService');

const router = express.Router();

function requireInternalTaskSecret(req, _res, next) {
  const configuredSecret = (process.env.FIREBASE_TASK_SECRET || '').trim();
  if (!configuredSecret) {
    throw new ServiceUnavailableError(
      'Internal scheduler endpoint is disabled because FIREBASE_TASK_SECRET is not configured.'
    );
  }

  const provided = String(req.headers['x-herzone-task-secret'] || '');
  const a = Buffer.from(configuredSecret);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ForbiddenError('Invalid internal scheduler secret');
  }

  return next();
}

router.use(requireInternalTaskSecret);

router.post(
  '/process-escalations',
  asyncHandler(async (_req, res) => {
    const overdueTriggered = await checkInService.checkOverdueJourneys();
    const expiredEscalated = await checkInService.processExpiredCheckIns();
    const orphanRecovery = await userService.recoverOrphanedAccountDeletions();

    return sendSuccess(res, {
      message: 'Durable escalation & recovery pass completed.',
      data: {
        overdueCheckInsTriggered: overdueTriggered.length,
        expiredCheckInsEscalated: expiredEscalated.length,
        recoveredOrphanAccounts: orphanRecovery.recoveredUids.length,
      },
    });
  })
);

router.post(
  '/cleanup-orphaned-deletions',
  asyncHandler(async (_req, res) => {
    const result = await userService.recoverOrphanedAccountDeletions();
    return sendSuccess(res, {
      message: 'Orphaned account cleanup completed.',
      data: result,
    });
  })
);

module.exports = router;
