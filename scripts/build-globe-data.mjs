// Generates src/data/globe.json: trimmed Natural Earth 110m country shapes for the
// photography globe, plus dots for countries too small to appear at 110m.
// Run: node scripts/build-globe-data.mjs  (needs network once, for the 50m source of the dots)
import { readFileSync, writeFileSync } from 'node:fs';
import { geoArea, geoCentroid } from 'd3-geo';
import { COUNTRY_ISO } from '../src/lib/countries.ts';

const SRC_110M = new URL('./data/ne_110m_admin_0_countries.geojson', import.meta.url);
const SRC_50M =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_admin_0_countries.geojson';
const OUT = new URL('../src/data/globe.json', import.meta.url);

const round = (n) => Math.round(n * 10) / 10;

function roundRing(ring) {
  const out = [];
  for (const [x, y] of ring) {
    const p = [round(x), round(y)];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}

function trimGeometry(g) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const trimmed = polys
    .map((poly) => poly.map(roundRing).filter((ring) => ring.length >= 4))
    .filter((poly) => poly.length > 0);
  return trimmed.length === 1
    ? { type: 'Polygon', coordinates: trimmed[0] }
    : { type: 'MultiPolygon', coordinates: trimmed };
}

// Centroid of the largest polygon, so e.g. France isn't pulled towards French Guiana
function mainCentroid(g) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let best = null;
  let bestArea = -1;
  for (const coordinates of polys) {
    const poly = { type: 'Polygon', coordinates };
    const a = geoArea(poly);
    if (a > bestArea) [best, bestArea] = [poly, a];
  }
  const [lon, lat] = geoCentroid(best);
  return [round(lon), round(lat)];
}

const namesOf = (p) =>
  [...new Set([p.NAME, p.NAME_LONG, p.ADMIN, p.FORMAL_EN].filter(Boolean).map((n) => n.toLowerCase()))];

const isoOf = (p) =>
  p.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : (COUNTRY_ISO[p.NAME] ?? COUNTRY_ISO[p.ADMIN] ?? p.ADM0_A3);

const ne110 = JSON.parse(readFileSync(SRC_110M, 'utf8'));
const shapes = ne110.features.map((f) => ({
  iso: isoOf(f.properties),
  name: f.properties.NAME,
  names: namesOf(f.properties),
  c: mainCentroid(f.geometry),
  geometry: trimGeometry(f.geometry),
}));

const have = new Set(shapes.map((s) => s.iso));
const missing = Object.entries(COUNTRY_ISO).filter(([, iso]) => !have.has(iso));

const ne50 = await (await fetch(SRC_50M)).json();
const dots = [];
const unplaced = [];
for (const [name, iso] of missing) {
  const f =
    ne50.features.find((x) => isoOf(x.properties) === iso) ||
    ne50.features.find((x) => namesOf(x.properties).includes(name.toLowerCase()));
  if (!f) {
    unplaced.push(`${iso} ${name}`);
    continue;
  }
  dots.push({ iso, name, names: [...new Set([name.toLowerCase(), ...namesOf(f.properties)])], c: mainCentroid(f.geometry) });
}

writeFileSync(OUT, JSON.stringify({ shapes, dots }));
console.log(`shapes ${shapes.length}, dots ${dots.length}, bytes ${readFileSync(OUT).length}`);
if (unplaced.length) console.log(`not placed (no geometry at 50m): ${unplaced.join(', ')}`);
