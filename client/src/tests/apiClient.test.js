import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetIdToken = vi.fn();

vi.mock('../config/firebase', () => ({
  auth: {
    get currentUser() {
      return mockCurrentUser;
    },
  },
}));

let mockCurrentUser = null;

import api, { extractErrorMessage } from '../services/api';

describe('HerZone API Client & Cold-Start Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentUser = {
      uid: 'u-api-test',
      getIdToken: mockGetIdToken,
    };
    mockGetIdToken.mockResolvedValue('firebase-test-id-token');
  });

  it('attaches Bearer Firebase ID token and retries GET once on 401 with force-refreshed token', async () => {
    let calls = 0;
    const originalAdapter = api.defaults.adapter;
    api.defaults.adapter = async (config) => {
      calls += 1;
      if (calls === 1) {
        expect(config.headers.Authorization).toBe('Bearer firebase-test-id-token');
        const err = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: { message: 'Expired token' } };
        throw err;
      }
      expect(config.headers.Authorization).toBe('Bearer fresh-token');
      return { status: 200, data: { success: true, data: [{ id: 'c1' }] }, headers: {}, config };
    };

    mockGetIdToken
      .mockResolvedValueOnce('firebase-test-id-token')
      .mockResolvedValueOnce('fresh-token');

    try {
      const res = await api.get('/contacts');
      expect(res.data.data).toEqual([{ id: 'c1' }]);
      expect(calls).toBe(2);
      expect(mockGetIdToken).toHaveBeenNthCalledWith(1, false);
      expect(mockGetIdToken).toHaveBeenNthCalledWith(2, true);
    } finally {
      api.defaults.adapter = originalAdapter;
    }
  });

  it('retries idempotent GET on transient cold-start Network Error / 503 without retrying POST', async () => {
    let getCalls = 0;
    let postCalls = 0;
    const originalAdapter = api.defaults.adapter;

    api.defaults.adapter = async (config) => {
      if (config.method === 'get') {
        getCalls += 1;
        if (getCalls < 3) {
          const err = new Error('Network Error');
          err.config = config;
          if (getCalls === 2) {
            err.response = { status: 503, data: { message: 'Waking up' } };
          }
          throw err;
        }
        return { status: 200, data: { success: true, data: [{ id: 'n1' }] }, headers: {}, config };
      }

      postCalls += 1;
      const postErr = new Error('Network Error');
      postErr.config = config;
      throw postErr;
    };

    try {
      const res = await api.get('/notifications', {
        _enableTransientRetryInTest: true,
        _retryDelayMsForTest: 0,
      });
      expect(res.data.data).toEqual([{ id: 'n1' }]);
      expect(getCalls).toBe(3);

      await expect(
        api.post('/contacts', { name: 'Test' }, { _enableTransientRetryInTest: true, _retryDelayMsForTest: 0 })
      ).rejects.toThrow('Network Error');
      expect(postCalls).toBe(1);
    } finally {
      api.defaults.adapter = originalAdapter;
    }
  });

  it('extracts clear messages for 403, 404, 500, and exhausted Network Error responses', () => {
    expect(extractErrorMessage({ response: { status: 403, data: { message: 'Forbidden resource' } } })).toBe(
      'Forbidden resource'
    );
    expect(extractErrorMessage({ response: { status: 404, data: { message: 'Notification not found' } } })).toBe(
      'Notification not found'
    );
    expect(
      extractErrorMessage({
        response: { status: 500, data: { message: 'An unexpected server error occurred.' } },
      })
    ).toBe('An unexpected server error occurred.');
    expect(extractErrorMessage({ message: 'Network Error' })).toContain('waking up from free-tier sleep');
  });
});
