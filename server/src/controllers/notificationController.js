const { sendSuccess } = require('../utils/response');
const notificationService = require('../services/notificationService');

async function list(req, res) {
  const result = await notificationService.listNotifications({
    userId: req.user.uid,
    category: req.query.category || 'all',
  });

  return sendSuccess(res, {
    data: result.notifications,
    meta: { summary: result.summary },
  });
}

async function markRead(req, res) {
  const updated = await notificationService.markNotificationRead({
    userId: req.user.uid,
    notificationId: req.params.id,
  });

  return sendSuccess(res, {
    message: 'Notification marked as read.',
    data: updated,
  });
}

async function markAllRead(req, res) {
  const result = await notificationService.markAllNotificationsRead(req.user.uid);

  return sendSuccess(res, {
    message: `Marked ${result.updatedCount} notification(s) as read.`,
    data: { updatedCount: result.updatedCount },
  });
}

module.exports = {
  list,
  markRead,
  markAllRead,
};
