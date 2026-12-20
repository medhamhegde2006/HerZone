const nodemailer = require('nodemailer');
const { getConfig } = require('../config/env');
const { getFirebaseAdminConfigStatus, getMessagingClient } = require('../config/firebaseAdmin');
const { requireDb, serializeDoc } = require('../config/firestoreDb');
const { COLLECTIONS } = require('../models/firestoreSchema');
const { NotFoundError } = require('../utils/errors');

const CATEGORY_MAP = Object.freeze({
  journey: ['JOURNEY_STARTED', 'JOURNEY_COMPLETED', 'ROUTE_DEVIATION', 'UNEXPECTED_STOP'],
  checkin: ['SAFETY_CHECKIN_REQUIRED', 'USER_CONFIRMED_SAFE'],
  emergency: ['HELP_REQUESTED', 'EMERGENCY_ALERT_SENT', 'NO_RESPONSE_RECEIVED', 'SOS_ACTIVATED'],
});

function isSmtpConfigured() {
  const { smtp } = getConfig();
  return Boolean(smtp.host && smtp.user && smtp.pass);
}

function isFcmConfigured() {
  const status = getFirebaseAdminConfigStatus();
  return Boolean(
    status.configured &&
      (status.mode === 'SERVICE_ACCOUNT_ENV' || status.mode === 'APPLICATION_DEFAULT_CREDENTIALS')
  );
}

function getNotificationProviderStatus() {
  const fcmReady = isFcmConfigured();
  return {
    inApp: { configured: true, provider: 'Cloud Firestore + Realtime Listeners' },
    push: {
      configured: fcmReady,
      provider: fcmReady
        ? 'Firebase Cloud Messaging (FCM)'
        : 'Graceful fallback (configure Firebase Admin service account for live FCM push)',
    },
    email: {
      configured: isSmtpConfigured(),
      provider: isSmtpConfigured()
        ? `SMTP (${getConfig().smtp.host})`
        : 'Not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS)',
    },
    sms: {
      configured: false,
      mode: 'MANUAL_DEVICE_APP',
      provider: 'Manual SMS app redirection (opens device SMS app from SOS dialog)',
    },
  };
}

async function sendEmail({ to, subject, text, html }) {
  if (!to) {
    return { channel: 'EMAIL', status: 'UNAVAILABLE', reason: 'Recipient email address not provided' };
  }
  if (!isSmtpConfigured()) {
    return { channel: 'EMAIL', status: 'UNAVAILABLE', reason: 'SMTP email provider is not configured on the server' };
  }

  const { smtp } = getConfig();
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  try {
    const info = await transporter.sendMail({
      from: smtp.from,
      to,
      subject,
      text,
      html,
    });
    return { channel: 'EMAIL', status: 'SENT', messageId: info.messageId };
  } catch (err) {
    return { channel: 'EMAIL', status: 'FAILED', reason: err.message };
  }
}

async function sendFcmPushToUser({ db, userId, title, body, data = {}, messagingOverride = null }) {
  if (!isFcmConfigured() && !messagingOverride) {
    return { status: 'UNAVAILABLE', reason: 'FCM Admin credentials not configured' };
  }

  const messaging = messagingOverride || getMessagingClient();
  if (!messaging) {
    return { status: 'UNAVAILABLE', reason: 'Messaging client unavailable' };
  }

  const userRef = db.collection(COLLECTIONS.USERS).doc(userId);
  const userSnap = await userRef.get();
  const tokens = userSnap.exists && Array.isArray(userSnap.data()?.fcmTokens)
    ? userSnap.data().fcmTokens.filter(Boolean)
    : [];

  if (tokens.length === 0) {
    return { status: 'UNAVAILABLE', reason: 'No registered FCM device tokens for user' };
  }

  const stringData = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v !== undefined && v !== null) {
      stringData[k] = String(v);
    }
  }

  try {
    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: stringData,
    });

    const invalidTokens = [];
    (response.responses || []).forEach((r, idx) => {
      const code = r?.error?.code;
      if (
        !r.success &&
        (code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token')
      ) {
        invalidTokens.push(tokens[idx]);
      }
    });

    if (invalidTokens.length > 0) {
      const remaining = tokens.filter((t) => !invalidTokens.includes(t));
      await userRef.set({ fcmTokens: remaining, updatedAt: new Date() }, { merge: true });
    }

    return {
      status: response.successCount > 0 ? 'SENT' : 'FAILED',
      successCount: response.successCount,
      failureCount: response.failureCount,
    };
  } catch (err) {
    return { status: 'FAILED', reason: err.message };
  }
}

async function createAndEmitNotification(
  {
    userId,
    journeyId = null,
    emergencyEventId = null,
    checkInId = null,
    type,
    title,
    message,
    deliveryChannel = 'IN_APP',
    deliveryStatus = 'DELIVERED',
    metadata = null,
    sendPush = true,
  },
  dbOverride = null,
  messagingOverride = null
) {
  const db = requireDb(dbOverride);
  const now = new Date();
  const notifRef = db.collection(COLLECTIONS.NOTIFICATIONS).doc();

  const docData = {
    userId,
    journeyId,
    emergencyEventId,
    checkInId,
    type,
    title,
    message,
    deliveryChannel,
    deliveryStatus,
    metadata: metadata || null,
    isRead: false,
    createdAt: now,
  };

  await notifRef.set(docData);

  if (sendPush) {
    // Non-fatal push notification attempt; in-app Firestore listener delivers immediately
    await sendFcmPushToUser({
      db,
      userId,
      title,
      body: message,
      data: {
        notificationId: notifRef.id,
        type,
        journeyId: journeyId || '',
        checkInId: checkInId || '',
        emergencyEventId: emergencyEventId || '',
      },
      messagingOverride,
    }).catch(() => {});
  }

  return serializeDoc(await notifRef.get());
}

/**
 * Notify a list of EmergencyContact records via configured external channels
 * and honestly record each channel's actual delivery status.
 */
async function notifyEmergencyContacts({ contacts, subject, message }) {
  const logs = [];

  for (const contact of contacts || []) {
    const emailResult = contact.email
      ? await sendEmail({ to: contact.email, subject, text: message })
      : { channel: 'EMAIL', status: 'UNAVAILABLE', reason: 'No email saved for contact' };

    const smsResult = {
      channel: 'SMS',
      status: 'MANUAL_REQUIRED',
      reason: 'Automatic SMS gateway removed; trigger manual SMS from device SOS dialog',
    };

    logs.push({
      contactId: contact.id,
      contactName: contact.name,
      phone: contact.phone,
      email: contact.email || null,
      emailResult,
      smsResult,
      attemptedAt: new Date().toISOString(),
    });
  }

  return logs;
}

function summarizeDeliveryStatus(logs) {
  if (!logs || logs.length === 0) return 'UNAVAILABLE';
  const anySent = logs.some((l) => l.emailResult?.status === 'SENT');
  if (anySent) return 'SENT';
  const anyFailed = logs.some((l) => l.emailResult?.status === 'FAILED');
  if (anyFailed) return 'FAILED';
  return 'UNAVAILABLE';
}

async function listNotifications({ userId, category = 'all' }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db
    .collection(COLLECTIONS.NOTIFICATIONS)
    .where('userId', '==', userId)
    .get();

  const all = snap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const summary = {
    total: all.length,
    unread: all.filter((n) => !n.isRead).length,
    checkIns: all.filter((n) => CATEGORY_MAP.checkin.includes(n.type)).length,
    emergencies: all.filter((n) => CATEGORY_MAP.emergency.includes(n.type)).length,
  };

  const normalizedCategory = String(category || 'all').toLowerCase();
  const filtered = CATEGORY_MAP[normalizedCategory]
    ? all.filter((n) => CATEGORY_MAP[normalizedCategory].includes(n.type))
    : all;

  return {
    notifications: filtered.slice(0, 100),
    summary,
  };
}

async function markNotificationRead({ userId, notificationId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const notifRef = db.collection(COLLECTIONS.NOTIFICATIONS).doc(notificationId);
  const snap = await notifRef.get();

  if (!snap.exists || snap.data().userId !== userId) {
    throw new NotFoundError('Notification not found');
  }

  await notifRef.update({ isRead: true });
  return serializeDoc(await notifRef.get());
}

async function markAllNotificationsRead(userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db
    .collection(COLLECTIONS.NOTIFICATIONS)
    .where('userId', '==', userId)
    .where('isRead', '==', false)
    .get();

  if (snap.empty) {
    return { updatedCount: 0 };
  }

  let updatedCount = 0;
  const CHUNK_SIZE = 450;
  for (let i = 0; i < snap.docs.length; i += CHUNK_SIZE) {
    const batch = db.batch();
    const chunk = snap.docs.slice(i, i + CHUNK_SIZE);
    for (const d of chunk) {
      batch.update(d.ref, { isRead: true });
    }
    await batch.commit();
    updatedCount += chunk.length;
  }

  return { updatedCount };
}

module.exports = {
  CATEGORY_MAP,
  isSmtpConfigured,
  isFcmConfigured,
  getNotificationProviderStatus,
  sendEmail,
  sendFcmPushToUser,
  createAndEmitNotification,
  notifyEmergencyContacts,
  summarizeDeliveryStatus,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
