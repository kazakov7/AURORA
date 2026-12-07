import { Types } from 'mongoose';
import { PropertyService } from '../property/property.service';
import { TourService } from '../tour/tour.service';
import { DestinationService } from '../destination/destination.service';

describe('AI lookups retain public catalog restrictions', () => {
  const listingId = new Types.ObjectId(), destinationId = new Types.ObjectId(), member = new Types.ObjectId();
  const aggregate = () => jest.fn().mockReturnValue({ exec: async () => [{ list: [], metaCounter: [{ total: 0 }] }] });

  it('intersects a selected hotel ID with unavailable IDs instead of replacing the selected ID', async () => {
    const query = aggregate();
    const service = Object.assign(Object.create(PropertyService.prototype), { propertyModel: { aggregate: query },
      bookingService: { getUnavailablePropertyIds: async () => [listingId] } }) as PropertyService;
    await service.getProperties(member, { page: 1, limit: 5, search: { propertyId: String(listingId), destinationIdList: [String(destinationId)], checkIn: new Date('2027-01-01'), checkOut: new Date('2027-01-03') } });
    const match = query.mock.calls[0][0][0].$match;
    expect(match).toMatchObject({ propertyStatus: 'ACTIVE', deletedAt: null });
    expect(String(match._id)).toBe(String(listingId));
    expect(String(match.$and[0]._id.$nin[0])).toBe(String(listingId));
    expect(String(match.destinationId.$in[0])).toBe(String(destinationId));
  });

  it('retains future, active and non-deleted tour restrictions for direct ID lookups', async () => {
    const query = aggregate();
    const service = Object.assign(Object.create(TourService.prototype), { tourModel: { aggregate: query } }) as TourService;
    await service.getTours(member, { page: 1, limit: 5, search: { tourId: String(listingId), destinationIdList: [String(destinationId)] } });
    const match = query.mock.calls[0][0][0].$match;
    expect(match).toMatchObject({ tourStatus: 'ACTIVE', deletedAt: null });
    expect(String(match._id)).toBe(String(listingId));
    expect(match.tourStartDate.$gte).toBeInstanceOf(Date);
  });

  it('retains active and non-deleted destination restrictions for ID lists', async () => {
    const query = aggregate();
    const service = Object.assign(Object.create(DestinationService.prototype), { destinationModel: { aggregate: query } }) as DestinationService;
    await service.getDestinations(member, { page: 1, limit: 5, search: { destinationIdList: [String(destinationId)] } });
    const match = query.mock.calls[0][0][0].$match;
    expect(match).toMatchObject({ destinationStatus: 'ACTIVE', deletedAt: null });
    expect(String(match._id.$in[0])).toBe(String(destinationId));
  });
});
