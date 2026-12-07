import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Model, Schema } from 'mongoose';

type Counter = { _id: string; count: number; expiresAt: Date; lease?: string };
export const aiQuotaSchema = new Schema<Counter>({
  _id: String,
  count: Number,
  expiresAt: { type: Date, required: true },
  lease: String,
});
aiQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const pacific = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'short' });

export function nextQuotaDay(now: number) {
  const day = pacific.format(now);
  let low = Math.floor(now / 1000);
  let high = low + 26 * 60 * 60;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (pacific.format(middle * 1000) === day) low = middle;
    else high = middle;
  }
  return high * 1000;
}

export class AiLimit extends HttpException {
  constructor(public readonly resetAt: number, public readonly scope: string = 'provider') {
    super({ code: 'AI_LIMIT', resetAt: new Date(resetAt).toISOString(), scope }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

function requestLimit(value: string | undefined, fallback: number, max: number): number {
  const limit = Number(value);
  return Number.isInteger(limit) && limit >= 1 && limit <= max ? limit : fallback;
}

@Injectable()
export class AiQuota {
  constructor(@InjectModel('AiQuota') private readonly counters: Model<Counter>) {}

  private sign(value: string) {
    return createHmac('sha256', process.env.SECRET_TOKEN!).update('aurora-ai:' + value).digest('hex');
  }

  session(value: unknown) {
    if (typeof value === 'string' && /^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(value)) {
      const [id, signature] = value.split('.');
      if (timingSafeEqual(Buffer.from(signature), Buffer.from(this.sign(id)))) return { id, token: value };
    }
    const id = randomUUID();
    return { id, token: id + '.' + this.sign(id) };
  }

  private async initialize(id: string, expiresAt: Date) {
    try {
      await this.counters.updateOne({ _id: id }, { $setOnInsert: { count: 0, expiresAt } }, { upsert: true }).exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  private async daily(key: string, limit: number) {
    const resetAt = nextQuotaDay(Date.now());
    const id = key + ':' + resetAt;
    await this.initialize(id, new Date(resetAt + 86400000));
    const result = await this.counters.updateOne({ _id: id, count: { $lt: limit } }, { $inc: { count: 1 } }).exec();
    if (!result.modifiedCount) throw new AiLimit(resetAt, key.split(':')[0]);
  }

  async accept(identity: string, admin: boolean) {
    if (!admin) await this.daily('visitor-day:' + identity, requestLimit(process.env.AI_VISITOR_REQUESTS_PER_DAY, 30, 100));
    await this.daily('site-day', 100);
  }

  async modelCall() {
    await this.daily('model-day', 400);
  }

  async lock(identity: string) {
    const id = 'active:' + identity;
    const lease = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 90000);
    try {
      await this.counters.updateOne({ _id: id, expiresAt: { $lte: now } }, { $set: { lease, expiresAt } }, { upsert: true }).exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const active = await this.counters.findById(id).lean().exec();
      throw new AiLimit(active?.expiresAt.getTime() ?? now.getTime() + 1000, 'busy');
    }
    return () => this.counters.deleteOne({ _id: id, lease }).exec();
  }
}
