// Photography journal page state: the current chapter (scroll sync, chips, deep links),
// the tag filter, and the event contract with the globe (see src/lib/journal.ts).
import {
  JOURNAL_STATE,
  JOURNAL_GOTO,
  JOURNAL_READY,
  JOURNAL_CLOSE_PANEL,
  type JournalState,
  type JournalGotoDetail,
} from '../lib/journal';

const CHIP_ACTIVE = ['bg-accent-950', 'text-white', 'ring-1', 'ring-inset', 'ring-accent-700'];
const CHIP_IDLE = ['bg-raised-2', 'text-ink-muted'];
/** A chapter becomes current once its top passes this fraction of the viewport. */
const READING_LINE = 0.45;

let controller: AbortController | null = null;

function teardown() {
  controller?.abort();
  controller = null;
}

function init() {
  teardown();
  const root = document.getElementById('journal');
  if (!root) return;
  controller = new AbortController();
  const { signal } = controller;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const chapters = [...root.querySelectorAll<HTMLElement>('[data-chapter]')];
  const photos = [...root.querySelectorAll<HTMLElement>('[data-photo]')];
  const chips = [...document.querySelectorAll<HTMLButtonElement>('[data-chip]')];
  const tagButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-tag]')];
  const clearBtn = document.getElementById('filter-clear');
  const filterCount = document.querySelector<HTMLElement>('[data-filter-count]');

  const activeTags = new Set<string>();
  let current: string | null = null;
  let navigating = false;
  let navTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  const slugOf = (el: HTMLElement) => el.dataset.chapter!;
  const visibleChapters = () => chapters.filter((c) => !c.hidden);
  const visiblePhotos = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-photo]:not([data-filtered-out])')];
  const counts = () => Object.fromEntries(chapters.map((c) => [slugOf(c), visiblePhotos(c).length]));

  function emit() {
    document.dispatchEvent(new CustomEvent<JournalState>(JOURNAL_STATE, { detail: { current, counts: counts() } }));
  }

  function setCurrent(slug: string | null, force = false) {
    if (slug === current && !force) return;
    current = slug;
    for (const chip of chips) {
      const on = chip.dataset.chip === slug;
      chip.classList.remove(...(on ? CHIP_IDLE : CHIP_ACTIVE));
      chip.classList.add(...(on ? CHIP_ACTIVE : CHIP_IDLE));
      if (on) chip.setAttribute('aria-current', 'true');
      else chip.removeAttribute('aria-current');
    }
    emit();
  }

  // The current chapter is the last visible one whose top has passed the reading line;
  // at the very bottom of the page it's the last visible chapter, however short.
  function syncFromScroll() {
    frame = 0;
    if (navigating) return;
    const visible = visibleChapters();
    if (visible.length === 0) return;
    const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    if (atBottom) return setCurrent(slugOf(visible[visible.length - 1]));
    const line = innerHeight * READING_LINE;
    const passed = visible.filter((c) => c.getBoundingClientRect().top <= line);
    setCurrent(slugOf(passed[passed.length - 1] ?? visible[0]));
  }

  function goto(slug: string) {
    const target = chapters.find((c) => slugOf(c) === slug);
    if (!target || target.hidden) return;
    navigating = true;
    clearTimeout(navTimer);
    const done = () => {
      navigating = false;
      clearTimeout(navTimer);
      removeEventListener('scrollend', done);
    };
    addEventListener('scrollend', done, { signal });
    navTimer = setTimeout(done, 1200);
    setCurrent(slug);
    history.replaceState(history.state, '', `#${slug}`);
    document.dispatchEvent(new CustomEvent(JOURNAL_CLOSE_PANEL));
    target.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
    target.querySelector<HTMLElement>('[data-chapter-heading]')?.focus({ preventScroll: true });
  }

  function applyFilter() {
    const tags = [...activeTags];
    for (const photo of photos) {
      const own = (photo.dataset.tags ?? '').split(',');
      photo.toggleAttribute('data-filtered-out', !tags.every((t) => own.includes(t)));
    }
    const compatible = new Set<string>();
    for (const chapter of chapters) {
      const slug = slugOf(chapter);
      const visible = visiblePhotos(chapter);
      chapter.querySelectorAll('[data-lead]').forEach((el) => el.removeAttribute('data-lead'));
      visible[0]?.setAttribute('data-lead', '');
      // A photo promoted to lead is shown much larger: let the browser pick a bigger source
      for (const photo of chapter.querySelectorAll<HTMLElement>('[data-photo]')) {
        const img = photo.querySelector('img');
        const sizes = photo.hasAttribute('data-lead') ? photo.dataset.sizesLead : photo.dataset.sizesTile;
        if (img && sizes && img.sizes !== sizes) img.sizes = sizes;
      }
      chapter.hidden = visible.length === 0;
      visible.forEach((p) => (p.dataset.tags ?? '').split(',').filter(Boolean).forEach((t) => compatible.add(t)));
      document.querySelectorAll(`[data-chapter-count="${slug}"]`).forEach((el) => (el.textContent = String(visible.length)));
      document.querySelectorAll(`[data-chapter-noun="${slug}"]`).forEach((el) => (el.textContent = visible.length === 1 ? 'photo' : 'photos'));
      const chip = chips.find((c) => c.dataset.chip === slug);
      if (chip) chip.disabled = visible.length === 0;
    }
    for (const btn of tagButtons) {
      const tag = btn.dataset.tag!;
      btn.setAttribute('aria-pressed', String(activeTags.has(tag)));
      btn.hidden = !activeTags.has(tag) && !compatible.has(tag);
    }
    if (filterCount) {
      filterCount.textContent = String(activeTags.size);
      filterCount.hidden = activeTags.size === 0;
    }
    if (clearBtn) clearBtn.hidden = activeTags.size === 0;

    const currentEl = chapters.find((c) => slugOf(c) === current);
    if (!currentEl || currentEl.hidden) setCurrent(visibleChapters()[0] ? slugOf(visibleChapters()[0]) : null);
    else emit();
  }

  // Initial current: a valid deep link, else the first chapter. Once the browser has
  // restored or applied the scroll position, the hash only stays authoritative if its
  // chapter is actually on screen (a stale #hash after Back/reload must not win).
  let hashSlug = '';
  try {
    hashSlug = decodeURIComponent(location.hash.slice(1));
  } catch {
    hashSlug = location.hash.slice(1);
  }
  const fromHash = chapters.find((c) => slugOf(c) === hashSlug && !c.hidden);
  setCurrent(fromHash ? hashSlug : visibleChapters()[0] ? slugOf(visibleChapters()[0]) : null, true);
  const settle = requestAnimationFrame(() => {
    const box = fromHash?.getBoundingClientRect();
    if (!box || box.top >= innerHeight || box.bottom <= 0) syncFromScroll();
  });
  signal.addEventListener('abort', () => cancelAnimationFrame(settle));

  addEventListener(
    'scroll',
    () => {
      if (!frame) frame = requestAnimationFrame(syncFromScroll);
    },
    { passive: true, signal },
  );
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    clearTimeout(navTimer);
    root.inert = false;
  });

  for (const chip of chips) chip.addEventListener('click', () => goto(chip.dataset.chip!), { signal });
  for (const btn of tagButtons) {
    btn.addEventListener(
      'click',
      () => {
        const tag = btn.dataset.tag!;
        if (activeTags.has(tag)) activeTags.delete(tag);
        else activeTags.add(tag);
        applyFilter();
      },
      { signal },
    );
  }
  clearBtn?.addEventListener(
    'click',
    () => {
      activeTags.clear();
      applyFilter();
    },
    { signal },
  );

  // Phones: the slim bar names the current chapter and opens the aside as a panel
  const bar = document.getElementById('journal-bar');
  const aside = document.getElementById('journal-aside');
  const barLabel = bar?.querySelector('[data-bar-current]');
  const chevron = bar?.querySelector('[data-bar-chevron]');
  const titleOf = (slug: string | null) =>
    chapters.find((c) => slugOf(c) === slug)?.querySelector('h2')?.textContent?.trim() ?? '';
  function setPanel(open: boolean, refocus = false) {
    if (!bar || !aside) return;
    aside.toggleAttribute('data-open', open);
    bar.setAttribute('aria-expanded', String(open));
    chevron?.classList.toggle('rotate-180', open);
    // While the panel covers the page, keep keyboard focus inside it
    root!.inert = open;
    if (open) (chips.find((c) => c.dataset.chip === current && !c.disabled) ?? chips.find((c) => !c.disabled))?.focus();
    else if (refocus) bar.focus();
  }
  bar?.addEventListener('click', () => setPanel(bar.getAttribute('aria-expanded') !== 'true'), { signal });
  document.addEventListener(JOURNAL_CLOSE_PANEL, () => setPanel(false), { signal });
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && bar?.getAttribute('aria-expanded') === 'true') setPanel(false, true);
    },
    { signal },
  );
  document.addEventListener(
    JOURNAL_STATE,
    (e) => {
      if (barLabel) barLabel.textContent = titleOf((e as CustomEvent<JournalState>).detail.current);
    },
    { signal },
  );
  if (barLabel) barLabel.textContent = titleOf(current);

  document.addEventListener(JOURNAL_GOTO, (e) => goto((e as CustomEvent<JournalGotoDetail>).detail.chapter), { signal });
  document.addEventListener(JOURNAL_READY, emit, { signal });
}

document.addEventListener('astro:page-load', init);
document.addEventListener('astro:before-swap', teardown);
