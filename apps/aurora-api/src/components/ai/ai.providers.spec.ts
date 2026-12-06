import { GeminiProvider, MockAiProvider } from './ai.providers';

describe('Aurora AI providers', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });
  const sse = (events: object[]) => new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), { status: 200 });
  const message = [{ role: 'user' as const, text: 'Seoul hotel' }];
  it('labels mock output without an API key', async () => {
    delete process.env.GEMINI_API_KEY;
    expect(await new MockAiProvider().reply(message)).toContain('Mock mode');
  });
  it('fails closed without Gemini credentials', async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(new GeminiProvider().reply(message)).rejects.toThrow('Gemini is not configured');
  });
  it('streams text and executes only the catalog tool, preserving signatures', async () => {
    process.env.GEMINI_API_KEY = 'test-only';
    process.env.GEMINI_MODEL = 'test-model';
    const call = { functionCall: { name: 'search_catalog', args: { kind: 'hotel', query: 'Seoul' } }, thoughtSignature: 'signature' };
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(sse([{ candidates: [{ content: { parts: [call] }, finishReason: 'STOP' }] }]))
      .mockResolvedValueOnce(sse([{ candidates: [{ content: { parts: [{ text: 'Hotel A' }] }, finishReason: 'STOP' }] }]));
    const search = jest.fn().mockResolvedValue({ listings: [{ name: 'Hotel A' }] });
    const delta = jest.fn();
    expect(await new GeminiProvider().reply(message, { search, onDelta: delta })).toBe('Hotel A');
    expect(search).toHaveBeenCalledWith({ kind: 'hotel', query: 'Seoul' });
    expect(delta).toHaveBeenCalledWith('Hotel A');
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(body.contents[1].parts[0]).toEqual(call);
    expect(body.contents[2].parts[0].functionResponse.response.listings[0].name).toBe('Hotel A');
  });
  it('does not expose upstream error body', async () => {
    process.env.GEMINI_API_KEY = 'test-only';
    process.env.GEMINI_MODEL = 'test-model';
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('private upstream details', { status: 403 }));
    await expect(new GeminiProvider().reply(message)).rejects.toThrow('Gemini response unavailable');
  });
});
