import { BadRequestException, Body, Controller, Logger, Module, Post, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import type { Request, Response } from 'express';
import { DestinationModule } from '../destination/destination.module';
import { PropertyModule } from '../property/property.module';
import { TourModule } from '../tour/tour.module';
import { AiCatalog } from './ai.catalog';
import type { AiSearch } from './ai.types';
import { isRecord, readConversationContext } from './ai.types';
import { AiCard, AiTurn, GeminiProvider } from './ai.providers';
import { AiServiceError } from './ai.errors';

import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { MemberType } from '../../libs/enums/member.enum';
import { AiLimit, AiQuota, aiQuotaSchema } from './ai.quota';

const refusals = {
  en: 'I can help with travel planning and finding hotels, tours or destinations on Aurora.',
  uz: 'Sayohat rejalash va Aurora katalogidan mehmonxona, tur yoki yo‘nalish topishda yordam bera olaman.',
  ko: '여행 계획과 Aurora의 호텔, 투어, 여행지 검색을 도와드릴 수 있어요.',
};

type ChatInput = { message?: unknown; history?: unknown; hotelCity?: unknown; guestToken?: unknown; locale?: unknown; context?: unknown; timeZone?: unknown };

@Controller('ai')
export class AiController {
  private readonly logger = new Logger(AiController.name);

  constructor(
    private readonly gemini: GeminiProvider,
    private readonly catalog: AiCatalog,
    private readonly quota: AiQuota,
    private readonly auth: AuthService,
  ) {}

  @Post('chat/stream')
  async stream(@Body() body: ChatInput, @Req() req: Request, @Res() res: Response) {
    if (process.env.AI_ENABLED !== 'true' || !process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL) {
      throw new ServiceUnavailableException({ code: 'AI_CONFIGURATION', message: 'Aurora AI is unavailable' });
    }
    if (typeof body?.message !== 'string' || !body.message.trim() || body.message.length > 2000) {
      throw new BadRequestException('Message must contain 1–2000 characters');
    }
    const previous = body.history ?? [];
    if (!Array.isArray(previous) || previous.length > 40 || previous.length % 2 !== 0) {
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

    const segments = new Map<string, AiCard[]>();
    const searches: AiSearch[] = [];
    const visibleCards = () => Array.from(new Map(Array.from(segments.values()).flat().map(card => [card.kind + ':' + card.id, card])).values()).slice(-20);
    const context = readConversationContext(body.context);
    let timeZone = 'UTC';
    if (typeof body.timeZone === 'string' && body.timeZone.length <= 80) {
      try { new Intl.DateTimeFormat('en', { timeZone: body.timeZone }).format(); timeZone = body.timeZone; } catch {}
    }
    let hotelCity = typeof body.hotelCity === 'string' ? body.hotelCity.trim() : null;
    if (!context.searches.length && hotelCity) context.searches.push({ kind: 'hotel', city: hotelCity });
    let release: Awaited<ReturnType<AiQuota['lock']>> | undefined;
    const finish = async (reply: object) => {
      await release?.();
      release = undefined;
      emit(reply);
    };
    try {
      release = await this.quota.lock(identity);
      await this.quota.accept(identity, member?.memberType === MemberType.ADMIN);
      emit({ type: 'session', guestToken: guest.token });
      emit({ type: 'status', phase: 'checking' });
      const requestOptions = { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(70000)]), beforeCall: () => this.quota.modelCall() };
      const intent = await this.gemini.analyzeTravel(history, requestOptions);
      if (!intent.allowed) {
        await finish({ type: 'done', message: refusals[locale], cards: [], context });
        return;
      }
      const places = intent.needsCatalog ? await this.catalog.places() : [];
      emit({ type: 'status', phase: 'answering' });
      const message = await this.gemini.reply(history, {
        ...requestOptions, places, context, timeZone, mustSearch: intent.needsCatalog,
        onDelta: text => emit({ type: 'delta', text }),
        search: intent.needsCatalog ? async args => {
          emit({ type: 'status', phase: 'searching' });
          let request = args;
          if (isRecord(args)) {
            request = { ...args };
            const prepared = request as Record<string, unknown>;
            if (prepared.resetPreferences === true) {
              context.searches = []; context.references = []; searches.length = 0;
            } else if ((prepared.kind === 'hotel' || prepared.kind === 'tour') && !prepared.listingId) {
              const previous = [...context.searches, ...searches].reverse();
              const sameKind = previous.find(search => search.kind === prepared.kind && !search.listingId);
              const party = previous.find(search => search.guests !== undefined);
              if (prepared.guests == null && party?.guests !== undefined) prepared.guests = party.guests;
              // Carry filter preferences only; never silently carry another location or listing ID.
              for (const key of ['minPrice', 'maxPrice', 'amenities', 'bedrooms', 'checkIn', 'checkOut', 'startDate', 'endDate', 'limit'] as const) {
                if (prepared[key] == null && sameKind?.[key] !== undefined) prepared[key] = sameKind[key];
              }
              if (prepared.sort == null && prepared.sortByPrice == null && sameKind?.sort) prepared.sort = sameKind.sort;
            }
          }
          const result = await this.catalog.search(request, places);
          emit({ type: 'status', phase: 'answering' });
          if (result.search) {
            const search = result.search;
            searches.push(search);
            const key = [search.kind, search.listingId ?? search.destinationId ?? search.country ?? '*', search.query ?? ''].join(':');
            segments.set(key, result.listings);
            if (search.kind === 'hotel') hotelCity = result.matchedLocation?.name ?? search.city ?? null;
            const cards = visibleCards();
            emit({ type: 'catalog', cards, hotelCity, context: { searches: [...context.searches, ...searches].slice(-6), references: cards.map(({ kind, id }) => ({ kind, id })) } });
          }
          return { ...result, listings: result.listings?.map(({ image, ...listing }) => listing) };
        } : undefined,
      });
      const cards = visibleCards();
      const nextContext = searches.length ? { searches: [...context.searches, ...searches].slice(-6), references: cards.map(({ kind, id }) => ({ kind, id })) } : context;
      await finish({ type: 'done', message, cards, hotelCity, context: nextContext });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AiLimit) {
        const resetAt = new Date(error.resetAt).toISOString();
        if (res.headersSent) emit({ type: 'limit', resetAt, scope: error.scope });
        else {
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil((error.resetAt - Date.now()) / 1000))));
          throw error;
        }
      } else {
        this.logger.warn({ event: 'ai_chat_failure', code: error instanceof AiServiceError ? error.code : 'AI_UNAVAILABLE',
          stage: error instanceof AiServiceError ? error.stage : 'chat', kind: error instanceof Error ? error.name : 'Unknown' });
        if (!res.headersSent) throw error;
        emit({ type: 'error', code: error instanceof AiServiceError ? error.code : 'AI_UNAVAILABLE' });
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
