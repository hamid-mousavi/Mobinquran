import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const saveMock = vi.hoisted(() => vi.fn());
const removeMock = vi.hoisted(() => vi.fn());
const sendMock = vi.hoisted(() => vi.fn());
const configuredMock = vi.hoisted(() => vi.fn(() => true));

vi.mock('../../server/dailyTafsirPush', () => ({
  isPushServerConfigured: configuredMock,
  savePushSubscription: saveMock,
  removePushSubscription: removeMock,
  sendDailyTafsirPush: sendMock,
  // توابع خالص برای تست‌های واحد جداگانه واقعی می‌مانند
  buildDailyTafsirMessage: vi.fn(),
  localDateKeyForTimeZone: vi.fn(),
  validateSubscriptionInput: (raw: unknown) => {
    const r = raw as { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }; timeZone?: string } | null;
    const s = r?.subscription;
    if (!s?.endpoint?.startsWith('https://') || !s.keys?.p256dh || !s.keys?.auth) return null;
    return { ...s, timeZone: r?.timeZone || 'Asia/Tehran', createdAt: new Date().toISOString() };
  },
}));

import { createApp } from '../../app';

const originalEnv = { ...process.env };
const validSubscription = {
  subscription: {
    endpoint: 'https://fcm.googleapis.com/fcm/send/xyz',
    keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
  },
  timeZone: 'Asia/Tehran',
};

describe('API اعلان روزانهٔ تفسیر آیه', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    saveMock.mockReset().mockResolvedValue(undefined);
    removeMock.mockReset().mockResolvedValue(undefined);
    sendMock.mockReset().mockResolvedValue({ sent: 2, failed: 0, removed: 0, skipped: 0, dateKeys: ['2026-12-24'] });
    configuredMock.mockReset().mockReturnValue(true);
    delete process.env.CRON_SECRET;
  });
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('اشتراک نامعتبر را رد می‌کند', async () => {
    const res = await request(createApp()).post('/api/push/subscribe').send({ subscription: { endpoint: 'http://bad' } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_subscription');
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('اشتراک معتبر را ذخیره و لغو اشتراک را پاک می‌کند', async () => {
    const app = createApp();
    const ok = await request(app).post('/api/push/subscribe').send(validSubscription);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });
    expect(saveMock).toHaveBeenCalledWith(expect.objectContaining({ endpoint: validSubscription.subscription.endpoint }));

    const del = await request(app).post('/api/push/unsubscribe').send({ endpoint: validSubscription.subscription.endpoint });
    expect(del.status).toBe(200);
    expect(removeMock).toHaveBeenCalledWith(validSubscription.subscription.endpoint);
  });

  it('وقتی سرور اعلان پیکربندی نشده، 503 برمی‌گرداند', async () => {
    configuredMock.mockReturnValue(false);
    const res = await request(createApp()).post('/api/push/subscribe').send(validSubscription);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('push_unavailable');
  });

  it('Cron بدون CRON_SECRET معتبر را رد و با توکن درست اجرا می‌کند', async () => {
    process.env.CRON_SECRET = 'test-cron-secret';
    const app = createApp();
    const denied = await request(app).get('/api/cron/daily-tafsir');
    expect(denied.status).toBe(401);

    const allowed = await request(app).get('/api/cron/daily-tafsir').set('Authorization', 'Bearer test-cron-secret');
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ ok: true, sent: 2 });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });
});
