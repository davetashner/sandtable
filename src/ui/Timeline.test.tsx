import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ClockProvider } from '../engine/ClockContext.js';
import { DAY } from '../engine/clock.js';
import { Timeline, type TimelinePhase } from './Timeline.js';
import { OWNS_KEYS } from '../engine/shortcuts.js';

const START = Date.UTC(1914, 7, 4);
const END = START + 42 * DAY;

function mount(onSelectPhase?: (p: TimelinePhase) => void) {
  return render(
    <ClockProvider range={{ start: START, end: END }} syncUrl={false}>
      <Timeline
        title="Test"
        {...(onSelectPhase ? { onSelectPhase } : {})}
        phases={[
          {
            id: 'p1',
            title: 'Mobilization',
            dateLabel: '4–9 August',
            from: START,
            to: START + 5 * DAY,
          },
          {
            id: 'p2',
            title: 'The wide wheel',
            from: START + 20 * DAY,
            to: END,
            hypothetical: true,
          },
        ]}
        markers={[{ id: 'm1', title: 'Liège falls', at: START + 12 * DAY }]}
      />
    </ClockProvider>,
  );
}

describe('<Timeline>', () => {
  it('names the chapter once, in full, and leaves the bands unlabelled (sand-neh.28)', () => {
    mount();
    // The band is a chapter's span on the clock; its width comes from the
    // duration, so a name in it is ellipsed to nothing for short chapters.
    expect(document.querySelectorAll('.timeline__band-label')).toHaveLength(0);
    expect(document.querySelectorAll('.timeline__band').length).toBeGreaterThan(0);
    // The full title is printed once, where it fits, and it is real text.
    expect(screen.getByText('Mobilization', { selector: '.timeline__phase' })).toBeInTheDocument();
    // A band says which chapter it is to the mouse and to a screen reader.
    const band = screen.getByRole('button', { name: 'Go to Mobilization — 4–9 August' });
    expect(band).toHaveAttribute('title', 'Mobilization — 4–9 August');
  });

  it('shows now, the active phase and the scrubber', () => {
    mount();
    expect(screen.getByText('Day 0')).toBeInTheDocument();
    expect(screen.getByText(/4 August 1914/)).toBeInTheDocument();
    expect(screen.getByText('Mobilization', { selector: '.timeline__phase' })).toBeInTheDocument();
    const slider = screen.getByRole('slider', { name: 'Time — Test' });
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('Day 0'));
  });

  it('aligns an edge tick label inwards so it cannot hang off the strip', () => {
    // A two-day window ticks every twelve hours, so the last tick lands exactly
    // on the end; centred, half the date would sit outside the page.
    const start = Date.UTC(1914, 7, 2);
    render(
      <ClockProvider range={{ start, end: start + 2 * DAY }} syncUrl={false}>
        <Timeline title="Chapter" />
      </ClockProvider>,
    );
    const ticks = [...document.querySelectorAll('.timeline__tick--major')];
    expect(ticks[0]).toHaveAttribute('data-edge', 'start');
    expect(ticks[ticks.length - 1]).toHaveAttribute('data-edge', 'end');
    expect(ticks.slice(1, -1).every((t) => !t.hasAttribute('data-edge'))).toBe(true);
  });

  it('seeks with the scrubber and a marker, steps with the keyboard', () => {
    mount();
    const slider = screen.getByRole('slider', { name: 'Time — Test' });
    fireEvent.change(slider, { target: { value: String(START + 3 * DAY) } });
    expect(screen.getByText('Day 3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Jump to Liège falls' }));
    expect(screen.getByText('Day 12')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByText('Day 13')).toBeInTheDocument();
    fireEvent.keyDown(slider, { key: 'End' });
    expect(screen.getByText('Day 42')).toBeInTheDocument();
    expect(screen.getByText(/Hypothetical · The wide wheel/)).toBeInTheDocument();
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(screen.getByText('Day 0')).toBeInTheDocument();
  });

  // sand-pmz.4: the transport listens on `window`, which is right for a reader
  // whose focus is nowhere and wrong for one standing on the map, where the
  // same arrows are the only way to pan.
  it('keeps its global shortcuts off a surface that owns its keys', () => {
    mount();
    const map = document.createElement('div');
    map.setAttribute(OWNS_KEYS, '');
    const canvas = document.createElement('canvas');
    map.append(canvas);
    document.body.append(map);

    fireEvent.keyDown(canvas, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByText('Day 0')).toBeInTheDocument();
    // …and still answers to a key pressed with focus nowhere in particular.
    fireEvent.keyDown(document.body, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByText('Day 1')).toBeInTheDocument();
    map.remove();
  });

  // sand-pmz.12: the strip's own handler has to step around the markers row
  // for the same reason the global one steps around the map.
  describe('the markers row', () => {
    const MANY = Array.from({ length: 5 }, (_, i) => ({
      id: `m${i}`,
      title: `Event ${i}`,
      at: START + i * 5 * DAY,
    }));
    const mountMany = () =>
      render(
        <ClockProvider range={{ start: START, end: END }} syncUrl={false}>
          <Timeline title="Test" markers={MANY} />
        </ClockProvider>,
      );
    const markers = () =>
      [...document.querySelectorAll<HTMLButtonElement>('.timeline__marker')] as HTMLButtonElement[];

    it('is one tab stop for fifty events, not fifty', () => {
      mountMany();
      expect(markers().map((b) => b.getAttribute('tabindex'))).toEqual([
        '0',
        '-1',
        '-1',
        '-1',
        '-1',
      ]);
    });

    it('enters at the event the clock has passed, not at the outbreak', () => {
      mountMany();
      fireEvent.keyDown(screen.getByRole('slider', { name: 'Time — Test' }), { key: 'End' });
      expect(markers().map((b) => b.getAttribute('tabindex'))).toEqual([
        '-1',
        '-1',
        '-1',
        '-1',
        '0',
      ]);
    });

    it('takes the arrows off the transport while the keyboard is inside it', () => {
      mountMany();
      const row = markers();
      fireEvent.keyDown(row[0]!, { key: 'ArrowRight' });
      // The clock did not move; the focus did.
      expect(screen.getByText('Day 0')).toBeInTheDocument();
      expect(document.activeElement).toBe(row[1]);
    });

    it("leaves the scrubber's arrows to the clock", () => {
      mountMany();
      const slider = screen.getByRole('slider', { name: 'Time — Test' });
      fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
      expect(screen.getByText('Day 1')).toBeInTheDocument();
    });
  });

  it('goes to the start of a chapter from its band (sand-vys.4)', () => {
    const onSelectPhase = vi.fn();
    mount(onSelectPhase);
    const band = screen.getByRole('button', { name: 'Go to Hypothetical · The wide wheel' });
    fireEvent.click(band);
    expect(screen.getByText('Day 20')).toBeInTheDocument();
    expect(band).toHaveAttribute('aria-current', 'step');
    expect(onSelectPhase).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));
  });

  it('makes the bands one tab stop, at the current chapter, walked with the arrows', () => {
    mount();
    const bands = [...document.querySelectorAll<HTMLElement>('.timeline__band')];
    expect(bands.map((b) => b.tabIndex)).toEqual([0, -1]);
    fireEvent.keyDown(bands[0]!, { key: 'ArrowRight' });
    expect(bands[1]).toHaveFocus();
    expect(screen.getByText('Day 0')).toBeInTheDocument(); // the clock did not move
  });

  it('keeps brief neighbours from being drawn on top of one another', () => {
    const at = (days: number) => START + days * DAY;
    const phase = (id: string, from: number, to: number) => ({
      id,
      title: id,
      from: at(from),
      to: at(to),
    });
    render(
      <ClockProvider range={{ start: START, end: at(100) }} syncUrl={false}>
        <Timeline
          phases={[phase('a', 0, 10), phase('b', 10, 11), phase('c', 11, 12), phase('d', 12, 100)]}
        />
      </ClockProvider>,
    );
    const bands = [...document.querySelectorAll<HTMLElement>('.timeline__band')];
    expect(bands.map((b) => b.hasAttribute('data-brief'))).toEqual([false, true, true, false]);
    // To scale, but never within 6px of the brief band before it.
    expect(bands.map((b) => b.style.getPropertyValue('--at'))).toEqual([
      '0cqw',
      'min(max(10cqw), 100cqw - 6px)',
      'min(max(11cqw, 10cqw + 6px), 100cqw - 6px)',
      '12cqw',
    ]);
  });

  it('toggles play with the button and space, changes speed with the select', () => {
    mount();
    const play = screen.getByRole('button', { name: 'Play' });
    fireEvent.click(play);
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    const speed = screen.getByRole('combobox', { name: 'Playback speed' }) as HTMLSelectElement;
    fireEvent.change(speed, { target: { value: String(DAY) } });
    expect(speed.value).toBe(String(DAY));
  });
});
