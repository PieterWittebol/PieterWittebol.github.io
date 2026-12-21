<script lang="ts">
  // The photography globe, drawn as the logo's white ball (d3-geo orthographic, SVG).
  // Server-rendered already turned to the first chapter, then hydrated: it follows the
  // page's current chapter (journal:state) and asks the page to jump when a visited
  // country is clicked (journal:goto). See src/scripts/journal.ts for the other side.
  import { onMount } from 'svelte';
  import { geoOrthographic, geoPath, geoGraticule10, geoDistance } from 'd3-geo';
  import globeJson from '../data/globe.json';
  import { resolveCountry, type GlobeData, type GlobeShape, type GlobeTarget } from '../lib/countries';
  import { WHITE_BALL as B } from '../lib/white-ball';
  import { JOURNAL_STATE, JOURNAL_GOTO, JOURNAL_READY, type JournalState } from '../lib/journal';

  interface GlobeCountry {
    slug: string;
    name: string;
    count: number;
  }
  let { countries, initial }: { countries: GlobeCountry[]; initial: string | null } = $props();

  const uid = $props.id();
  const data = globeJson as unknown as GlobeData;

  const SIZE = 300;
  const R = 140;
  const MID = SIZE / 2;
  const TWEEN_MS = 1000;
  const IDLE_MS = 3000;
  const DEFAULT_CENTRE: [number, number] = [0, 20];

  // The logo's highlight, scaled from its 128-box onto this sphere
  const hl = {
    cx: MID + ((B.highlight.cx - B.sphere.cx) / B.sphere.r) * R,
    cy: MID + ((B.highlight.cy - B.sphere.cy) / B.sphere.r) * R,
    r: (B.highlight.r / B.sphere.r) * R,
  };

  type Visited = GlobeCountry & { target: GlobeTarget };
  const visited: Visited[] = countries
    .map((c) => ({ ...c, target: resolveCountry(c.name, data) }))
    .filter((v): v is Visited => v.target !== null);
  const visitedIso = new Set(visited.map((v) => v.target.iso));
  const land = data.shapes.filter((s) => !visitedIso.has(s.iso));
  const visitedShapes = visited
    .filter((v) => v.target.kind === 'shape')
    .map((v) => ({ ...v, shape: data.shapes.find((s) => s.iso === v.target.iso) as GlobeShape }));
  const visitedDots = visited.filter((v) => v.target.kind === 'dot');
  const label = `Globe of the countries in this journal: ${visited.map((v) => v.name).join(', ')}`;

  const centroidOf = (slug: string | null) => visited.find((v) => v.slug === slug)?.target.c ?? null;
  const start = centroidOf(initial) ?? DEFAULT_CENTRE;

  let rotation = $state<[number, number]>([-start[0], -start[1]]);
  let current = $state<string | null>(initial);
  let counts = $state<Record<string, number>>(Object.fromEntries(countries.map((c) => [c.slug, c.count])));
  let tooltip = $state<{ x: number; y: number; text: string } | null>(null);

  const projection = $derived(geoOrthographic().translate([MID, MID]).scale(R).rotate(rotation).precision(0.5));
  const path = $derived(geoPath(projection));
  const centre = $derived<[number, number]>([-rotation[0], -rotation[1]]);
  const rotationAttr = $derived(`${Math.round((((centre[0] + 180) % 360) + 360) % 360 - 180)},${Math.round(centre[1])}`);
  // Current last, so its outline isn't overdrawn by a neighbour
  const orderedShapes = $derived([...visitedShapes].sort((a, b) => Number(a.slug === current) - Number(b.slug === current)));

  const stateOf = (slug: string) => (counts[slug] === 0 ? 'inactive' : slug === current ? 'current' : 'visited');
  const onNearSide = (c: [number, number]) => geoDistance(c, centre) < Math.PI / 2 - 0.05;

  let wrapper: HTMLDivElement;
  let svgEl: SVGSVGElement;
  let reducedMotion = false;
  let raf = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let drag: { x: number; y: number; r0: [number, number]; moved: boolean; slug: string | null } | null = null;

  function rotateTo([lon, lat]: [number, number]) {
    cancelAnimationFrame(raf);
    const from = rotation;
    const dLambda = (((-lon - from[0]) % 360) + 540) % 360 - 180; // shortest way round
    const dPhi = -lat - from[1];
    if (reducedMotion) {
      rotation = [from[0] + dLambda, from[1] + dPhi];
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / TWEEN_MS);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      rotation = [from[0] + dLambda * e, from[1] + dPhi * e];
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function returnWhenIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const c = centroidOf(current);
      if (c) rotateTo(c);
    }, IDLE_MS);
  }

  const slugAt = (target: EventTarget | null) =>
    (target as Element | null)?.closest?.('[data-slug]')?.getAttribute('data-slug') ?? null;

  function showTooltip(e: PointerEvent) {
    const slug = slugAt(e.target);
    const v = visited.find((x) => x.slug === slug);
    const n = slug ? counts[slug] : 0;
    if (!v || !n) {
      tooltip = null;
      return;
    }
    const box = wrapper.getBoundingClientRect();
    tooltip = { x: e.clientX - box.left, y: e.clientY - box.top, text: `${v.name} · ${n} ${n === 1 ? 'photo' : 'photos'}` };
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    cancelAnimationFrame(raf);
    clearTimeout(idleTimer);
    drag = { x: e.clientX, y: e.clientY, r0: [...rotation], moved: false, slug: slugAt(e.target) };
    svgEl.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag) return showTooltip(e);
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    tooltip = null;
    const degPerPx = 57.3 / ((R * svgEl.getBoundingClientRect().width) / SIZE);
    rotation = [drag.r0[0] + dx * degPerPx, Math.max(-90, Math.min(90, drag.r0[1] - dy * degPerPx))];
  }

  function onPointerUp() {
    if (!drag) return;
    const { moved, slug } = drag;
    drag = null;
    if (moved) return returnWhenIdle();
    const jumps = !!slug && counts[slug] > 0 && slug !== current;
    if (slug && counts[slug] > 0) {
      document.dispatchEvent(new CustomEvent(JOURNAL_GOTO, { detail: { chapter: slug } }));
    }
    // The press cancelled any turn in progress; finish it unless a jump starts a new one
    if (!jumps) {
      const c = centroidOf(current);
      if (c) rotateTo(c);
    }
  }

  function onPointerCancel() {
    if (drag?.moved) returnWhenIdle();
    drag = null;
  }

  onMount(() => {
    reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<JournalState>).detail;
      counts = detail.counts;
      if (detail.current === current) return;
      current = detail.current;
      const c = centroidOf(current);
      if (c && !drag) rotateTo(c);
    };
    document.addEventListener(JOURNAL_STATE, onState);
    document.dispatchEvent(new CustomEvent(JOURNAL_READY));
    return () => {
      document.removeEventListener(JOURNAL_STATE, onState);
      cancelAnimationFrame(raf);
      clearTimeout(idleTimer);
    };
  });
</script>

<div class="relative mx-auto w-full max-w-[300px]" data-journal-globe bind:this={wrapper}>
  <svg
    bind:this={svgEl}
    viewBox="0 0 {SIZE} {SIZE}"
    class="block h-auto w-full touch-none select-none cursor-grab active:cursor-grabbing"
    role="img"
    aria-label={label}
    data-rotation={rotationAttr}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerCancel}
    onpointerleave={() => (tooltip = null)}
  >
    <defs>
      <radialGradient id="{uid}-sphere" cx={B.sphereGradient.cx} cy={B.sphereGradient.cy} r={B.sphereGradient.r}>
        {#each B.sphereGradient.stops as s (s.offset)}
          <stop offset={s.offset} stop-color={s.color} />
        {/each}
      </radialGradient>
      <radialGradient id="{uid}-hl" cx={B.highlightGradient.cx} cy={B.highlightGradient.cy} r={B.highlightGradient.r}>
        {#each B.highlightGradient.stops as s (s.offset)}
          <stop offset={s.offset} stop-color={s.color} stop-opacity={s.opacity} />
        {/each}
      </radialGradient>
    </defs>

    <circle cx={MID} cy={MID} r={R} fill="url(#{uid}-sphere)" />
    <path d={path(geoGraticule10())} fill="none" stroke="#000" stroke-opacity="0.06" stroke-width="0.5" />
    <g fill="#cfcac4">
      {#each land as s (s.iso)}
        <path d={path(s.geometry as GeoJSON.Geometry)} />
      {/each}
    </g>
    {#each orderedShapes as v (v.slug)}
      <path class="country" d={path(v.shape.geometry as GeoJSON.Geometry)} data-slug={v.slug} data-state={stateOf(v.slug)} />
    {/each}
    {#each visitedDots as v (v.slug)}
      {#if onNearSide(v.target.c)}
        {@const p = projection(v.target.c)}
        {#if p}
          <circle class="country" cx={p[0]} cy={p[1]} r="4" data-slug={v.slug} data-state={stateOf(v.slug)} />
        {/if}
      {/if}
    {/each}
    <circle cx={hl.cx} cy={hl.cy} r={hl.r} fill="url(#{uid}-hl)" pointer-events="none" />
  </svg>

  <div
    role="tooltip"
    hidden={!tooltip}
    class="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[130%] whitespace-nowrap rounded bg-raised-2 px-2 py-1 text-xs text-ink shadow-lg"
    style:left="{tooltip?.x ?? 0}px"
    style:top="{tooltip?.y ?? 0}px"
  >
    {tooltip?.text}
  </div>
</div>

<style>
  svg {
    filter: drop-shadow(0 18px 30px rgb(0 0 0 / 0.5));
  }
  .country {
    stroke-linejoin: round;
  }
  .country[data-state='visited'] {
    fill: #7a1717;
    cursor: pointer;
  }
  .country[data-state='current'] {
    fill: #b11d1d;
    stroke: #fbbf24;
    stroke-width: 1.5;
    cursor: pointer;
  }
  .country[data-state='inactive'] {
    fill: #7a1717;
    fill-opacity: 0.3;
  }
</style>
