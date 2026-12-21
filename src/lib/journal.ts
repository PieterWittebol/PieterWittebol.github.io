// The photography travel journal: photos grouped into chapters by country, plus the
// event contract between the page script and the globe. Imports nothing at runtime,
// so tests can load it directly.

export const JOURNAL_STATE = 'journal:state'; // page script → globe / mobile bar
export const JOURNAL_GOTO = 'journal:goto'; // globe → page script
export const JOURNAL_READY = 'journal:ready'; // globe mounted → page script re-emits the last state
export const JOURNAL_CLOSE_PANEL = 'journal:close-panel'; // page script → mobile panel

export interface JournalState {
  /** Slug of the current chapter. */
  current: string | null;
  /** Visible photos per chapter slug; 0 means filtered out entirely. */
  counts: Record<string, number>;
}
export interface JournalGotoDetail {
  chapter: string;
}

export interface Chapter<P> {
  slug: string;
  number: number;
  /** "Chapter 01" */
  label: string;
  country: string | null;
  title: string;
  span: string;
  photos: P[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ELSEWHERE = 'Elsewhere';

export function slugify(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** "Mar 2025", "Feb – Mar 2025" or "2023 – 2025" (UTC, as content dates are). */
export function formatDateSpan(dates: Date[]): string {
  const times = dates.map((d) => d.valueOf());
  const first = new Date(Math.min(...times));
  const last = new Date(Math.max(...times));
  const [y0, y1] = [first.getUTCFullYear(), last.getUTCFullYear()];
  const [m0, m1] = [first.getUTCMonth(), last.getUTCMonth()];
  if (y0 !== y1) return `${y0} – ${y1}`;
  if (m0 !== m1) return `${MONTHS[m0]} – ${MONTHS[m1]} ${y1}`;
  return `${MONTHS[m1]} ${y1}`;
}

/**
 * Group photos into chapters by country. Chapters run newest first (by their newest
 * photo), photos within a chapter newest first; photos without a country form a final
 * "Elsewhere" chapter.
 */
export function buildChapters<P extends { date: Date; country?: string }>(photos: P[]): Chapter<P>[] {
  const groups = new Map<string, { country: string | null; photos: P[] }>();
  for (const photo of photos) {
    const country = photo.country?.trim() || null;
    const key = country ? slugify(country) : slugify(ELSEWHERE);
    if (!groups.has(key)) groups.set(key, { country, photos: [] });
    groups.get(key)!.photos.push(photo);
  }

  const newest = (ps: P[]) => Math.max(...ps.map((p) => p.date.valueOf()));
  const ordered = [...groups.entries()]
    .map(([slug, g]) => ({ slug, ...g, photos: [...g.photos].sort((a, b) => b.date.valueOf() - a.date.valueOf()) }))
    .sort((a, b) => {
      if (!a.country !== !b.country) return a.country ? -1 : 1;
      return newest(b.photos) - newest(a.photos);
    });

  return ordered.map((g, i) => ({
    slug: g.slug,
    number: i + 1,
    label: `Chapter ${String(i + 1).padStart(2, '0')}`,
    country: g.country,
    title: g.country ?? ELSEWHERE,
    span: formatDateSpan(g.photos.map((p) => p.date)),
    photos: g.photos,
  }));
}
