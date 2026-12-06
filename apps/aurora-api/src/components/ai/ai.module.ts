import { Module, Controller, Post, Get, Patch, Delete, Param, Body, Headers, Res, UnauthorizedException, BadRequestException, NotFoundException, ForbiddenException, ConflictException, ServiceUnavailableException, HttpException, HttpStatus } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model, Schema, Types } from 'mongoose';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { AiCard, AiMessage, MockAiProvider, GeminiProvider } from './ai.providers';
import type { Response } from 'express';
import { AiCatalog } from './ai.catalog';
import { PropertyModule } from '../property/property.module';
import { TourModule } from '../tour/tour.module';
import { DestinationModule } from '../destination/destination.module';
import { MemberType } from '../../libs/enums/member.enum';

type Memory = { owner: string; preferences: string };
const memorySchema = new Schema<Memory>({
  owner: { type: String, required: true, unique: true },
  preferences: { type: String, required: true, maxlength: 1000 },
}, { timestamps: true });

type Usage = { owner: string; day: string; count: number; expiresAt: Date };
const usageSchema = new Schema<Usage>({
  owner: { type: String, required: true },
  day: { type: String, required: true },
  count: { type: Number, required: true, default: 0 },
  expiresAt: { type: Date, required: true },
});
usageSchema.index({ owner: 1, day: 1 }, { unique: true });
usageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const dailyLimit = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, 100000) : fallback;
};

type Conversation = { owner: string; title: string; messages: AiMessage[]; revision: number; updatedAt: Date };
const conversationSchema = new Schema<Conversation>({
  owner: { type: String, required: true },
  title: { type: String, required: true, maxlength: 100 },
  messages: [{ _id: false, role: { type: String, enum: ['user', 'assistant'], required: true }, text: { type: String, required: true },
    mode: { type: String, enum: ['mock', 'gemini'] },
    cards: [{ _id: false, kind: String, id: String, name: String, city: String, country: String, nightlyPrice: Number, price: Number, currency: String }],
  }],
  revision: { type: Number, default: 0 },
}, { timestamps: true });
conversationSchema.index({ owner: 1, updatedAt: -1 });

@Controller('ai')
export class AiController {
  private readonly limits = new Map<string, { count: number; until: number }>();
  constructor(private readonly auth: AuthService, private readonly mock: MockAiProvider, private readonly gemini: GeminiProvider,
    @InjectModel('AiConversation') private readonly conversations: Model<Conversation>,
    @InjectModel('AiMemory') private readonly memories: Model<Memory>,
    private readonly catalog: AiCatalog, @InjectModel('AiUsage') private readonly usage: Model<Usage>) {}

  private async member(authorization: string) {
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
    const member = await this.auth.verifyToken(authorization.slice(7).trim());
    if (!member?._id) throw new UnauthorizedException();
    if (process.env.AI_ENABLED !== 'true') throw new ServiceUnavailableException('Aurora AI is disabled');
    return member;
  }
  private async owner(authorization: string) { return String((await this.member(authorization))._id); }
  private filter(owner: string, id: unknown) {
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) throw new BadRequestException('Invalid conversation ID');
    return { owner, _id: new Types.ObjectId(id) };
  }
  private async reserve(owner: string, maximum: number) {
    const day = new Date().toISOString().slice(0, 10);
    const filter = { owner, day };
    try {
      await this.usage.updateOne(filter, { $setOnInsert: { count: 0, expiresAt: new Date(Date.now() + 90 * 86400000) } }, { upsert: true }).exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const result = await this.usage.updateOne({ ...filter, count: { $lt: maximum } }, { $inc: { count: 1 } }).exec();
    if (!result.modifiedCount) throw new HttpException('Daily AI request limit reached', HttpStatus.TOO_MANY_REQUESTS);
  }
  @Get('admin/usage')
  async adminUsage(@Headers('authorization') authorization: string) {
    const member = await this.member(authorization);
    if (member.memberType !== MemberType.ADMIN) throw new ForbiddenException();
    return this.usage.find({ owner: '__global__' }).select('day count -_id').sort({ day: -1 }).limit(30).lean().exec();
  }
  @Get('status')
  async status(@Headers('authorization') authorization: string) {
    await this.owner(authorization);
    const mode = process.env.AI_PROVIDER;
    return { mode: mode === 'gemini' ? 'gemini' : mode === 'mock' ? 'mock' : 'disabled' };
  }
  @Get('memory')
  async memory(@Headers('authorization') authorization: string) {
    const owner = await this.owner(authorization);
    const row = await this.memories.findOne({ owner }).select('preferences').lean().exec();
    return { preferences: row?.preferences ?? '' };
  }
  @Patch('memory')
  async saveMemory(@Headers('authorization') authorization: string, @Body() body: { preferences?: unknown }) {
    const owner = await this.owner(authorization);
    if (typeof body?.preferences !== 'string' || body.preferences.length > 1000) throw new BadRequestException('Invalid preferences');
    const preferences = body.preferences.trim();
    if (!preferences) await this.memories.deleteOne({ owner }).exec();
    else await this.memories.updateOne({ owner }, { $set: { preferences } }, { upsert: true }).exec();
    return { preferences };
  }
  @Get('conversations')
  async list(@Headers('authorization') authorization: string) {
    const owner = await this.owner(authorization);
    return this.conversations.find({ owner }).select('title updatedAt').sort({ updatedAt: -1 }).limit(100).lean().exec();
  }
  @Get('conversations/:id')
  async detail(@Headers('authorization') authorization: string, @Param('id') id: string) {
    const row = await this.conversations.findOne(this.filter(await this.owner(authorization), id)).select('title messages updatedAt').lean().exec();
    if (!row) throw new NotFoundException();
    return row;
  }
  @Patch('conversations/:id')
  async rename(@Headers('authorization') authorization: string, @Param('id') id: string, @Body() body: { title?: unknown }) {
    const filter = this.filter(await this.owner(authorization), id);
    if (typeof body?.title !== 'string' || !body.title.trim() || body.title.length > 100) throw new BadRequestException('Invalid title');
    const row = await this.conversations.findOneAndUpdate(filter, { $set: { title: body.title.trim() } }, { new: true }).select('title updatedAt').lean().exec();
    if (!row) throw new NotFoundException();
    return row;
  }
  @Delete('conversations/:id')
  async remove(@Headers('authorization') authorization: string, @Param('id') id: string) {
    const result = await this.conversations.deleteOne(this.filter(await this.owner(authorization), id)).exec();
    if (!result.deletedCount) throw new NotFoundException();
    return { deleted: true };
  }
  @Post('chat')
  async chat(@Headers('authorization') authorization: string, @Body() body: { message?: unknown; conversationId?: unknown; regenerate?: unknown }) {
    return this.complete(authorization, body);
  }
  @Post('chat/stream')
  async stream(@Headers('authorization') authorization: string, @Body() body: { message?: unknown; conversationId?: unknown; regenerate?: unknown }, @Res() res: Response) {
    const controller = new AbortController();
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', close);
    const emit = (event: object) => {
      if (controller.signal.aborted || res.destroyed) return;
      if (!res.headersSent) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
      }
      res.write('data: ' + JSON.stringify(event) + '\n\n');
    };
    try {
      const result = await this.complete(authorization, body, controller.signal, text => emit({ type: 'delta', text }));
      emit({ type: 'done', ...result });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!res.headersSent) throw error;
      emit({ type: 'error', message: 'Response interrupted or could not be saved. Reopen history before retrying.' });
    } finally {
      res.off('close', close);
      if (res.headersSent && !res.destroyed) res.end();
    }
  }
  private async complete(authorization: string, body: { message?: unknown; conversationId?: unknown; regenerate?: unknown }, signal?: AbortSignal, onDelta?: (text: string) => void) {
    const owner = await this.owner(authorization);
    const mode = process.env.AI_PROVIDER;
    if (mode !== 'mock' && mode !== 'gemini') throw new ServiceUnavailableException('AI provider is not configured');
    const regenerate = body?.regenerate === true;
    if (!body || (!regenerate && (typeof body.message !== 'string' || !body.message.trim() || body.message.length > 2000))) throw new BadRequestException('Message must contain 1–2000 characters');
    const now = Date.now();
    for (const [key, value] of this.limits) if (value.until <= now) this.limits.delete(key);
    const limit = this.limits.get(owner) ?? { count: 0, until: now + 60000 };
    if (limit.count >= 10) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    limit.count++; this.limits.set(owner, limit);
    const existing = body.conversationId == null ? null : await this.conversations.findOne(this.filter(owner, body.conversationId)).lean().exec();
    if (body.conversationId != null && !existing) throw new NotFoundException();
    if (regenerate && (!existing || existing.messages.length < 2 || existing.messages[existing.messages.length - 2].role !== 'user' || existing.messages[existing.messages.length - 1].role !== 'assistant')) throw new BadRequestException('No assistant response to regenerate');
    if (!regenerate && existing && existing.messages.length >= 100) throw new BadRequestException('Conversation limit reached; start a new chat');
    const prior = existing?.messages ?? [];
    const user: AiMessage = { role: 'user', text: regenerate ? prior[prior.length - 2].text : (body.message as string).trim() };
    const prefix = regenerate ? prior.slice(0, -2) : prior;
    const history = [...prefix.slice(-20).map(m => ({ role: m.role, text: m.text })), user];
    const memory = mode === 'gemini' ? await this.memories.findOne({ owner }).select('preferences').lean().exec() : null;
    signal?.throwIfAborted();
    if (mode === 'gemini') {
      await this.reserve(owner, dailyLimit(process.env.AI_DAILY_USER_LIMIT, 50));
      await this.reserve('__global__', dailyLimit(process.env.AI_DAILY_GLOBAL_LIMIT, 500));
    }
    const cards = new Map<string, AiCard>();
    const message = await (mode === 'mock' ? this.mock : this.gemini).reply(history, {
      signal, onDelta, preferences: memory?.preferences,
      search: async args => {
        const result = await this.catalog.search(owner, args);
        for (const card of result.listings ?? []) {
          if (cards.size < 10) cards.set(card.kind + ':' + card.id, card);
        }
        return result;
      },
    });
    signal?.throwIfAborted();
    const listings = Array.from(cards.values());
    const pair: AiMessage[] = [user, { role: 'assistant', text: message, cards: listings, mode }];
    let conversationId: string;
    if (existing) {
      const result = await this.conversations.updateOne({ _id: existing._id, owner, revision: existing.revision }, regenerate ? { $set: { messages: [...prefix, ...pair] }, $inc: { revision: 1 } } : { $push: { messages: { $each: pair } }, $inc: { revision: 1 } }).exec();
      if (!result.modifiedCount) throw new ConflictException('Conversation changed; reload and retry');
      conversationId = String(existing._id);
    } else {
      const row = await this.conversations.create({ owner, title: user.text.slice(0, 100), messages: pair });
      conversationId = String(row._id);
    }
    return { mode, botName: 'Aurora AI', message, conversationId, cards: listings };
  }
}

@Module({ imports: [AuthModule, PropertyModule, TourModule, DestinationModule, MongooseModule.forFeature([{ name: 'AiConversation', schema: conversationSchema }, { name: 'AiMemory', schema: memorySchema }, { name: 'AiUsage', schema: usageSchema }])], controllers: [AiController], providers: [MockAiProvider, GeminiProvider, AiCatalog] })
export class AiModule {}
