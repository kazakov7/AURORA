import { Module, Controller, Post, Body, Headers, Injectable, UnauthorizedException, BadRequestException, ServiceUnavailableException, HttpException, HttpStatus } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';

@Injectable()
export class MockAiProvider {
  async reply(message: string): Promise<string> {
    return 'Aurora AI — Mock mode (not a live AI response). Your request was received: ' + message + '\nLive travel recommendations will be available after Gemini activation.';
  }
}

@Controller('ai')
export class AiController {
  private readonly limits = new Map<string, { count: number; until: number }>();
  constructor(private readonly auth: AuthService, private readonly mock: MockAiProvider) {}

  @Post('chat')
  async chat(@Headers('authorization') authorization: string, @Body() body: { message?: unknown }) {
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
    let member;
    try { member = await this.auth.verifyToken(authorization.slice(7).trim()); }
    catch { throw new UnauthorizedException(); }
    if (!member?._id) throw new UnauthorizedException();
    if (process.env.AI_ENABLED !== 'true' || process.env.AI_PROVIDER !== 'mock')
      throw new ServiceUnavailableException('Aurora AI mock mode is disabled');
    if (typeof body?.message !== 'string' || !body.message.trim() || body.message.length > 2000)
      throw new BadRequestException('Message must contain 1–2000 characters');
    const now = Date.now();
    for (const [key, value] of this.limits) if (value.until <= now) this.limits.delete(key);
    const id = String(member._id);
    const limit = this.limits.get(id) ?? { count: 0, until: now + 60000 };
    if (limit.count >= 10) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    limit.count++;
    this.limits.set(id, limit);
    return { mode: 'mock', botName: 'Aurora AI', message: await this.mock.reply(body.message.trim()) };
  }
}

@Module({ imports: [AuthModule], controllers: [AiController], providers: [MockAiProvider] })
export class AiModule {}
