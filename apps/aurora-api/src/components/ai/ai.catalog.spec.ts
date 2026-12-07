import { Direction } from '../../libs/enums/common.enum';
import { AiCatalog } from './ai.catalog';

describe('Aurora AI catalog', () => {
  const getProperties = jest.fn().mockResolvedValue({ list: [] });
  const catalog = new AiCatalog({ getProperties } as any, {} as any, {} as any);

  beforeEach(() => getProperties.mockClear());

  it('finds hotels from a city alone and caps the requested list size', async () => {
    await expect(catalog.search({ kind: 'hotel', city: 'Seul', limit: 100 })).resolves.toEqual({
      listings: [], availabilityCheckedForDates: false,
    });
    expect(getProperties).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      limit: 10,
      search: expect.objectContaining({ propertyCityAliases: expect.arrayContaining(['Seoul', '서울']), checkIn: undefined }),
    }));
  });

  it('applies a requested price limit and sort without requiring dates', async () => {
    await catalog.search({ kind: 'hotel', city: 'Seoul', maxPrice: 65, sortByPrice: 'asc' });
    expect(getProperties).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      limit: 5, sort: 'pricePerNight', direction: Direction.ASC,
      search: expect.objectContaining({ pricePerNightRange: { start: 0, end: 65 } }),
    }));
  });
});
