import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Battle } from '../packs/schema/index.js';
import { Breadcrumb } from './Breadcrumb.js';
import { ChapterIndex } from './ChapterIndex.js';

/** Only the fields the index reads. Routes of its own make it a zoom-in. */
const battle = (
  id: string,
  title: string,
  start: string,
  end: string,
  extra: { routes?: unknown[]; window?: string } = {},
) =>
  ({
    id,
    title,
    timeRange: { start, end },
    sources: [{ source: 'source:herwig-2009' }],
    ...extra,
  }) as unknown as Battle;

// The pack lists the Marne first and the July Crisis last (sand-neh.12). The
// two backstory chapters carry the clamped window ADR 0015 marks `placed`;
// the epilogue carries a real one the campaign does not hold.
const battles = [
  battle(
    '1914:marne',
    'First Battle of the Marne',
    '1914-09-05T00:00:00Z',
    '1914-09-12T00:00:00Z',
    {
      routes: [{}],
    },
  ),
  battle('1914:liege', 'Liège', '1914-08-04T00:00:00Z', '1914-08-17T00:00:00Z', { routes: [{}] }),
  battle('1914:ardennes', 'The Ardennes', '1914-08-21T00:00:00Z', '1914-08-24T00:00:00Z'),
  battle('1914:origins', 'Origins of the plan', '1914-08-02T00:00:00Z', '1914-08-04T00:00:00Z', {
    window: 'placed',
  }),
  battle('1914:july-crisis', 'The July Crisis', '1914-08-02T00:00:00Z', '1914-08-04T00:00:00Z', {
    window: 'placed',
  }),
  battle(
    '1914:meanwhile-epilogue',
    'Meanwhile, 1915–1919',
    '1915-01-01T00:00:00Z',
    '1919-12-31T00:00:00Z',
    { window: 'outside' },
  ),
];

/** Render and open the index; returns the control that opened it. */
const open = (onEnter: (id: string) => void = () => {}) => {
  render(<ChapterIndex battles={battles} onEnter={onEnter} />);
  const toggle = screen.getByRole('button', { expanded: false });
  fireEvent.click(toggle);
  return toggle;
};

describe('<ChapterIndex>', () => {
  it('says what the pack holds without being opened', () => {
    render(<ChapterIndex battles={battles} onEnter={() => {}} />);
    expect(screen.getByRole('button', { name: '6 chapters and zoom-ins' })).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('names the one kind when a pack has only one', () => {
    render(<ChapterIndex battles={battles.slice(2)} onEnter={() => {}} />);
    expect(screen.getByRole('button', { name: '4 chapters' })).toBeInTheDocument();
  });

  it('reads in the order the campaign ran, not pack-file order', () => {
    open();
    const titles = screen.getByRole('list').querySelectorAll('.chapter-index__title');
    expect([...titles].map((t) => t.textContent)).toEqual([
      // the two backstory chapters share a window; the stable sort keeps the
      // pack's order, so the plan's origins come before the crisis
      'Origins of the plan',
      'The July Crisis',
      'Liège',
      'The Ardennes',
      'First Battle of the Marne',
      'Meanwhile, 1915–1919',
    ]);
  });

  it('labels every entry from what the battle carries, not from one fixed word', () => {
    open();
    expect(
      screen.getByRole('button', { name: /^Open the chapter The Ardennes,/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Zoom in to Liège,/ })).toBeInTheDocument();
  });

  it('dates every level whose window is when it happened', () => {
    open();
    const meta = screen.getByRole('list').querySelectorAll('.chapter-index__when');
    expect([...meta].map((m) => m.textContent)).toEqual([
      // the two `placed` chapters, then the four levels with real windows
      'dates inside',
      'dates inside',
      '4–17 Aug 1914',
      '21–24 Aug 1914',
      '5–12 Sep 1914',
      '1915–1919',
    ]);
  });

  it('says why a placed chapter has no date rather than leaving a gap', () => {
    // `1914:july-crisis` ran 28 June to 4 August; the 2–4 August window in the
    // file is where it sits on the campaign strip (ADR 0015). Printing that
    // would be a lie and printing nothing reads as a bug, so the entry says
    // where its dates are — on its own beats.
    open();
    expect(
      screen.getByRole('button', { name: 'Open the chapter The July Crisis, dates inside' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('2–4 Aug 1914')).toBeNull();
  });

  it('dates an outside level by its own window rather than the campaign', () => {
    open();
    expect(
      screen.getByRole('button', { name: 'Open the chapter Meanwhile, 1915–1919, 1915–1919' }),
    ).toBeInTheDocument();
  });

  it('enters the battle an entry names, and closes behind itself', () => {
    const onEnter = vi.fn();
    open(onEnter);
    fireEvent.click(screen.getByRole('button', { name: /^Zoom in to Liège,/ }));
    expect(onEnter).toHaveBeenCalledWith('1914:liege');
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('closes on Escape and gives the keyboard back to the control', () => {
    const toggle = open();
    fireEvent.keyDown(screen.getByRole('list'), { key: 'Escape' });
    expect(screen.queryByRole('list')).toBeNull();
    expect(toggle).toHaveFocus();
  });

  it('lists main campaign beats alongside battles and jumps to a beat on click', () => {
    const onSelectBeat = vi.fn();
    render(
      <ChapterIndex
        battles={battles}
        beats={[
          { id: 'beat-1', title: 'Mobilization', dateLabel: '2–4 August 1914' },
          { id: 'beat-2', title: 'The frontier battles', dateLabel: '20–24 August 1914' },
        ]}
        activeBeatId="beat-1"
        onSelectBeat={onSelectBeat}
        onEnter={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '6 chapters and zoom-ins' }));
    const mob = screen.getByRole('button', { name: 'Go to Mobilization, 2–4 August 1914' });
    expect(mob).toHaveAttribute('aria-current', 'step');
    fireEvent.click(
      screen.getByRole('button', { name: 'Go to The frontier battles, 20–24 August 1914' }),
    );
    expect(onSelectBeat).toHaveBeenCalledWith('beat-2');
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('gives the keyboard back to the control after a beat is chosen', () => {
    const onSelectBeat = vi.fn();
    render(
      <ChapterIndex
        battles={battles}
        beats={[{ id: 'beat-1', title: 'Mobilization', dateLabel: '2–4 August 1914' }]}
        onSelectBeat={onSelectBeat}
        onEnter={() => {}}
      />,
    );
    const toggle = screen.getByRole('button', { name: '6 chapters and zoom-ins' });
    fireEvent.click(toggle);
    const entry = screen.getByRole('button', { name: /^Go to Mobilization/ });
    entry.focus();
    fireEvent.click(entry);
    expect(onSelectBeat).toHaveBeenCalledWith('beat-1');
    expect(toggle).toHaveFocus();
  });

  it('moves the keyboard to the level it entered, whose arrival removes the control', () => {
    function Harness() {
      const [focus, setFocus] = useState<Battle>();
      return (
        <Breadcrumb
          campaignTitle="Campaign"
          battles={battles}
          focus={focus}
          onEnter={(id) => setFocus(battles.find((b) => b.id === id))}
          onExit={() => setFocus(undefined)}
        />
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const entry = screen.getByRole('button', { name: /^Zoom in to Liège,/ });
    entry.focus();
    fireEvent.click(entry);
    expect(screen.getByText('Liège')).toHaveFocus();
  });

  it('says "Hypothetical" once per counterfactual beat, whatever its own words say', () => {
    render(
      <ChapterIndex
        battles={[]}
        beats={[
          {
            id: 'a',
            title: 'The wide wheel',
            dateLabel: 'Hypothetical — late August 1914',
            hypothetical: true,
          },
          {
            id: 'b',
            title: 'Hypothetical: a third strike on the base',
            dateLabel: 'Hypothetical — from the afternoon of 7 December 1941',
            hypothetical: true,
          },
        ]}
        onSelectBeat={() => {}}
        onEnter={() => {}}
        defaultOpen
      />,
    );
    const wheel = screen.getByRole('button', {
      name: 'Go to Hypothetical · The wide wheel, late August 1914',
    });
    const strike = screen.getByRole('button', {
      name: 'Go to Hypothetical: a third strike on the base, from the afternoon of 7 December 1941',
    });
    for (const entry of [wheel, strike])
      expect(entry.textContent.match(/hypothetical/gi)).toHaveLength(1);
  });

  it('dismisses on an outside pointer click', () => {
    open();
    expect(screen.getByRole('list')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('closes when focus leaves the popover without dragging focus back', () => {
    render(
      <div>
        <ChapterIndex battles={battles} onEnter={() => {}} />
        <button type="button">After index</button>
      </div>,
    );
    const toggle = screen.getByRole('button', { name: '6 chapters and zoom-ins' });
    act(() => toggle.focus());
    fireEvent.click(toggle);
    expect(screen.getByRole('list')).toBeInTheDocument();

    const after = screen.getByRole('button', { name: 'After index' });
    act(() => after.focus());
    expect(screen.queryByRole('list')).toBeNull();
    expect(after).toHaveFocus();
  });
});
