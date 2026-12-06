import { Module, Controller, Post, Get, Patch, Delete, Param, Body, Headers, UnauthorizedException, BadRequestException, NotFoundException, ConflictException, ServiceUnavailableException, HttpException, HttpStatus } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model, Schema, Types } from 'mongoose';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { AiMessage, MockAiProvider, GeminiProvider } from './ai.providers';

type Conversation = { owner: string; title: string; messages: AiMessage[]; revision: number; updatedAt: Date };
const conversationSchema = new Schema<Conversation>({
  owner: { type: String, required: true },
  title: { type: String, required: true, maxlength: 100 },
  messages: [{ _id: false, role: { type: String, enum: ['user', 'assistant'], required: true }, text: { type: String, required: true } }],
  revision: { type: Number, default: 0 },
}, { timestamps: true });
conversationSchema.index({ owner: 1, updatedAt: -1 });

@Controller('ai')
export class AiController {
  private readonly limits = new Map<string, { count: number; until: number }>();
  constructor(private readonly auth: AuthService, private readonly mock: MockAiProvider, private readonly gemini: GeminiProvider,
    @InjectModel('AiConversation') private readonly conversations: Model<Conversation>) {}

  private async owner(authorization: string) {
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
    const member = await this.auth.verifyToken(authorization.slice(7).trim());
    if (!member?._id) throw new UnauthorizedException();
    if (process.env.AI_ENABLED !== 'true') throw new ServiceUnavailableException('Aurora AI is disabled');
    return String(member._id);
  }
  private filter(owner: string, id: unknown) {
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) throw new BadRequestException('Invalid conversation ID');
    return { owner, _id: new Types.ObjectId(id) };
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
  async chat(@Headers('authorization') authorization: string, @Body() body: { message?: unknown; conversationId?: unknown }) {
    const owner = await this.owner(authorization);
    const mode = process.env.AI_PROVIDER;
    if (mode !== 'mock' && mode !== 'gemini') throw new ServiceUnavailableException('AI provider is not configured');
    if (typeof body?.message !== 'string' || !body.message.trim() || body.message.length > 2000) throw new BadRequestException('Message must contain 1–2000 characters');
    const now = Date.now();
    for (const [key, value] of this.limits) if (value.until <= now) this.limits.delete(key);
    const limit = this.limits.get(owner) ?? { count: 0, until: now + 60000 };
    if (limit.count >= 10) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    limit.count++; this.limits.set(owner, limit);
    const existing = body.conversationId == null ? null : await this.conversations.findOne(this.filter(owner, body.conversationId)).lean().exec();
    if (body.conversationId != null && !existing) throw new NotFoundException();
    if (existing && existing.messages.length >= 100) throw new BadRequestException('Conversation limit reached; start a new chat');
    const user: AiMessage = { role: 'user', text: body.message.trim() };
    const history = [...(existing?.messages ?? []).slice(-20).map(m => ({ role: m.role, text: m.text })), user];
    const message = await (mode === 'mock' ? this.mock : this.gemini).reply(history);
    const pair: AiMessage[] = [user, { role: 'assistant', text: message }];
    let conversationId: string;
    if (existing) {
      const result = await this.conversations.updateOne({ _id: existing._id, owner, revision: existing.revision }, { $push: { messages: { $each: pair } }, $inc: { revision: 1 } }).exec();
      if (!result.modifiedCount) throw new ConflictException('Conversation changed; reload and retry');
      conversationId = String(existing._id);
    } else {
      const row = await this.conversations.create({ owner, title: user.text.slice(0, 100), messages: pair });
      conversationId = String(row._id);
    }
    return { mode, botName: 'Aurora AI', message, conversationId };
  }
}

@Module({ imports: [AuthModule, MongooseModule.forFeature([{ name: 'AiConversation', schema: conversationSchema }])], controllers: [AiController], providers: [MockAiProvider, GeminiProvider] })
export class AiModule {}
