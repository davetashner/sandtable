import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MediaFigure } from './MediaFigure.js';
import { MediaLightbox } from './MediaLightbox.js';
import {
  largestSrc,
  subjectOf,
  type MediaIndex,
  type MediaIndexEntry,
} from '../packs/media-index.js';

const entry: MediaIndexEntry = {
  id: 'media:person/x/portrait',
  dir: 'person/x',
  original: { src: 'person/x/portrait.png', width: 1070, height: 1470, type: 'image/png' },
  variants: [
    { src: 'person/x/.derived/portrait.w320.webp', width: 320, height: 440, type: 'image/webp' },
    { src: 'person/x/.derived/portrait.w1024.webp', width: 1024, height: 1407, type: 'image/webp' },
    { src: 'person/x/.derived/portrait.w640.webp', width: 640, height: 879, type: 'image/webp' },
  ],
  width: 1070,
  height: 1470,
  caption: 'A very long caption that would make a poor button name indeed.',
  credit: 'Original photograph: nobody. Colorization: Sandtable.',
  licence: 'public domain',
  colorized: true,
  originalUrl: 'https://example.org/original',
  present: true,
};

describe('largestSrc', () => {
  it('takes the widest derivative regardless of order', () => {
    expect(largestSrc(entry)).toBe('/assets/media/person/x/.derived/portrait.w1024.webp');
  });

  it('falls back to the original when nothing was derived', () => {
    expect(largestSrc({ ...entry, variants: [] })).toBe('/assets/media/person/x/portrait.png');
  });
});

describe('<MediaFigure zoomable>', () => {
  it('is not a button unless asked', () => {
    render(<MediaFigure entry={entry} name="Sir John French" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names the control by what it does, not by the caption', () => {
    render(<MediaFigure entry={entry} name="Sir John French" zoomable />);
    // The caption is a sentence; as a button name it would be unusable.
    expect(
      screen.getByRole('button', { name: 'See Sir John French at full size' }),
    ).toBeInTheDocument();
  });

  it('opens the dialog on click, showing the picture at full size', () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.showModal = showModal as unknown as () => void;
    render(<MediaFigure entry={entry} name="Sir John French" zoomable />);
    fireEvent.click(screen.getByRole('button', { name: /full size/i }));
    expect(showModal).toHaveBeenCalled();
    const dialog = document.querySelector('dialog')!;
    expect(dialog.getAttribute('aria-label')).toBe('Sir John French — full size');
    const img = dialog.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('w1024');
  });

  it('keeps the credit, the colorized label and the original link in the modal', () => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    } as unknown as () => void;
    render(<MediaFigure entry={entry} name="Sir John French" zoomable />);
    fireEvent.click(screen.getByRole('button', { name: /full size/i }));
    const dialog = document.querySelector('dialog')!;
    // ADR 0007 travels with the picture wherever it is shown.
    expect(dialog.textContent).toContain('Colorized (AI-assisted)');
    expect(dialog.textContent).toContain('Original photograph: nobody.');
    expect(dialog.querySelector('a.media__original')?.getAttribute('href')).toBe(
      'https://example.org/original',
    );
  });
});

describe('subjectOf', () => {
  const label = (id: string) =>
    ({
      'person:french-john': 'Sir John French',
      'person:joffre-joseph': 'Joseph Joffre',
      'person:haig-douglas': 'Sir Douglas Haig',
    })[id];

  it('names the sitter of a portrait', () => {
    expect(subjectOf({ ...entry, person: 'person:french-john' }, label)).toBe('Sir John French');
  });

  it("names everyone in a group photograph, in the manifest's order", () => {
    const group = {
      ...entry,
      people: ['person:french-john', 'person:joffre-joseph', 'person:haig-douglas'],
    };
    expect(subjectOf(group, label)).toBe('Sir John French, Joseph Joffre and Sir Douglas Haig');
    expect(subjectOf({ ...entry, people: group.people.slice(0, 2) }, label)).toBe(
      'Sir John French and Joseph Joffre',
    );
  });

  it('names nobody for a photograph of a place, and skips ids it cannot resolve', () => {
    expect(subjectOf(entry, label)).toBeUndefined();
    expect(subjectOf({ ...entry, people: ['person:nobody'] }, label)).toBeUndefined();
    expect(subjectOf({ ...entry, people: ['person:nobody', 'person:joffre-joseph'] }, label)).toBe(
      'Joseph Joffre',
    );
  });
});

describe('<MediaLightbox>', () => {
  it('shows who is in the picture, not only the credit line', () => {
    render(<MediaFigure entry={entry} name="Sir John French" zoomable />);
    fireEvent.click(screen.getByRole('button', { name: /full size/i }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(dialog).toHaveAccessibleName('Sir John French — full size');
    // …and visibly, for the reader who is looking at the face (sand-y0u.18)
    expect(dialog.querySelector('.lightbox__subject')?.textContent).toBe('Sir John French');
  });

  it('shows the credit alone when nothing names the subject', () => {
    render(<MediaFigure entry={entry} zoomable />);
    fireEvent.click(screen.getByRole('button', { name: /full size/i }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(dialog.querySelector('.lightbox__subject')).toBeNull();
    expect(dialog.textContent).toContain('Original photograph: nobody.');
  });

  it('closes the full-size view from either the Back or Close button', () => {
    const close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    });
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    } as unknown as () => void;
    HTMLDialogElement.prototype.close = close as unknown as () => void;

    render(<MediaFigure entry={entry} name="Sir John French" zoomable />);
    fireEvent.click(screen.getByRole('button', { name: /full size/i }));
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(close).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /full size/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('renders an archival placeholder instead of a broken image when present is false', () => {
    render(
      <MediaLightbox
        entry={{ ...entry, present: false }}
        note="Camera viewpoint documented in archive records (228°)."
        open
        onClose={() => {}}
      />,
    );
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(dialog.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: entry.caption })).toBeInTheDocument();
    expect(dialog.textContent).toContain('Picture not in this build');
    expect(dialog.textContent).toContain('Camera viewpoint documented in archive records (228°).');
    expect(dialog.querySelector('a.media__original')?.getAttribute('href')).toBe(
      'https://example.org/original',
    );
  });

  it('tracks image failures by URL so toggling to a working alternative recovers and reopening retries', () => {
    const pairedEntry: MediaIndexEntry = {
      ...entry,
      unaltered: [
        {
          src: 'person/x/.derived/portrait-original.w1024.webp',
          width: 1024,
          height: 1407,
          type: 'image/webp',
        },
      ],
    };
    const onShow = vi.fn();
    const { rerender } = render(
      <MediaLightbox
        entry={pairedEntry}
        showing="colorized"
        onShow={onShow}
        open
        onClose={() => {}}
      />,
    );

    const dialog = screen.getByRole('dialog', { hidden: true });
    const colorizedImg = dialog.querySelector('img')!;
    expect(colorizedImg.getAttribute('src')).toBe(
      '/assets/media/person/x/.derived/portrait.w1024.webp',
    );

    // Colorized image fails: placeholder shows, but the "Show original" toggle stays available
    fireEvent.error(colorizedImg);
    expect(dialog.querySelector('img')).toBeNull();
    expect(dialog.textContent).toContain('Picture not in this build');
    const toggle = screen.getByRole('button', { name: 'Show original' });
    fireEvent.click(toggle);
    expect(onShow).toHaveBeenCalledWith('original');

    // Switching to original renders the working alternative URL
    rerender(
      <MediaLightbox
        entry={pairedEntry}
        showing="original"
        onShow={onShow}
        open
        onClose={() => {}}
      />,
    );
    const originalImg = dialog.querySelector('img')!;
    expect(originalImg.getAttribute('src')).toBe(
      '/assets/media/person/x/.derived/portrait-original.w1024.webp',
    );

    // If the original also fails, both URLs have failed so provenance falls back to the archive link
    fireEvent.error(originalImg);
    expect(dialog.querySelector('img')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show the colorization/i })).toBeNull();
    expect(dialog.querySelector('a.media__original')?.getAttribute('href')).toBe(
      'https://example.org/original',
    );

    // Closing does not immediately refetch while hidden
    rerender(
      <MediaLightbox
        entry={pairedEntry}
        showing="colorized"
        onShow={onShow}
        open={false}
        onClose={() => {}}
      />,
    );
    expect(dialog.querySelector('img')).toBeNull();

    // Reopening clears failed URLs and retries loading
    rerender(
      <MediaLightbox
        entry={pairedEntry}
        showing="colorized"
        onShow={onShow}
        open
        onClose={() => {}}
      />,
    );
    const retriedImg = dialog.querySelector('img')!;
    expect(retriedImg.getAttribute('src')).toBe(
      '/assets/media/person/x/.derived/portrait.w1024.webp',
    );
  });

  it('renders a live self-hosted photograph (never the missing-asset placeholder) for every committed geolocated entry', () => {
    const index = JSON.parse(readFileSync('content/shared/media/index.json', 'utf8')) as MediaIndex;
    const geolocated = index.entries.filter((e) => e.cameraLocation);
    expect(geolocated.length).toBeGreaterThan(0);

    for (const item of geolocated) {
      expect(item.present).toBe(true);
      expect(item.variants.length).toBeGreaterThan(0);
      const { unmount } = render(<MediaLightbox entry={item} open onClose={() => {}} />);
      const dialog = screen.getByRole('dialog', { hidden: true });
      const img = dialog.querySelector('img');
      expect(img).not.toBeNull();
      expect(img?.getAttribute('src')).toMatch(/^\/assets\/media\/.+\.webp$/);
      expect(dialog.textContent).not.toContain('Picture not in this build');
      unmount();
    }
  });
});
