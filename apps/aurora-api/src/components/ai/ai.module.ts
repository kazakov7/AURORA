import { BadRequestException, Body, Controller, Module, Post, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import type { Request, Response } from 'express';
import { DestinationModule } from '../destination/destination.module';
import { PropertyModule } from '../property/property.module';
import { TourModule } from '../tour/tour.module';
import { AiCatalog } from './ai.catalog';
import { AiCard, AiTurn, GeminiProvider } from './ai.providers';

import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { MemberType } from '../../libs/enums/member.enum';
import { AiLimit, AiQuota, aiQuotaSchema } from './ai.quota';

const refusals = {
  en: 'I can help with travel planning and finding hotels, tours or destinations on Aurora.',
  uz: 'Sayohat rejalash va Aurora katalogidan mehmonxona, tur yoki yo‘nalish topishda yordam bera olaman.',
  ko: '여행 계획과 Aurora의 호텔, 투어, 여행지 검색을 도와드릴 수 있어요.',
};

type ChatInput = { message?: unknown; history?: unknown; hotelCity?: unknown; guestToken?: unknown; locale?: unknown };

@Controller('ai')
export class AiController {
  constructor(
    private readonly gemini: GeminiProvider,
    private readonly catalog: AiCatalog,
    private readonly quota: AiQuota,
    private readonly auth: AuthService,
  ) {}

  @Post('chat/stream')
  async stream(@Body() body: ChatInput, @Req() req: Request, @Res() res: Response) {
    if (process.env.AI_ENABLED !== 'true' || !process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL) {
      throw new ServiceUnavailableException('Aurora AI is unavailable');
    }
    if (typeof body?.message !== 'string' || !body.message.trim() || body.message.length > 2000) {
      throw new BadRequestException('Message must contain 1–2000 characters');
    }
    const previous = body.history ?? [];
    if (!Array.isArray(previous) || previous.length > 12 || previous.length % 2 !== 0) {
      throw new BadRequestException('Invalid chat context');
    }
    const history: AiTurn[] = previous.map((turn, index) => {
      const role = index % 2 ? 'assistant' : 'user';
      if (turn?.role !== role || typeof turn.text !== 'string' || !turn.text.trim() || turn.text.length > (role === 'user' ? 2000 : 8000)) {
        throw new BadRequestException('Invalid chat context');
      }
      return { role, text: turn.text };
    });
    history.push({ role: 'user', text: body.message.trim() });
    if (body.hotelCity != null && (typeof body.hotelCity !== 'string' || !body.hotelCity.trim() || body.hotelCity.length > 100)) {
      throw new BadRequestException('Invalid hotel city');
    }

    const token = req.header('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    const member = token ? await this.auth.verifyToken(token) : undefined;
    const guest = this.quota.session(body.guestToken);
    const identity = member ? 'member:' + member._id : 'guest:' + guest.id;
    const locale = body.locale === 'uz' || body.locale === 'ko' ? body.locale : 'en';

    const controller = new AbortController();
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', close);
    if (res.destroyed) controller.abort();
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

    const cards = new Map<string, AiCard>();
    let hotelCity = typeof body.hotelCity === 'string' ? body.hotelCity.trim() : null;
    let release: Awaited<ReturnType<AiQuota['lock']>> | undefined;
    try {
      release = await this.quota.lock(identity);
      await this.quota.accept(identity, req.ip ?? req.socket.remoteAddress ?? 'unknown', member?.memberType === MemberType.ADMIN);
      emit({ type: 'session', guestToken: guest.token });
      const requestOptions = { signal: controller.signal, beforeCall: () => this.quota.modelCall() };
      const allowed = await this.gemini.isTravel(history, requestOptions);
      if (!allowed) {
        emit({ type: 'done', message: refusals[locale], cards: [] });
        return;
      }
      const message = await this.gemini.reply(history, {
        ...requestOptions,
        onDelta: text => emit({ type: 'delta', text }),
        search: async args => {
          const search = args as { kind?: unknown; city?: unknown; allCities?: unknown } | null;
          const isHotel = search?.kind === 'hotel';
          const city = search?.allCities === true ? undefined : search?.city ?? hotelCity ?? undefined;
          const result = await this.catalog.search(isHotel ? { ...search, city } : args);
          if (isHotel && !result.error) hotelCity = typeof city === 'string' ? city.trim() : null;
          for (const card of result.listings ?? []) {
            if (cards.size < 10) cards.set(card.kind + ':' + card.id, card);
          }
          return { ...result, listings: result.listings?.map(({ image, ...listing }) => listing) };
        },
      });
      emit({ type: 'done', message, cards: Array.from(cards.values()), hotelCity });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AiLimit) {
        const resetAt = new Date(error.resetAt).toISOString();
        if (res.headersSent) emit({ type: 'limit', resetAt });
        else {
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil((error.resetAt - Date.now()) / 1000))));
          throw error;
        }
      } else {
        if (!res.headersSent) throw error;
        emit({ type: 'error' });
      }
    } finally {
      res.off('close', close);
      try { await release?.(); } finally { if (res.headersSent && !res.destroyed) res.end(); }
    }
  }
}

@Module({
  imports: [AuthModule, PropertyModule, TourModule, DestinationModule, MongooseModule.forFeature([{ name: 'AiQuota', schema: aiQuotaSchema }])],
  controllers: [AiController],
  providers: [GeminiProvider, AiCatalog, AiQuota],
})
export class AiModule {}
