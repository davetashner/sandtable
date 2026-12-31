/**
 * Opening an event from a causal chain lands the clock on that event, whichever
 * clock range it belongs to (sand-vys.3).
 *
 * Runs on the Civil War pack rather than the seed one: its epilogue is the
 * chapter whose events fall years after the campaign's last day (ADR 0015).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const PACK = '1918-russian-civil-war';
const EPILOGUE = `${PACK}:epilogue-what-the-war-made`;

vi.mock('virtual:sandtable-pack', async () => {
  const { contentBundleJson, listPackIds, packEntityIds } =
    await import('../scripts/lib/pack-bundle.js');
  return {
    PACK_URLS: {},
    PACK_IDS: packEntityIds('content', listPackIds('content')),
    PACK_DEFAULT: '1918-russian-civil-war',
    PACK_INDEX: '',
    PACK_INLINE: JSON.parse(contentBundleJson('content', '1918-russian-civil-war')) as unknown,
  };
});
vi.mock('./ui/MapSurface.js', () => ({ default: () => null }));

const { App } = await import('./App.js');
const { loadCardViews } = await import('./features/dossier/dossier-card-loader.js');
// Fetched when idle in the app; here already, so a card opens in the render that asks.
await loadCardViews();
const { packIndex, seed } = await import('./packs/seed.js');

const slot = (name: string) => new URLSearchParams(window.location.search).get(name);
const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: /^Time — / });
const entity = (id: string) =>
  screen.getAllByRole('button', { name: packIndex.labels.get(id)! })[0]!;
const from = (id: string) => packIndex.spans.events.get(id)!.from;

it('enters the epilogue to reach an event the campaign’s clock cannot hold', async () => {
  const event = `${PACK}:epilogue-event-barbarossa`;
  expect(from(event)).toBeGreaterThan(Date.parse(seed.pack.timeRange.end));
  window.history.replaceState(null, '', `/?pack=${PACK}&card=${PACK}:link-purge-to-1941`);
  render(<App />);

  fireEvent.click(entity(event));
  await waitFor(() => expect(slot('focus')).toBe(EPILOGUE));
  expect(Number(slider().value)).toBe(from(event));
  expect(Date.parse(slot('t')!)).toBe(from(event));

  // Already inside: the other end of the same link is a plain seek.
  const purge = `${PACK}:epilogue-event-military-purge`;
  fireEvent.click(entity(purge));
  expect(slot('focus')).toBe(EPILOGUE);
  expect(Number(slider().value)).toBe(from(purge));
});

it('leaves the epilogue to reach an event of the campaign’s own', () => {
  const link = seed.links.find((l) => seed.events.some((e) => e.id === l.from || e.id === l.to))!;
  const event = [link.from, link.to].find((id) => seed.events.some((e) => e.id === id))!;
  window.history.replaceState(null, '', `/?pack=${PACK}&focus=${EPILOGUE}&card=${link.id}`);
  render(<App />);
  expect(Number(slider().max)).toBeGreaterThan(Date.parse(seed.pack.timeRange.end));

  fireEvent.click(entity(event));
  expect(slot('focus')).toBeNull();
  expect(Number(slider().value)).toBe(from(event));
});

it('seeks to an event when clicked from narrative prose without setting ?card=', () => {
  const event = `${PACK}:event-military-specialists`;
  // Open beat 03-the-train (July–September 1918), which links to the June 1918 event.
  window.sessionStorage.setItem(`sandtable:opening-seen:${PACK}`, '1');
  window.history.replaceState(null, '', `/?pack=${PACK}&t=1918-08-15T00:00:00Z`);
  render(<App />);

  const link = screen.getAllByRole('link').find((a) => a.getAttribute('data-entity') === event)!;
  expect(link.getAttribute('data-kind')).toBe('event');
  expect(link.getAttribute('href')).not.toContain('card=');

  fireEvent.click(link, { button: 0 });
  expect(slot('card')).toBeNull();
  expect(Number(slider().value)).toBe(from(event));
  expect(Date.parse(slot('t')!)).toBe(from(event));
});

it('seeks to an epilogue sub-event clicked from prose without setting ?card=', () => {
  const event = `${PACK}:epilogue-event-military-purge`;
  window.sessionStorage.setItem(`sandtable:opening-seen:${PACK}`, '1');
  window.history.replaceState(null, '', `/?pack=${PACK}&focus=${EPILOGUE}&t=1930-01-01T00:00:00Z`);
  render(<App />);

  const link = screen.getAllByRole('link').find((a) => a.getAttribute('data-entity') === event)!;
  expect(link.getAttribute('data-kind')).toBe('event');
  expect(link.getAttribute('href')).toContain(`focus=${EPILOGUE}`);
  expect(link.getAttribute('href')).not.toContain('card=');

  fireEvent.click(link, { button: 0 });
  expect(slot('card')).toBeNull();
  expect(slot('focus')).toBe(EPILOGUE);
  expect(Number(slider().value)).toBe(from(event));
  expect(Date.parse(slot('t')!)).toBe(from(event));
});
