import type { AiPlace } from './ai.types';

// Transliteration rules describe alphabets, not a hardcoded destination catalog.
const cyrillic: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  қ: 'q', ғ: 'g', ҳ: 'h', ў: 'o', і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};
const initials = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const vowels = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const finals = ['', 'k', 'k', 'ks', 'n', 'nj', 'nh', 't', 'l', 'lk', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'p', 'ps', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 'h'];

export function normalizePlaceName(value: string): string {
  return Array.from(value.toLowerCase().replace(/(?:특별자치시|특별자치도|특별시|광역시|에서|으로|시)$/u, '')).map(character => {
    const syllable = character.codePointAt(0)! - 0xac00;
    if (syllable >= 0 && syllable < 11172) return initials[Math.floor(syllable / 588)] + vowels[Math.floor(syllable / 28) % 21] + finals[syllable % 28];
    return cyrillic[character] ?? character;
  }).join('').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');
}

function variants(value: string): string[] {
  const normalized = normalizePlaceName(value);
  const values = new Set([normalized]);
  const withoutCity = normalizePlaceName(value.replace(/\s+city$/i, ''));
  if (withoutCity) values.add(withoutCity);
  if (normalized.length > 5) values.add(normalized.replace(/(?:dagi|dan|ga|da)$/, ''));
  return [...values].filter(Boolean);
}

function distance(left: string, right: string): number {
  const rows = Array.from({ length: left.length + 1 }, (_, index) => [index, ...Array(right.length).fill(0)]);
  for (let index = 0; index <= right.length; index++) rows[0][index] = index;
  for (let a = 1; a <= left.length; a++) for (let b = 1; b <= right.length; b++) {
    rows[a][b] = Math.min(rows[a - 1][b] + 1, rows[a][b - 1] + 1, rows[a - 1][b - 1] + (left[a - 1] === right[b - 1] ? 0 : 1));
    if (a > 1 && b > 1 && left[a - 1] === right[b - 2] && left[a - 2] === right[b - 1]) rows[a][b] = Math.min(rows[a][b], rows[a - 2][b - 2] + 1);
  }
  return rows[left.length][right.length];
}

export type PlaceMatch = { place?: AiPlace; ambiguous?: AiPlace[] };

/** Only a unique, close catalog match is corrected automatically. Ambiguity is surfaced. */
export function matchPlace(value: string, places: AiPlace[]): PlaceMatch {
  const inputs = variants(value);
  const ranked = places.map(place => {
    const names = [...variants(place.name), ...variants(place.slug)];
    let score = 0;
    for (const input of inputs) for (const name of names) {
      if (input === name) score = 1;
      else if (input.length >= 4 && name.length >= 4) {
        const edits = distance(input, name), maxLength = Math.max(input.length, name.length);
        if (edits <= (maxLength >= 7 ? 2 : 1)) score = Math.max(score, 1 - edits / maxLength);
      }
    }
    return { place, score };
  }).filter(item => item.score >= 0.72).sort((a, b) => b.score - a.score);
  if (!ranked.length) return {};
  if (ranked[1] && ranked[0].score - ranked[1].score < 0.12) return { ambiguous: ranked.filter(item => ranked[0].score - item.score < 0.12).slice(0, 4).map(item => item.place) };
  return { place: ranked[0].place };
}

export function matchCountry(value: string, places: AiPlace[]): string | undefined {
  const normalized = normalizePlaceName(value);
  return places.find(place => normalizePlaceName(place.country) === normalized)?.country;
}
