import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Gallery } from './Gallery.js';
import { NOT_IN_GALLERY, SECTIONS } from './specimens.js';

const components = readdirSync('src/ui')
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  .map((f) => f.replace(/\.tsx$/, ''));

const covered = new Set(SECTIONS.flatMap((s) => s.specimens).flatMap((sp) => sp.covers));

describe('component gallery', () => {
  it('shows every component in src/ui, or says in writing why it does not', () => {
    const missing = components.filter((c) => !covered.has(c) && !(c in NOT_IN_GALLERY));
    expect(missing).toEqual([]);
  });

  it('claims no component that is not there', () => {
    const stale = [...covered, ...Object.keys(NOT_IN_GALLERY)].filter(
      (c) => !components.includes(c),
    );
    expect(stale).toEqual([]);
  });

  it('gives every specimen a unique id', () => {
    const ids = SECTIONS.flatMap((s) => s.specimens).map((sp) => sp.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Mounts all fifty-seven specimens twice, on real seed-pack content — seconds
  // of work by construction, and it grows with the library. The default 5s is a
  // boundary a CI runner crosses (it took 5,240ms on one), so the budget is set
  // where it says "this got slow" rather than where it says "the box was busy".
  it('renders every specimen in both themes', { timeout: 30_000 }, () => {
    const { container } = render(<Gallery />);
    // Scan specimen landmarks once rather than calling getAllByLabelText in a
    // loop, which re-walks `querySelectorAll('*')` across the whole gallery
    // DOM on every specimen (O(specimens × nodes) in jsdom).
    const labels = new Set(
      Array.from(container.querySelectorAll('section.specimen[aria-label]'), (el) =>
        el.getAttribute('aria-label'),
      ),
    );
    for (const spec of SECTIONS.flatMap((s) => s.specimens)) {
      expect(labels.has(spec.title), `missing specimen: ${spec.title}`).toBe(true);
    }
    // One pane per theme, plus the token sheet's pair.
    expect(container.querySelectorAll('.pane[data-theme="light"]').length).toBe(
      container.querySelectorAll('.pane[data-theme="dark"]').length,
    );
  });
});
