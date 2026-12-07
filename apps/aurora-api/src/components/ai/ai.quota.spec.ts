import { AiQuota, nextQuotaDay } from './ai.quota';

describe('Aurora chat quotas', () => {
  it('resets at Pacific midnight, including the spring clock change', () => {
    expect(new Date(nextQuotaDay(Date.parse('2026-12-07T15:00:00Z'))).toISOString()).toBe('2026-12-08T08:00:00.000Z');
    expect(new Date(nextQuotaDay(Date.parse('2026-03-08T08:00:00Z'))).toISOString()).toBe('2026-03-09T07:00:00.000Z');
  });

  it('exempts verified admins from the personal daily bucket only', async () => {
    const previous = process.env.SECRET_TOKEN;
    process.env.SECRET_TOKEN = 'local-test-key';
    try {
      const updateOne = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }) });
      const quota = new AiQuota({ updateOne } as any);
      await quota.accept('member:admin', '127.0.0.1', true);
      expect(updateOne.mock.calls.map(([query]) => query._id)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^visitor-day:/)]));
      expect(updateOne.mock.calls.map(([query]) => query._id)).toEqual(expect.arrayContaining([expect.stringMatching(/^visitor-minute:/), expect.stringMatching(/^site-day:/)]));
      updateOne.mockClear();
      await quota.accept('guest:one', '127.0.0.1', false);
      expect(updateOne.mock.calls.map(([query]) => query._id)).toEqual(expect.arrayContaining([expect.stringMatching(/^visitor-day:guest:one:/)]));
    } finally {
      if (previous === undefined) delete process.env.SECRET_TOKEN;
      else process.env.SECRET_TOKEN = previous;
    }
  });
});
