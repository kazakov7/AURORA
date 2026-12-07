import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { Direction } from '../../libs/enums/common.enum';
import type { AiCard } from './ai.providers';
import { PropertyService } from '../property/property.service';
import { TourService } from '../tour/tour.service';
import { DestinationService } from '../destination/destination.service';

const seoulNames = ['Seoul', 'Seul', '서울', '서울특별시'];
const isSeoul = (name: string) => seoulNames.some(alias => alias.toLowerCase() === name.toLowerCase());

function displayDetails(images?: string[], description?: string) {
  const image = images?.find(value => typeof value === 'string' && value.trim())?.trim();
  const summary = description?.trim().replace(/\s+/g, ' ');
  return { image, description: summary && (summary.length <= 220 ? summary : summary.slice(0, 219).trimEnd() + '…') };
}

async function findPlace<T>(text: string, search: (keyword: string) => Promise<{ list?: T[] }>): Promise<T[]> {
  const keywords = isSeoul(text) ? [text, ...seoulNames.filter(name => name.toLowerCase() !== text.toLowerCase())] : [text];
  for (const keyword of keywords) {
    const { list } = await search(keyword);
    if (list?.length) return list;
  }
  return [];
}

@Injectable()
export class AiCatalog {
  constructor(private readonly properties: PropertyService, private readonly tours: TourService, private readonly destinations: DestinationService) {}

  async search(args: unknown): Promise<{ listings?: AiCard[]; error?: string; availabilityCheckedForDates?: boolean }> {
    const a = args as { kind?: unknown; query?: unknown; city?: unknown; limit?: unknown; minPrice?: unknown; maxPrice?: unknown; sortByPrice?: unknown; guests?: unknown; checkIn?: unknown; checkOut?: unknown };
    if (!a || !['hotel', 'tour', 'destination'].includes(String(a.kind)))
      return { error: 'Provide kind and a short place or listing name' };
    if (a.query !== undefined && (typeof a.query !== 'string' || a.query.length > 100)) return { error: 'Invalid search keyword' };
    const text = typeof a.query === 'string' ? a.query.trim() || undefined : undefined;
    const member = new Types.ObjectId('000000000000000000000000');
    const guests = a.guests === undefined ? undefined : Number(a.guests);
    if (guests !== undefined && (!Number.isInteger(guests) || guests < 1 || guests > 100)) return { error: 'Invalid guest count' };
    const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? new Date(v) : undefined;
    const checkIn = date(a.checkIn), checkOut = date(a.checkOut);
    if ((a.checkIn !== undefined || a.checkOut !== undefined) && (!checkIn || !checkOut || checkOut <= checkIn)) return { error: 'Provide valid check-in and check-out dates' };
    if (a.kind === 'hotel') {
      if (a.city !== undefined && (typeof a.city !== 'string' || !a.city.trim() || a.city.length > 100))
        return { error: 'Invalid city' };
      const city = typeof a.city === 'string' ? a.city.trim() : undefined;
      const aliases = city ? (isSeoul(city) ? seoulNames : [city]) : undefined;
      const min = a.minPrice ?? 0;
      const max = a.maxPrice ?? Number.MAX_VALUE;
      if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min)
        return { error: 'Invalid nightly price range' };
      const direction = a.sortByPrice === 'asc' ? Direction.ASC : a.sortByPrice === 'desc' ? Direction.DESC : undefined;
      const limit = typeof a.limit === 'number' && Number.isInteger(a.limit) ? Math.max(1, Math.min(10, a.limit)) : 5;
      const result = await this.properties.getProperties(member, {
        page: 1, limit, sort: direction === undefined ? undefined : 'pricePerNight', direction,
        search: {
          text: text && aliases?.some(name => name.toLowerCase() === text.toLowerCase()) ? undefined : text,
          propertyCityAliases: aliases, minGuests: guests, checkIn, checkOut,
          pricePerNightRange: a.minPrice != null || a.maxPrice != null ? { start: min, end: max } : undefined,
        },
      });
      return { availabilityCheckedForDates: !!checkIn, listings: (result.list ?? []).map(p => ({ kind: 'hotel' as const, id: String(p._id), name: p.propertyName, city: p.propertyCity, type: p.propertyType, nightlyPrice: p.pricePerNight, currency: p.currency, address: p.propertyAddress, maxGuests: p.maxGuests, ...displayDetails(p.propertyImages, p.propertyDesc) })) };
    }
    if (!text) return { error: 'Provide a short place or listing name' };
    if (a.kind === 'tour') {
      const tours = await findPlace(text, keyword => this.tours.getTours(member, { page: 1, limit: 5, search: { text: keyword, minAvailableSeats: guests } }));
      return { listings: tours.map(t => ({ kind: 'tour' as const, id: String(t._id), name: t.tourName, city: t.tourDestinationCity, price: t.tourPrice, currency: t.tourCurrency, start: t.tourStartDate, end: t.tourEndDate, remainingSeats: Math.max(0, t.tourCapacity - t.tourReservedSeats), ...displayDetails(t.tourImages, t.tourDesc) })) };
    }
    const destinations = await findPlace(text, keyword => this.destinations.getDestinations(member, { page: 1, limit: 5, search: { text: keyword } }));
    return { listings: destinations.map(d => ({ kind: 'destination' as const, id: String(d._id), name: d.destinationName, country: d.destinationCountry, slug: d.destinationSlug, ...displayDetails(d.destinationImages, d.destinationDesc) })) };
  }
}
