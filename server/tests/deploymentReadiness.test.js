import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const request = require('supertest');
const { createApp } = require('../src/app');
const { getConfig, normalizeOrigin, parseCorsOrigins } = require('../src/config/env');
const schedulerService = require('../src/services/schedulerService');
const checkInService = require('../src/services/checkInService');
const userService = require('../src/services/userService');

describe('Production Deployment Readiness (CORS, Proxy, Health, Scheduler)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    schedulerService.resetSchedulerForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    schedulerService.resetSchedulerForTests();
    vi.restoreAllMocks();
  });

  it('normalizes trailing slashes in FRONTEND_URL and allows exact origin in CORS preflight', async () => {
    process.env.FRONTEND_URL = 'https://herzone.vercel.app/';
    process.env.CORS_ORIGINS = 'https://preview.herzone.vercel.app/';

    expect(normalizeOrigin('https://herzone.vercel.app/')).toBe('https://herzone.vercel.app');
    expect(parseCorsOrigins()).toEqual([
      'https://herzone.vercel.app',
      'https://preview.herzone.vercel.app',
    ]);

    const app = createApp();
    expect(app.get('trust proxy')).toBe(1);

    const allowedRes = await request(app)
      .options('/api/users/me')
      .set('Origin', 'https://herzone.vercel.app')
      .set('Access-Control-Request-Method', 'GET')
      .set('X-Forwarded-For', '203.0.113.10');

    expect(allowedRes.status).toBe(204);
    expect(allowedRes.headers['access-control-allow-origin']).toBe('https://herzone.vercel.app');

    const deniedRes = await request(app)
      .options('/api/users/me')
      .set('Origin', 'https://evil-site.example.com')
      .set('Access-Control-Request-Method', 'GET');

    expect(deniedRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves sanitized /api/health metadata without exposing internal paths or SMTP hostnames', async () => {
    process.env.FRONTEND_URL = 'https://herzone.vercel.app/';
    const app = createApp();

    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'https://herzone.vercel.app')
      .set('X-Forwarded-For', '203.0.113.11');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://herzone.vercel.app');
    expect(res.body.success).toBe(true);
    expect(res.body.firebaseAdmin).toBeDefined();
    expect(res.body.firebaseAdmin.adcPathConfigured).toBeUndefined();
    expect(res.body.firebaseAdmin.adcFileExists).toBeUndefined();
    expect(res.body.providers.sms.mode).toBe('MANUAL_DEVICE_APP');
  });

  it('uses a Spark-friendly scheduler interval in production while protecting against too-low intervals', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.CHECKIN_SCHEDULER_INTERVAL_MS;
    expect(getConfig().checkInSchedulerIntervalMs).toBe(30000);

    process.env.CHECKIN_SCHEDULER_INTERVAL_MS = '1000';
    expect(getConfig().checkInSchedulerIntervalMs).toBe(10000);
  });

  it('runs single-flight scheduler ticks safely without overlapping concurrent executions', async () => {
    let releaseSlowCheck;
    const overdueSpy = vi
      .spyOn(checkInService, 'checkOverdueJourneys')
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            releaseSlowCheck = () => resolve([]);
          })
      );
    const expiredSpy = vi.spyOn(checkInService, 'processExpiredCheckIns').mockResolvedValue([]);
    const orphanSpy = vi
      .spyOn(userService, 'recoverOrphanedAccountDeletions')
      .mockResolvedValue({ recoveredUids: [], skippedActiveUids: [] });

    const firstTick = schedulerService.runSafetySchedulerTick({ forceOrphanCleanup: true });
    const overlappingTick = await schedulerService.runSafetySchedulerTick();

    expect(overlappingTick).toEqual({ skipped: true, reason: 'tick_in_progress' });
    expect(overdueSpy).toHaveBeenCalledTimes(1);

    releaseSlowCheck();
    const firstResult = await firstTick;
    expect(firstResult).toEqual({
      skipped: false,
      overdueCount: 0,
      escalatedCount: 0,
      recoveredOrphanCount: 0,
    });
    expect(expiredSpy).toHaveBeenCalledTimes(1);
    expect(orphanSpy).toHaveBeenCalledTimes(1);
  });
});
