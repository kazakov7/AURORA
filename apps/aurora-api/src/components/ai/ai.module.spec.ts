import { Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { AiController } from './ai.module';
import { AiServiceError } from './ai.errors';
import type { AiOptions } from './ai.providers';

describe('Aurora AI stream lifecycle', () => {
  const previous = { ...process.env };
  beforeEach(() => {
    process.env.AI_ENABLED = 'true'; process.env.GEMINI_API_KEY = 'test-only'; process.env.GEMINI_MODEL = 'test-model';
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => { process.env = { ...previous }; jest.restoreAllMocks(); });

  function setup(reply: (history: unknown, options: AiOptions) => Promise<string>) {
    const order: string[] = [];
    const release = jest.fn(async () => { order.push('released'); });
    const provider = { analyzeTravel: jest.fn().mockResolvedValue({ allowed: true, needsCatalog: false }), reply: jest.fn(reply) };
    const quota = { session: () => ({ id: 'guest', token: 'signed-test-session' }), lock: jest.fn().mockResolvedValue(release), accept: jest.fn().mockResolvedValue(undefined), modelCall: jest.fn() };
    const catalog = { places: jest.fn().mockResolvedValue([]), search: jest.fn() };
    const controller = new AiController(provider as unknown as ConstructorParameters<typeof AiController>[0],
      catalog as unknown as ConstructorParameters<typeof AiController>[1], quota as unknown as ConstructorParameters<typeof AiController>[2],
      {} as ConstructorParameters<typeof AiController>[3]);
    const events: Record<string, unknown>[] = [];
    const response = Object.assign(new EventEmitter(), {
      destroyed: false, headersSent: false, writableEnded: false,
      status: jest.fn(), setHeader: jest.fn(), flushHeaders() { this.headersSent = true; },
      write(frame: string) { const event = JSON.parse(frame.slice(5)); events.push(event); order.push(event.type); },
      end() { this.writableEnded = true; },
    });
    const request = { header: () => undefined, ip: '127.0.0.1', socket: {} };
    return { controller, request: request as unknown as Request, response: response as unknown as Response, events, order, release, catalog, provider };
  }

  it('releases the session before notifying the client that a reply is complete', async () => {
    const test = setup(async () => 'Completed reply');
    await test.controller.stream({ message: 'Salom', locale: 'uz' }, test.request, test.response);
    expect(test.order.indexOf('released')).toBeLessThan(test.order.indexOf('done'));
    expect(test.release).toHaveBeenCalledTimes(1);
  });

  it('sends a safe timeout code and still releases the session', async () => {
    const test = setup(async () => { throw new AiServiceError('AI_TIMEOUT', 'reply'); });
    await test.controller.stream({ message: 'Salom', locale: 'uz' }, test.request, test.response);
    expect(test.events).toContainEqual({ type: 'error', code: 'AI_TIMEOUT' });
    expect(test.events).not.toContainEqual(expect.objectContaining({ type: 'done' }));
    expect(test.release).toHaveBeenCalledTimes(1);
  });
  it('emits actual catalog cards before a later narrative timeout', async () => {
    const test = setup(async (_history, options) => {
      await options.search?.({ kind: 'hotel' });
      throw new AiServiceError('AI_TIMEOUT', 'reply');
    });
    test.provider.analyzeTravel.mockResolvedValue({ allowed: true, needsCatalog: true });
    const cards = [{ kind: 'hotel', id: 'a'.repeat(24), name: 'Catalog hotel', nightlyPrice: 200 }];
    test.catalog.search.mockResolvedValue({ listings: cards, search: { kind: 'hotel', maxPrice: 300 }, total: 1, page: 1, limit: 5, hasMore: false });
    await test.controller.stream({ message: 'Mehmonxona top', locale: 'uz' }, test.request, test.response);
    expect(test.events.find(event => event.type === 'catalog')?.cards).toEqual(cards);
    expect(test.order.indexOf('catalog')).toBeLessThan(test.order.indexOf('error'));
    expect(test.release).toHaveBeenCalledTimes(1);
  });

  it('does not load inventory or enable catalog tools for ordinary travel conversation', async () => {
    const test = setup(async (_history, options) => {
      expect(options.search).toBeUndefined();
      return 'A general travel answer';
    });
    await test.controller.stream({ message: 'Sayohat haqida gaplashsak', locale: 'uz' }, test.request, test.response);
    expect(test.catalog.places).not.toHaveBeenCalled();
    expect(test.events).toContainEqual(expect.objectContaining({ type: 'done', message: 'A general travel answer' }));
  });

  it('keeps party size across hotel-to-tour requests without carrying a nightly hotel budget', async () => {
    const test = setup(async (_history, options) => { await options.search?.({ kind: 'tour', country: 'Japan', maxPrice: 100 }); return 'Tour results'; });
    test.provider.analyzeTravel.mockResolvedValue({ allowed: true, needsCatalog: true });
    test.catalog.search.mockResolvedValue({ listings: [], search: { kind: 'tour' }, total: 0, page: 1, limit: 5, hasMore: false });
    await test.controller.stream({ message: 'Endi Yaponiyaga turlar', context: { searches: [{ kind: 'hotel', guests: 2, maxPrice: 300, amenities: ['Pool'] }] } }, test.request, test.response);
    expect(test.catalog.search.mock.calls[0][0]).toMatchObject({ kind: 'tour', country: 'Japan', guests: 2, maxPrice: 100 });
    expect(test.catalog.search.mock.calls[0][0].amenities).toBeUndefined();
  });

  it('keeps same-kind filters while allowing explicit new filter values and locations', async () => {
    const test = setup(async (_history, options) => { await options.search?.({ kind: 'hotel', city: 'Tokyo', maxPrice: 200 }); return 'Filtered results'; });
    test.provider.analyzeTravel.mockResolvedValue({ allowed: true, needsCatalog: true });
    test.catalog.search.mockResolvedValue({ listings: [], search: { kind: 'hotel' }, total: 0, page: 1, limit: 5, hasMore: false });
    await test.controller.stream({ message: 'Tokioda arzonroq', context: { searches: [{ kind: 'hotel', city: 'Seoul', guests: 2, maxPrice: 300, amenities: ['Pool'] }] } }, test.request, test.response);
    expect(test.catalog.search.mock.calls[0][0]).toMatchObject({ city: 'Tokyo', guests: 2, maxPrice: 200, amenities: ['Pool'] });
  });

  it('clears previous constraints when the traveler explicitly requests it', async () => {
    const test = setup(async (_history, options) => { await options.search?.({ kind: 'tour', resetPreferences: true }); return 'All tours'; });
    test.provider.analyzeTravel.mockResolvedValue({ allowed: true, needsCatalog: true });
    test.catalog.search.mockResolvedValue({ listings: [], search: { kind: 'tour' }, total: 0, page: 1, limit: 5, hasMore: false });
    await test.controller.stream({ message: 'Barcha cheklovlarni olib tashla', context: { searches: [{ kind: 'tour', guests: 2, maxPrice: 100 }] } }, test.request, test.response);
    expect(test.catalog.search.mock.calls[0][0].guests).toBeUndefined();
    expect(test.catalog.search.mock.calls[0][0].maxPrice).toBeUndefined();
  });

  it('keeps both hotel and tour cards when browsing multiple kinds with cleared preferences', async () => {
    const test = setup(async (_history, options) => {
      await options.search?.({ kind: 'hotel', resetPreferences: true });
      await options.search?.({ kind: 'tour', resetPreferences: true });
      return 'Hotel and tour results';
    });
    test.provider.analyzeTravel.mockResolvedValue({ allowed: true, needsCatalog: true });
    test.catalog.search.mockImplementation(async request => ({ listings: [{ kind: request.kind, id: (request.kind === 'hotel' ? 'a' : 'b').repeat(24), name: 'Public catalog result' }], search: { kind: request.kind }, total: 1, page: 1, limit: 5, hasMore: false }));
    await test.controller.stream({ message: 'Hotel va turlar', locale: 'uz' }, test.request, test.response);
    const done = test.events.find(event => event.type === 'done');
    expect(done?.cards).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'hotel' }), expect.objectContaining({ kind: 'tour' })]));
  });

});
