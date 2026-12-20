const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { getConfig, normalizeOrigin } = require('./config/env');
const { apiLimiter } = require('./middleware/rateLimiter');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { getNotificationProviderStatus } = require('./services/notificationService');
const { getFirebaseAdminConfigStatus } = require('./config/firebaseAdmin');

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const contactRoutes = require('./routes/contactRoutes');
const journeyRoutes = require('./routes/journeyRoutes');
const locationRoutes = require('./routes/locationRoutes');
const checkInRoutes = require('./routes/checkInRoutes');
const sosRoutes = require('./routes/sosRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const internalRoutes = require('./routes/internalRoutes');
const mapRoutes = require('./routes/mapRoutes');

function createApp() {
  const app = express();
  const { corsOrigins } = getConfig();

  // Required on Render / Cloudflare reverse proxy so req.ip and express-rate-limit read X-Forwarded-For accurately
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          return callback(null, true);
        }
        const normalized = normalizeOrigin(origin);
        if (normalized && corsOrigins.includes(normalized)) {
          return callback(null, normalized);
        }
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-herzone-task-secret'],
      exposedHeaders: ['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'],
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    const fbStatus = getFirebaseAdminConfigStatus();
    const providerStatus = getNotificationProviderStatus();
    res.status(200).json({
      success: true,
      service: 'HerZone API',
      timestamp: new Date().toISOString(),
      firebaseAdmin: {
        configured: fbStatus.configured,
        projectId: fbStatus.projectId,
      },
      providers: {
        inApp: { configured: Boolean(providerStatus.inApp?.configured) },
        push: { configured: Boolean(providerStatus.push?.configured) },
        email: { configured: Boolean(providerStatus.email?.configured) },
        sms: {
          configured: Boolean(providerStatus.sms?.configured),
          mode: providerStatus.sms?.mode || 'MANUAL_DEVICE_APP',
        },
      },
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/contacts', contactRoutes);
  app.use('/api/journeys', journeyRoutes);
  app.use('/api/locations', locationRoutes);
  app.use('/api/check-ins', checkInRoutes);
  app.use('/api/sos', sosRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/internal', internalRoutes);
  app.use('/api/maps', mapRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
