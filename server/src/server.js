const http = require('http');
const { validateEnv, getConfig } = require('./config/env');
const { getFirebaseAdminConfigStatus } = require('./config/firebaseAdmin');
const { createApp } = require('./app');
const { clearAllPendingSosTimers } = require('./services/sosService');
const { startSafetyScheduler, stopSafetyScheduler } = require('./services/schedulerService');

async function startServer() {
  validateEnv();
  const { port } = getConfig();

  const firebaseStatus = getFirebaseAdminConfigStatus();
  if (firebaseStatus.configured) {
    startSafetyScheduler();
  }

  const app = createApp();
  const httpServer = http.createServer(app);

  httpServer.listen(port, () => {
    console.log(`HerZone Firebase Express API running on port ${port}`);
  });

  const shutdown = async () => {
    stopSafetyScheduler();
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
