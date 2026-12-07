import { matchCountry, matchPlace, normalizePlaceName } from './ai.places';
import type { AiPlace } from './ai.types';

describe('Catalog-driven location matching', () => {
  const places: AiPlace[] = [
    { id: 'a'.repeat(24), name: 'Seul', slug: 'seul', country: 'South Korea' },
    { id: 'b'.repeat(24), name: 'Busan', slug: 'busan', country: 'South Korea' },
    { id: 'c'.repeat(24), name: 'Tokyo', slug: 'tokyo', country: 'Japan' },
  ];

  it.each(['Seoul', 'Seul', '서울', 'Сеул', 'Seulda'])('resolves %s to the actual stored city instead of an invented spelling', value => {
    expect(matchPlace(value, places).place?.id).toBe(places[0].id);
    expect(matchPlace(value, places).place?.name).toBe('Seul');
  });
  it.each(['Pusan', '부산', 'Бусан'])('supports %s without a city-specific fallback array', value => {
    expect(matchPlace(value, places).place?.id).toBe(places[1].id);
  });
  it('supports newly added catalog cities and transposed typos', () => {
    const added = { id: 'd'.repeat(24), name: 'Amsterdam', slug: 'amsterdam', country: 'Netherlands' };
    expect(matchPlace('Amstredam', [...places, added]).place?.id).toBe(added.id);
  });
  it('asks for clarification on equally plausible matches', () => {
    const candidates = ['Nara', 'Naha'].map((name, index) => ({ id: String(index).repeat(24), name, slug: name.toLowerCase(), country: 'Japan' }));
    expect(matchPlace('Nala', candidates).place).toBeUndefined();
    expect(matchPlace('Nala', candidates).ambiguous).toHaveLength(2);
    expect(matchPlace('Nara', candidates).place?.name).toBe('Nara');
  });
  it('does not change an unknown city or country into a different available place', () => {
    expect(matchPlace('Berlin', places).place).toBeUndefined();
    expect(matchCountry('Austria', [{ id: 'e'.repeat(24), name: 'Sydney', slug: 'sydney', country: 'Australia' }])).toBeUndefined();
    expect(normalizePlaceName('São Paulo')).toBe('saopaulo');
  });
});
