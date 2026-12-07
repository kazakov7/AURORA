import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { Direction } from '../../libs/enums/common.enum';
import type { AiCard } from './ai.providers';
import type { AiPlace, AiSearch, AiSort } from './ai.types';
import { isKind, isPublicId, isRecord } from './ai.types';
import { matchCountry, matchPlace, normalizePlaceName } from './ai.places';
import { PropertyService } from '../property/property.service';
import { TourService } from '../tour/tour.service';
import { DestinationService } from '../destination/destination.service';

export interface AiCatalogResult {
  listings: AiCard[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  search?: AiSearch;
  error?: string;
  locationNotFound?: boolean;
  candidates?: AiPlace[];
  matchedLocation?: AiPlace;
  availabilityCheckedForDates?: boolean;
}

const member = new Types.ObjectId('000000000000000000000000');
const sorts: AiSort[] = ['price_asc', 'price_desc', 'rating', 'popular', 'newest', 'date'];
const fields = ['destinationId', 'listingId', 'city', 'country', 'query', 'allCities', 'page', 'limit', 'guests', 'minPrice', 'maxPrice', 'sort', 'sortByPrice', 'amenities', 'bedrooms', 'checkIn', 'checkOut', 'startDate', 'endDate'];

function parseSearch(value: unknown): AiSearch | undefined {
  if (!isRecord(value) || !isKind(value.kind)) return;
  const input = Object.fromEntries(Object.entries(value).filter(([key, entry]) => fields.includes(key) && entry !== null && entry !== undefined));
  for (const field of ['city', 'country', 'query', 'checkIn', 'checkOut', 'startDate', 'endDate']) {
    if (input[field] !== undefined && (typeof input[field] !== 'string' || input[field].length > 100)) return;
  }
  for (const field of ['destinationId', 'listingId']) if (input[field] !== undefined && !isPublicId(input[field])) return;
  for (const field of ['page', 'limit', 'guests', 'bedrooms']) if (input[field] !== undefined && (typeof input[field] !== 'number' || !Number.isInteger(input[field]) || input[field] < (field === 'bedrooms' ? 0 : 1))) return;
  if (typeof input.guests === 'number' && input.guests > 100) return;
  if (typeof input.page === 'number' && input.page > 10000) return;
  for (const field of ['minPrice', 'maxPrice']) if (input[field] !== undefined && (typeof input[field] !== 'number' || !Number.isFinite(input[field]) || input[field] < 0)) return;
  if (input.minPrice !== undefined && input.maxPrice !== undefined && Number(input.maxPrice) < Number(input.minPrice)) return;
  if (input.sort !== undefined && !sorts.includes(input.sort as AiSort)) return;
  if (input.sortByPrice !== undefined && input.sortByPrice !== 'asc' && input.sortByPrice !== 'desc') return;
  if (input.allCities !== undefined && typeof input.allCities !== 'boolean') return;
  if (input.amenities !== undefined && (!Array.isArray(input.amenities) || input.amenities.length > 20 || !input.amenities.every(item => typeof item === 'string' && item.length <= 50))) return;
  for (const field of ['destinationId', 'listingId']) if (typeof input[field] === 'string') input[field] = input[field].toLowerCase();
  if (input.allCities === true) { delete input.destinationId; delete input.city; }
  return { ...input, kind: value.kind } as AiSearch;
}

function date(value: string | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) return;
  const result = new Date(value);
  return result.toISOString().slice(0, 10) === value ? result : undefined;
}

function displayDetails(images?: string[], description?: string, detail = false) {
  const image = images?.find(value => typeof value === 'string' && value.trim())?.trim();
  const summary = description?.trim().replace(/\s+/g, ' '), length = detail ? 1800 : 300;
  const testListing = /\bfictional AURORA\b|\b(?:test|demo) listing\b|\bsynthetic (?:pricing|address|inventory)\b|\bdevelopment and UI testing\b/i.test(description ?? '');
  return { image, testListing, description: summary && (summary.length <= length ? summary : summary.slice(0, length - 1).trimEnd() + '…') };
}

@Injectable()
export class AiCatalog {
  constructor(private readonly properties: PropertyService, private readonly tours: TourService, private readonly destinations: DestinationService) {}

  /** Every location comes from the public API service, including subsequent pages. */
  async places(): Promise<AiPlace[]> {
    const places: AiPlace[] = [];
    for (let page = 1; ; page++) {
      const result = await this.destinations.getDestinations(member, { page, limit: 100, search: {} });
      for (const item of result.list ?? []) places.push({ id: String(item._id), name: item.destinationName, country: item.destinationCountry, slug: item.destinationSlug });
      if (!result.list?.length || places.length >= (result.metaCounter?.[0]?.total ?? places.length)) return places;
    }
  }

  async search(value: unknown, knownPlaces?: AiPlace[]): Promise<AiCatalogResult> {
    const a = parseSearch(value);
    const page = a?.page ?? 1, limit = Math.min(20, a?.limit ?? 5);
    const empty: AiCatalogResult = { listings: [], total: 0, page, limit, hasMore: false };
    if (!a) return { ...empty, error: 'Invalid catalog filters. Use kind, valid IDs, nonnegative USD prices and positive page/guest counts.' };
    const places = knownPlaces ?? await this.places();
    const text = a.query?.trim() || undefined;
    let country = a.country?.trim() ? matchCountry(a.country.trim(), places) : undefined;
    if (a.country?.trim() && !country) return { ...empty, locationNotFound: true };
    let place = a.destinationId ? places.find(item => item.id === a.destinationId) : undefined;
    if (a.destinationId && !place) return { ...empty, locationNotFound: true };
    const eligible = country ? places.filter(item => item.country === country) : places;
    const requestedCity = a.city?.trim();
    const match = requestedCity ? matchPlace(requestedCity, eligible) : text && !a.allCities ? matchPlace(text, eligible) : {};
    if (match.ambiguous && !place) return { ...empty, error: 'Several catalog cities match. Ask which city the traveler means.', candidates: match.ambiguous };
    if (match.place) {
      if (place && place.id !== match.place.id) return { ...empty, error: 'The requested city and destinationId do not match.' };
      place = match.place;
    }
    if (requestedCity && !place) return { ...empty, locationNotFound: true };
    if (country && place && place.country !== country) return { ...empty, error: 'The selected city is not in the requested country.' };
    if (!place && !country && text && !a.allCities) country = matchCountry(text, places);
    const keyword = (match.place || (requestedCity && text && normalizePlaceName(requestedCity) === normalizePlaceName(text)) || (!a.country && country && text)) ? undefined : text;
    const destinationIds = place ? [place.id] : country ? places.filter(item => item.country === country).map(item => item.id) : undefined;
    const checkIn = date(a.checkIn), checkOut = date(a.checkOut), start = date(a.startDate), end = date(a.endDate);
    if ((a.checkIn || a.checkOut) && (!checkIn || !checkOut || checkOut <= checkIn)) return { ...empty, error: 'Provide both valid hotel stay dates, with check-out after check-in.' };
    if ((a.startDate && !start) || (a.endDate && !end) || (start && end && end < start)) return { ...empty, error: 'Provide a valid tour departure date range.' };
    if (a.kind !== 'hotel' && (a.amenities?.length || a.bedrooms !== undefined || a.checkIn || a.checkOut)) return { ...empty, error: 'Stay dates, bedrooms and amenities apply to hotels only.' };
    if (a.kind !== 'tour' && (a.startDate || a.endDate)) return { ...empty, error: 'Departure dates apply to tours only.' };
    const sort = a.sort ?? (a.sortByPrice === 'asc' ? 'price_asc' : a.sortByPrice === 'desc' ? 'price_desc' : a.kind === 'tour' ? 'date' : 'newest');
    if (a.kind === 'destination' && (a.minPrice !== undefined || a.maxPrice !== undefined || sort.startsWith('price'))) return { ...empty, error: 'Destinations have no booking price; search hotels or tours for a USD budget.' };
    const direction = sort === 'price_asc' || sort === 'date' ? Direction.ASC : Direction.DESC;
    const priceRange = a.minPrice !== undefined || a.maxPrice !== undefined ? { start: a.minPrice ?? 0, end: a.maxPrice ?? Number.MAX_VALUE } : undefined;
    const search: AiSearch = { ...a, page, limit, sort, destinationId: place?.id, city: place?.name ?? a.city, country: country ?? a.country, query: keyword };
    const complete = (listings: AiCard[], total: number): AiCatalogResult => {
      const selected = place ?? (a.listingId ? places.find(item => item.id === (listings[0]?.kind === 'destination' ? listings[0]?.id : listings[0]?.destinationId)) : undefined);
      return { listings, total, page, limit, hasMore: page * limit < total,
        search: { ...search, destinationId: selected?.id ?? search.destinationId, city: selected?.name ?? search.city, country: selected?.country ?? search.country }, matchedLocation: selected };
    };
    const detail = !!a.listingId;
    const placeFor = (id: Types.ObjectId) => places.find(item => item.id === String(id));

    if (a.kind === 'hotel') {
      const propertySort = sort.startsWith('price') ? 'pricePerNight' : sort === 'rating' ? 'propertyRating' : sort === 'popular' ? 'propertyViews' : 'createdAt';
      const result = await this.properties.getProperties(member, { page, limit, sort: propertySort, direction,
        search: { propertyId: a.listingId, destinationIdList: destinationIds, text: keyword, minGuests: a.guests, bedrooms: a.bedrooms,
          amenities: a.amenities, checkIn, checkOut, pricePerNightRange: priceRange } });
      return { ...complete((result.list ?? []).map(p => ({ kind: 'hotel', id: String(p._id), name: p.propertyName,
        destinationId: String(p.destinationId), city: p.propertyCity, country: placeFor(p.destinationId)?.country, nightlyPrice: p.pricePerNight, currency: p.currency,
        address: p.propertyAddress, maxGuests: p.maxGuests, rating: p.propertyRating, bedrooms: p.bedrooms, amenities: p.amenities,
        ...displayDetails(p.propertyImages, p.propertyDesc, detail) })), result.metaCounter?.[0]?.total ?? 0), availabilityCheckedForDates: !!checkIn };
    }
    if (a.kind === 'tour') {
      const tourSort = sort.startsWith('price') ? 'tourPrice' : sort === 'rating' ? 'tourRating' : sort === 'popular' ? 'tourViews' : sort === 'date' ? 'tourStartDate' : 'createdAt';
      const rangeEnd = end ? new Date(end.getTime() + 86400000 - 1) : new Date('9999-12-31T23:59:59.999Z');
      const result = await this.tours.getTours(member, { page, limit, sort: tourSort, direction,
        search: { tourId: a.listingId, destinationIdList: destinationIds, text: keyword, minAvailableSeats: a.guests,
          tourPriceRange: priceRange, tourStartDateRange: start || end ? { start: start ?? new Date(), end: rangeEnd } : undefined } });
      return complete((result.list ?? []).map(t => ({ kind: 'tour', id: String(t._id), name: t.tourName,
        destinationId: String(t.destinationId), city: t.tourDestinationCity, country: placeFor(t.destinationId)?.country, price: t.tourPrice, currency: t.tourCurrency,
        start: t.tourStartDate, end: t.tourEndDate, remainingSeats: Math.max(0, t.tourCapacity - t.tourReservedSeats), rating: t.tourRating,
        departureCity: t.tourDepartureCity, departureCountry: t.tourDepartureCountry,
        ...displayDetails(t.tourImages, t.tourDesc, detail) })), result.metaCounter?.[0]?.total ?? 0);
    }
    const destinationSort = sort === 'rating' ? 'destinationRating' : sort === 'popular' ? 'destinationViews' : 'createdAt';
    const result = await this.destinations.getDestinations(member, { page, limit, sort: destinationSort, direction,
      search: { destinationIdList: a.listingId ? [a.listingId] : destinationIds, text: keyword } });
    return complete((result.list ?? []).map(d => ({ kind: 'destination', id: String(d._id), name: d.destinationName,
      country: d.destinationCountry, rating: d.destinationRating, ...displayDetails(d.destinationImages, d.destinationDesc, detail) })), result.metaCounter?.[0]?.total ?? 0);
  }
}
