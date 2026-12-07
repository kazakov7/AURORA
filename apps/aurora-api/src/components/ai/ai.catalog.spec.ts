import { Types } from 'mongoose';
import { Direction } from '../../libs/enums/common.enum';
import { AiCatalog } from './ai.catalog';
import type { AiPlace } from './ai.types';

describe('Aurora public catalog search', () => {
  const places: AiPlace[] = [
    { id: 'a'.repeat(24), name: 'Seul', slug: 'seul', country: 'South Korea' },
    { id: 'b'.repeat(24), name: 'Busan', slug: 'busan', country: 'South Korea' },
    { id: 'c'.repeat(24), name: 'Tokyo', slug: 'tokyo', country: 'Japan' },
  ];
  const getProperties = jest.fn(), getTours = jest.fn(), getDestinations = jest.fn();
  const catalog = new AiCatalog({ getProperties } as unknown as ConstructorParameters<typeof AiCatalog>[0],
    { getTours } as unknown as ConstructorParameters<typeof AiCatalog>[1], { getDestinations } as unknown as ConstructorParameters<typeof AiCatalog>[2]);
  beforeEach(() => {
    for (const query of [getProperties, getTours, getDestinations]) query.mockReset().mockResolvedValue({ list: [], metaCounter: [{ total: 0 }] });
  });

  it.each(['Seoul', 'Seul', '서울', 'Сеул'])('uses the actual destination ID for hotel spelling %s', async city => {
    await catalog.search({ kind: 'hotel', city, guests: 2 }, places);
    expect(getProperties).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ search: expect.objectContaining({ destinationIdList: [places[0].id], minGuests: 2, text: undefined }) }));
  });
  it('maps a city-only query to the same destination ID', async () => {
    await catalog.search({ kind: 'hotel', query: 'Seoul' }, places);
    expect(getProperties.mock.calls[0][1].search).toMatchObject({ destinationIdList: [places[0].id], text: undefined });
  });
  it.each(['tour', 'destination'])('browses all %s records without requiring a fake keyword', async kind => {
    const result = await catalog.search({ kind, limit: 20 }, places);
    expect(result.error).toBeUndefined();
    expect(kind === 'tour' ? getTours : getDestinations).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ limit: 20, search: expect.objectContaining({ text: undefined }) }));
  });
  it('filters every city in a requested country', async () => {
    await catalog.search({ kind: 'tour', country: 'South Korea' }, places);
    expect(getTours.mock.calls[0][1].search.destinationIdList).toEqual([places[0].id, places[1].id]);
  });
  it('applies tour budget, seats, price sorting and an inclusive departure date range', async () => {
    await catalog.search({ kind: 'tour', maxPrice: 100, guests: 2, sort: 'price_asc', startDate: '2027-01-01', endDate: '2027-01-31' }, places);
    const input = getTours.mock.calls[0][1];
    expect(input).toMatchObject({ sort: 'tourPrice', direction: Direction.ASC, search: { tourPriceRange: { start: 0, end: 100 }, minAvailableSeats: 2 } });
    expect(input.search.tourStartDateRange.end.toISOString()).toBe('2027-01-31T23:59:59.999Z');
  });
  it('keeps explicit hotel amenities, budget and dates together', async () => {
    await catalog.search({ kind: 'hotel', city: 'Seoul', maxPrice: 300, amenities: ['Pool'], bedrooms: 2, checkIn: '2027-01-01', checkOut: '2027-01-03' }, places);
    expect(getProperties.mock.calls[0][1].search).toMatchObject({ destinationIdList: [places[0].id], amenities: ['Pool'], bedrooms: 2, pricePerNightRange: { start: 0, end: 300 } });
  });
  it('reads current details by listing ID through the public listing service', async () => {
    const listingId = 'd'.repeat(24);
    await catalog.search({ kind: 'hotel', listingId }, places);
    expect(getProperties.mock.calls[0][1].search.propertyId).toBe(listingId);
  });
  it('does not broaden an unknown city or invalid destination ID into unrelated results', async () => {
    expect((await catalog.search({ kind: 'hotel', city: 'Berlin' }, places)).locationNotFound).toBe(true);
    expect((await catalog.search({ kind: 'hotel', destinationId: 'f'.repeat(24) }, places)).locationNotFound).toBe(true);
    expect(getProperties).not.toHaveBeenCalled();
  });
  it('validates unsupported filters instead of pretending they were applied', async () => {
    expect((await catalog.search({ kind: 'destination', maxPrice: 50 }, places)).error).toBeDefined();
    expect((await catalog.search({ kind: 'hotel', minPrice: 200, maxPrice: 100 }, places)).error).toBeDefined();
    expect((await catalog.search({ kind: 'tour', checkIn: '2027-01-01', checkOut: '2027-01-03' }, places)).error).toBeDefined();
  });
  it('uses real totals to expose pagination and never fills an empty page', async () => {
    getTours.mockResolvedValue({ list: [], metaCounter: [{ total: 25 }] });
    const result = await catalog.search({ kind: 'tour', page: 2, limit: 10 }, places);
    expect(result).toMatchObject({ listings: [], total: 25, page: 2, limit: 10, hasMore: true });
  });
  it('loads the complete live place index across pages', async () => {
    const records = Array.from({ length: 101 }, (_, index) => ({ _id: new Types.ObjectId(), destinationName: 'Catalog city ' + index, destinationCountry: 'Catalog country', destinationSlug: 'city-' + index }));
    getDestinations.mockResolvedValueOnce({ list: records.slice(0, 100), metaCounter: [{ total: 101 }] }).mockResolvedValueOnce({ list: records.slice(100), metaCounter: [{ total: 101 }] });
    expect(await catalog.places()).toHaveLength(101);
    expect(getDestinations).toHaveBeenCalledTimes(2);
  });
  it('preserves an explicit test-data marker instead of describing a demo entry as verified inventory', async () => {
    getProperties.mockResolvedValue({ list: [{ _id: new Types.ObjectId(), destinationId: new Types.ObjectId(places[0].id), propertyName: 'Catalog hotel', propertyDesc: 'This is a fictional AURORA test listing with synthetic pricing.', propertyCity: 'Seul', pricePerNight: 200, currency: 'USD', maxGuests: 2, propertyImages: [] }], metaCounter: [{ total: 1 }] });
    const result = await catalog.search({ kind: 'hotel', city: 'Seoul' }, places);
    expect(result.listings[0].testListing).toBe(true);
    expect(result.listings[0].description).toContain('fictional AURORA');
  });

});
