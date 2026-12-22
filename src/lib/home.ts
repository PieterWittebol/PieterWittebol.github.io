// Data helpers for the home page. Only imports journal.ts (with its extension), so
// tests can load it directly in Node.
import { slugify, type Chapter } from './journal.ts';

export interface HeroCaption {
  title: string;
  place: string | null;
  /** The photo's chapter in the photography journal. */
  href: string;
}

export function heroCaption(p: { title: string; location?: string; country?: string }): HeroCaption {
  const country = p.country?.trim();
  return {
    title: p.title,
    place: p.location?.trim() || country || null,
    href: `/photography#${country ? slugify(country) : 'elsewhere'}`,
  };
}

/** The first photos of a chapter (its lead, then the next newest). */
export function previewPhotos<P>(chapter: Pick<Chapter<P>, 'photos'>, max = 3): P[] {
  return chapter.photos.slice(0, max);
}
