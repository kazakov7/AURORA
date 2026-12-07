export type AiKind = 'hotel' | 'tour' | 'destination';
export type AiSort = 'price_asc' | 'price_desc' | 'rating' | 'popular' | 'newest' | 'date';

export interface AiPlace {
  id: string;
  name: string;
  country: string;
  slug: string;
}

export interface AiSearch {
  kind: AiKind;
  destinationId?: string;
  listingId?: string;
  city?: string;
  country?: string;
  query?: string;
  allCities?: boolean;
  page?: number;
  limit?: number;
  guests?: number;
  minPrice?: number;
  maxPrice?: number;
  sort?: AiSort;
  sortByPrice?: 'asc' | 'desc';
  amenities?: string[];
  bedrooms?: number;
  checkIn?: string;
  checkOut?: string;
  startDate?: string;
  endDate?: string;
}

export interface AiConversationContext {
  searches: AiSearch[];
  references: { kind: AiKind; id: string }[];
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isKind = (value: unknown): value is AiKind => value === 'hotel' || value === 'tour' || value === 'destination';
export const isPublicId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

/** Context is untrusted filter/reference data, never an authorization or pricing source. */
export function readConversationContext(value: unknown): AiConversationContext {
  const context: AiConversationContext = { searches: [], references: [] };
  if (!isRecord(value)) return context;
  if (Array.isArray(value.references)) {
    context.references = value.references.slice(0, 20).filter((item): item is { kind: AiKind; id: string } =>
      isRecord(item) && isKind(item.kind) && isPublicId(item.id)).map(({ kind, id }) => ({ kind, id }));
  }
  if (Array.isArray(value.searches)) {
    for (const item of value.searches.slice(-6)) {
      if (!isRecord(item) || !isKind(item.kind)) continue;
      const search: Record<string, unknown> = { kind: item.kind };
      for (const key of ['destinationId', 'listingId', 'city', 'country', 'query', 'sort', 'sortByPrice', 'checkIn', 'checkOut', 'startDate', 'endDate']) {
        if (typeof item[key] === 'string' && item[key].length <= 100) search[key] = item[key];
      }
      for (const key of ['page', 'limit', 'guests', 'minPrice', 'maxPrice', 'bedrooms']) {
        if (typeof item[key] === 'number' && Number.isFinite(item[key]) && item[key] >= 0) search[key] = item[key];
      }
      if (typeof item.allCities === 'boolean') search.allCities = item.allCities;
      if (Array.isArray(item.amenities)) search.amenities = item.amenities.filter((entry): entry is string => typeof entry === 'string' && entry.length <= 50).slice(0, 20);
      context.searches.push(search as unknown as AiSearch);
    }
  }
  return context;
}
