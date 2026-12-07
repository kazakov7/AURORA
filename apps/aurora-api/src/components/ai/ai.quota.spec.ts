import { AiLimit, AiQuota, nextQuotaDay } from './ai.quota';

function quotaHarness() {
  const counts = new Map<string, number>();
  const updateOne = jest.fn((query: { _id: string; count?: { $lt: number } }, update: {
    $setOnInsert?: { count: number }; $inc?: { count: number };
  }) => ({
    exec: async () => {
      if (update.$setOnInsert && !counts.has(query._id)) counts.set(query._id, update.$setOnInsert.count);
      const count = counts.get(query._id) ?? 0;
      if (query.count && count >= query.count.$lt) return { modifiedCount: 0 };
      if (update.$inc) counts.set(query._id, count + update.$inc.count);
      return { modifiedCount: 1 };
    },
  }));
  return new AiQuota({ updateOne } as unknown as ConstructorParameters<typeof AiQuota>[0]);
}

describe('Aurora chat daily quotas', () => {
  const previousLimit = process.env.AI_VISITOR_REQUESTS_PER_DAY;
  const now = Date.parse('2026-12-07T15:00:00Z');

  beforeEach(() => {
    delete process.env.AI_VISITOR_REQUESTS_PER_DAY;
    jest.spyOn(Date, 'now').mockReturnValue(now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (previousLimit === undefined) delete process.env.AI_VISITOR_REQUESTS_PER_DAY;
    else process.env.AI_VISITOR_REQUESTS_PER_DAY = previousLimit;
  });

  it('resets at Pacific midnight, including the spring clock change', () => {
    expect(new Date(nextQuotaDay(now)).toISOString()).toBe('2026-12-08T08:00:00.000Z');
    expect(new Date(nextQuotaDay(Date.parse('2026-03-08T08:00:00Z'))).toISOString()).toBe('2026-03-09T07:00:00.000Z');
  });

  it('allows all 30 daily questions and multiple model calls in the same minute', async () => {
    const quota = quotaHarness();
    for (let question = 0; question < 30; question++) {
      await quota.accept('guest:conversation', false);
      await quota.modelCall();
      await quota.modelCall();
    }
    await expect(quota.accept('guest:conversation', false)).rejects.toMatchObject({
      scope: 'visitor-day', resetAt: nextQuotaDay(now),
    });
  });

  it('keeps personal daily budgets separate between visitors', async () => {
    const quota = quotaHarness();
    for (let question = 0; question < 30; question++) {
      await quota.accept('guest:one', false);
      await quota.accept('guest:two', false);
    }
    await expect(quota.accept('guest:one', false)).rejects.toBeInstanceOf(AiLimit);
    await expect(quota.accept('guest:two', false)).rejects.toBeInstanceOf(AiLimit);
  });

  it('honors the configured personal daily limit', async () => {
    process.env.AI_VISITOR_REQUESTS_PER_DAY = '20';
    const quota = quotaHarness();
    for (let question = 0; question < 20; question++) await quota.accept('member:one', false);
    await expect(quota.accept('member:one', false)).rejects.toMatchObject({ scope: 'visitor-day' });
  });

  it('preserves the shared 100-question daily budget', async () => {
    const quota = quotaHarness();
    for (let question = 0; question < 100; question++) await quota.accept('guest:' + question, false);
    await expect(quota.accept('guest:new', false)).rejects.toMatchObject({ scope: 'site-day' });
  });

  it('exempts verified admins from the personal daily budget only', async () => {
    const quota = quotaHarness();
    for (let question = 0; question < 100; question++) await quota.accept('member:admin', true);
    await expect(quota.accept('member:admin', true)).rejects.toMatchObject({ scope: 'site-day' });
  });

  it('preserves the daily 400-call model budget without a minute bucket', async () => {
    const quota = quotaHarness();
    for (let call = 0; call < 400; call++) await quota.modelCall();
    await expect(quota.modelCall()).rejects.toMatchObject({ scope: 'model-day' });
  });

  it('allows another conversation budget on the next quota day', async () => {
    const quota = quotaHarness();
    for (let question = 0; question < 30; question++) await quota.accept('guest:conversation', false);
    await expect(quota.accept('guest:conversation', false)).rejects.toBeInstanceOf(AiLimit);
    jest.mocked(Date.now).mockReturnValue(nextQuotaDay(now));
    await expect(quota.accept('guest:conversation', false)).resolves.toBeUndefined();
  });
});
