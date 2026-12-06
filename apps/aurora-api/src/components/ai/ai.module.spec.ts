import { AiController } from './ai.module';
import { MockAiProvider, GeminiProvider } from './ai.providers';

describe('Aurora AI conversation authorization', () => {
  const env = { ...process.env };
  const owner = '507f1f77bcf86cd799439011';
  const other = '507f1f77bcf86cd799439012';
  const id = '507f1f77bcf86cd799439013';
  const token = 'Bearer session';
  beforeEach(() => { process.env.AI_ENABLED = 'true'; process.env.AI_PROVIDER = 'mock'; });
  afterEach(() => { process.env = { ...env }; });
  function setup() {
    const auth = { verifyToken: jest.fn().mockResolvedValue({ _id: owner }) };
    const query = { select: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(null) };
    const conversations = { findOne: jest.fn().mockReturnValue(query), findOneAndUpdate: jest.fn().mockReturnValue(query), deleteOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ deletedCount: 0 }) }), create: jest.fn().mockResolvedValue({ _id: id }) };
    const memory = { deleteOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ deletedCount: 1 }) }) };
    const controller = new AiController(auth as any, new MockAiProvider(), new GeminiProvider(), conversations as any, memory as any, {} as any, {} as any);
    return { controller, auth, conversations, memory, query };
  }
  it('requires an authenticated user', async () => {
    const { controller, conversations } = setup();
    await expect(controller.detail('', id)).rejects.toThrow();
    expect(conversations.findOne).not.toHaveBeenCalled();
  });
  it('scopes read, rename and delete to the verified member', async () => {
    const { controller, conversations } = setup();
    await expect(controller.detail(token, other)).rejects.toThrow();
    await expect(controller.rename(token, other, { title: 'changed' })).rejects.toThrow();
    await expect(controller.remove(token, other)).rejects.toThrow();
    for (const mock of [conversations.findOne, conversations.findOneAndUpdate, conversations.deleteOne]) {
      const filter = mock.mock.calls[0][0];
      expect(filter.owner).toBe(owner);
      expect(String(filter._id)).toBe(other);
    }
  });
  it('creates a mock conversation with server-derived ownership', async () => {
    const { controller, conversations } = setup();
    const result = await controller.chat(token, { message: 'Hello' });
    expect(result.mode).toBe('mock');
    expect(result.conversationId).toBe(id);
    expect(conversations.create).toHaveBeenCalledWith(expect.objectContaining({ owner, title: 'Hello', messages: expect.arrayContaining([{ role: 'user', text: 'Hello' }]) }));
  });
  it('clears only the signed-in user memory', async () => {
    const { controller, memory } = setup();
    await expect(controller.saveMemory(token, { preferences: '' })).resolves.toEqual({ preferences: '' });
    expect(memory.deleteOne).toHaveBeenCalledWith({ owner });
  });
});
