import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { AiCard } from './ai.providers';
import { PropertyService } from '../property/property.service';
import { TourService } from '../tour/tour.service';
import { DestinationService } from '../destination/destination.service';

@Injectable()
export class AiCatalog {
  constructor(private readonly properties: PropertyService, private readonly tours: TourService, private readonly destinations: DestinationService) {}

  async search(owner: string, args: unknown): Promise<{ listings?: AiCard[]; error?: string; availabilityCheckedForDates?: boolean }> {
    const a = args as { kind?: unknown; query?: unknown; guests?: unknown; checkIn?: unknown; checkOut?: unknown };
    if (!a || !['hotel', 'tour', 'destination'].includes(String(a.kind)) || typeof a.query !== 'string' || !a.query.trim() || a.query.length > 100)
      return { error: 'Provide kind and a short place or listing name' };
    const text = a.query.trim();
    const member = new Types.ObjectId(owner);
    const guests = a.guests === undefined ? undefined : Number(a.guests);
    if (guests !== undefined && (!Number.isInteger(guests) || guests < 1 || guests > 100)) return { error: 'Invalid guest count' };
    const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? new Date(v) : undefined;
    const checkIn = date(a.checkIn), checkOut = date(a.checkOut);
    if ((a.checkIn !== undefined || a.checkOut !== undefined) && (!checkIn || !checkOut || checkOut <= checkIn)) return { error: 'Provide valid check-in and check-out dates' };
    if (a.kind === 'hotel') {
      const result = await this.properties.getProperties(member, { page: 1, limit: 5, search: { text, minGuests: guests, checkIn, checkOut } } as Parameters<PropertyService['getProperties']>[1]);
      return { availabilityCheckedForDates: !!checkIn, listings: (result.list ?? []).map(p => ({ kind: 'hotel' as const, id: String(p._id), name: p.propertyName, city: p.propertyCity, type: p.propertyType, nightlyPrice: p.pricePerNight, currency: p.currency, maxGuests: p.maxGuests })) };
    }
    if (a.kind === 'tour') {
      const result = await this.tours.getTours(member, { page: 1, limit: 5, search: { text, minAvailableSeats: guests } } as Parameters<TourService['getTours']>[1]);
      return { listings: (result.list ?? []).map(t => ({ kind: 'tour' as const, id: String(t._id), name: t.tourName, city: t.tourDestinationCity, price: t.tourPrice, currency: t.tourCurrency, start: t.tourStartDate, end: t.tourEndDate, remainingSeats: Math.max(0, t.tourCapacity - t.tourReservedSeats) })) };
    }
    const result = await this.destinations.getDestinations(member, { page: 1, limit: 5, search: { text } } as Parameters<DestinationService['getDestinations']>[1]);
    return { listings: (result.list ?? []).map(d => ({ kind: 'destination' as const, id: String(d._id), name: d.destinationName, country: d.destinationCountry, slug: d.destinationSlug })) };
  }
}
