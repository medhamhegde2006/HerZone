const http = require('http');
const { validateEnv, getConfig } = require('./config/env');
const { getFirebaseAdminConfigStatus } = require('./config/firebaseAdmin');
const { createApp } = require('./app');
const { clearAllPendingSosTimers } = require('./services/sosService');
const { recoverOrphanedAccountDeletions } = require('./services/userService');

async function startServer() {
  validateEnv();
  const { port } = getConfig();

  const firebaseStatus = getFirebaseAdminConfigStatus();
  if (firebaseStatus.configured) {
    recoverOrphanedAccountDeletions().catch((err) => {
      console.warn('[HerZone Recovery Warning]', err?.message || err);
    });
  }

  const app = createApp();
  const httpServer = http.createServer(app);

  httpServer.listen(port, () => {
    console.log(`HerZone Firebase Express API running on http://localhost:${port}`);
  });

  const shutdown = async () => {
    clearAllPendingSosTimers();
    httpServer.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start HerZone server:', err);
  process.exit(1);
});
