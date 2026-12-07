import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Model, Schema } from 'mongoose';

type Counter = { _id: string; count: number; timestamps: Date[]; expiresAt: Date; lease?: string };
export const aiQuotaSchema = new Schema<Counter>({
  _id: String,
  count: Number,
  timestamps: [Date],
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
  constructor(public readonly resetAt: number) {
    super({ code: 'AI_LIMIT', resetAt: new Date(resetAt).toISOString() }, HttpStatus.TOO_MANY_REQUESTS);
  }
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
      await this.counters.updateOne({ _id: id }, { $setOnInsert: { count: 0, timestamps: [], expiresAt } }, { upsert: true }).exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  private async daily(key: string, limit: number) {
    const resetAt = nextQuotaDay(Date.now());
    const id = key + ':' + resetAt;
    await this.initialize(id, new Date(resetAt + 86400000));
    const result = await this.counters.updateOne({ _id: id, count: { $lt: limit } }, { $inc: { count: 1 } }).exec();
    if (!result.modifiedCount) throw new AiLimit(resetAt);
  }

  private async perMinute(key: string, limit: number) {
    const now = new Date();
    const since = new Date(now.getTime() - 60000);
    const expiresAt = new Date(now.getTime() + 120000);
    await this.initialize(key, expiresAt);
    const recent = { $filter: { input: '$timestamps', as: 'time', cond: { $gt: ['$$time', since] } } };
    const result = await this.counters.updateOne(
      { _id: key, $expr: { $lt: [{ $size: recent }, limit] } },
      [{ $set: { timestamps: { $concatArrays: [recent, [now]] }, expiresAt } }],
    ).exec();
    if (!result.modifiedCount) {
      const current = await this.counters.findById(key).lean().exec();
      const oldest = current?.timestamps.find(time => time > since);
      throw new AiLimit(oldest ? oldest.getTime() + 60000 : now.getTime() + 1000);
    }
  }

  async accept(identity: string, address: string, admin: boolean) {
    await this.perMinute('visitor-minute:' + this.sign(address), 3);
    if (!admin) await this.daily('visitor-day:' + identity, 10);
    await this.daily('site-day', 100);
  }

  async modelCall() {
    await this.perMinute('model-minute', 12);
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
      throw new AiLimit(active?.expiresAt.getTime() ?? now.getTime() + 1000);
    }
    return () => this.counters.deleteOne({ _id: id, lease }).exec();
  }
}
