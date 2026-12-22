# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm dev          # Start dev server at localhost:4321
pnpm build        # Build production site to ./dist/
pnpm preview      # Preview production build locally
```

Package manager is **pnpm**. There are no test commands.

## Architecture

This is a personal portfolio/blog site built with **Astro 5**, **Svelte 5**, and **Tailwind CSS 4**. It deploys automatically to GitHub Pages (https://wittebol.be) on push to `master` via GitHub Actions.

### Content Collections

Content lives in `src/content/` as Markdown files. Schemas are defined in `src/content.config.ts`:

- **photography** — individual `.md` files per photo with co-located images; frontmatter includes `title`, `date`, `image`, `tags`, and optionals: `location`, `country`, `camera`, `draft` (default `false`), `background` (default `false`)
- **woodworking** — each project is a folder with `index.md` and an `images/` subdirectory; frontmatter includes `title`, `date`, `description`, `coverImage`, `tags`
- **about** — single `index.md` for the CV/about page

### Pages & Routing

`src/pages/` maps directly to routes. Pages fetch content via Astro's `getCollection()` API and pass it to components.

### Components

`src/components/` contains reusable Astro and Svelte components. Svelte is used for interactive elements. Static layout/UI pieces are Astro components.

Key components:
- `JournalGlobe.svelte` — the Photography globe: an SVG globe (d3-geo orthographic) drawn as the logo's white ball. Server-rendered already turned to the first chapter, hydrated with `client:load`. It talks to `src/scripts/journal.ts` only through `journal:*` document events (contract in `src/lib/journal.ts`)
- `Chapter.astro` / `JournalPhoto.astro` — one country chapter of the Photography travel journal, and one photo in it (justified rows, no cropping)
- `WhiteBall.astro` — the white-ball logo drawing; its gradient comes from `src/lib/white-ball.ts`, which the globe shares
- `ModelViewer.svelte` — 3D model viewer for woodworking projects. It must not trap page scrolling: the wheel zooms only after a click in the viewer, and `touch-action` stays `pan-y`
- `Tag.astro` — the pill used for woodworking tags and About skills
- `Nav.svelte` — mobile hamburger navigation

### Styling

Tailwind CSS 4 is configured via the Vite plugin (no `tailwind.config.js`). Global styles and theme customizations are in `src/styles/`. The `@tailwindcss/typography` plugin styles Markdown-rendered content.

The site is dark-only. Colours come from semantic tokens in the `@theme` block of `src/styles/global.css` (`surface`, `raised`, `raised-2`, `line`, `ink`, `ink-muted`, `ink-faint`) plus the `accent` (burgundy) and `amber` scales. Use `bg-surface`, `text-ink` and so on, not raw `gray-*` or white classes. The burgundy header bar and the white-ball logo are fixed brand elements. Prose colour variables and the `.prose a` rules live outside `@layer` on purpose, because the typography plugin would otherwise override them.

### Image Handling

Sharp handles image optimization at build time. PhotoSwipe 5 provides the lightbox gallery for the photography section.

### Gotchas

- **Hero background rotation** — the landing page randomly picks a photo to use as the hero background. Only photos with `background: true` in their frontmatter are eligible. Photos without this flag never appear in the hero.
- **Journal chapters** — the `country` field on photography entries groups photos into chapters (newest chapter first) and places them on the globe. Entries without a `country` go in a final "Elsewhere" chapter with no globe spot. Chapters are deep-linkable as `/photography#<slug>` (e.g. `#south-africa`).
- **Globe country names** — names resolve via `COUNTRY_ISO` in `src/lib/countries.ts`, then via Natural Earth names. A name that resolves to nothing logs `[journal] country not on globe` during the build; its chapter still appears.
- **Globe data** — `src/data/globe.json` is generated. Regenerate it with `node scripts/build-globe-data.mjs` (needs network once, for the 50m source of small-country dots).
