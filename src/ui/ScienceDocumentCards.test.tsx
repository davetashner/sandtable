import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { audioIndex } from '../packs/audio-index.js';
import type {
  CausalLink,
  Document,
  ScienceCard,
  ScienceField,
  Source,
} from '../packs/schema/index.js';
import { DocumentCardView } from './DocumentCardView.js';
import { MeanwhileFilter } from './MeanwhileFilter.js';
import { ScienceCardView, whenLabel } from './ScienceCardView.js';

const sources: Source[] = [
  {
    id: 'source:pais-1982',
    kind: 'book',
    tier: 'study',
    author: 'Pais, Abraham',
    title: 'Subtle is the Lord',
    year: 1982,
  },
];
const labeller = {
  label: (id: string) =>
    ({ 'person:einstein': 'Albert Einstein', '1914:marne': 'First Battle of the Marne' })[id],
  open: (id: string, kind: string) => (kind === 'battles' ? () => void id : undefined),
};

describe('whenLabel', () => {
  it('renders full, month and year dates', () => {
    expect(whenLabel('1914-08-21')).toBe('21 August 1914');
    expect(whenLabel('1914-08')).toBe('August 1914');
    expect(whenLabel('1891')).toBe('1891');
    expect(whenLabel('1914-08-21T12:00:00Z')).toBe('21 August 1914');
  });
});

describe('<ScienceCardView>', () => {
  const card: ScienceCard = {
    id: '1914:science-x',
    title: 'The eclipse that did not test relativity',
    field: 'physics',
    at: '1914-08-21',
    people: ['person:einstein'],
    summary: 'Interned in the Crimea.[^pais-1982]',
    connections: [{ to: 'GPS', note: 'clocks corrected daily' }],
    sources: [{ source: 'source:pais-1982' }],
  };
  it('shows the field, date, connections, people chips and sources', () => {
    render(<ScienceCardView card={card} sources={sources} labeller={labeller} />);
    expect(screen.getByText('Meanwhile · Physics')).toBeInTheDocument();
    expect(screen.getByText('21 August 1914')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Connections' })).toHaveTextContent(
      'GPS — clocks corrected daily',
    );
    expect(screen.getByRole('list', { name: 'Related' })).toHaveTextContent('Albert Einstein');
    expect(screen.getByRole('region', { name: 'Sources' })).toHaveTextContent(/Pais, Abraham/);
  });

  it('names a connection that is an entity id, and leaves free text as written', () => {
    render(
      <ScienceCardView
        card={{ ...card, connections: [{ to: '1914:marne', note: 'the battle' }, { to: 'GPS' }] }}
        sources={sources}
        labeller={labeller}
      />,
    );
    const connections = screen.getByRole('region', { name: 'Connections' });
    expect(connections).toHaveTextContent('First Battle of the Marne — the battle');
    expect(connections).toHaveTextContent('GPS');
    expect(connections).not.toHaveTextContent('1914:marne');
  });

  it('renders a clickable "Where this leads" strip for multi-step CausalLink threads', () => {
    const onOpenLink = vi.fn();
    const causalLinks: CausalLink[] = [
      {
        id: '1914:link-rutherford-to-fission',
        from: card.id,
        to: 'consequence:nuclear-fission-1938',
        toLabel: 'Nuclear fission (1938)',
        relation: 'enabled',
        claim: 'Artificial transmutation opened nuclear physics.',
        confidence: 'high',
        evidence: [{ source: 'source:pais-1982' }],
      },
      {
        id: '1914:link-fission-to-bomb',
        from: 'consequence:nuclear-fission-1938',
        fromLabel: 'Nuclear fission (1938)',
        to: 'consequence:atomic-bomb-1945',
        toLabel: 'The atomic bomb (1945)',
        relation: 'enabled',
        claim: 'Chain reactions made nuclear weapons possible.',
        confidence: 'high',
        evidence: [{ source: 'source:pais-1982' }],
      },
    ];
    render(
      <ScienceCardView
        card={card}
        sources={sources}
        labeller={labeller}
        links={causalLinks}
        onOpenLink={onOpenLink}
      />,
    );
    const strip = screen.getByRole('region', { name: 'Where this leads' });
    expect(strip).toHaveTextContent('Nuclear fission (1938)');
    expect(strip).toHaveTextContent('The atomic bomb (1945)');
    expect(strip).not.toHaveTextContent('consequence:');
    fireEvent.click(screen.getByRole('button', { name: /Nuclear fission \(1938\)/ }));
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-rutherford-to-fission');
    fireEvent.click(screen.getByRole('button', { name: /The atomic bomb \(1945\)/ }));
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-fission-to-bomb');
  });
});

describe('<DocumentCardView>', () => {
  const doc: Document = {
    id: '1914:document-x',
    title: "Joffre's order of the day",
    date: '1914-09-06',
    author: 'person:joffre',
    kind: 'order',
    language: 'fr',
    excerpt: 'Au moment où s’engage une bataille…',
    translation: 'At the moment when a battle is joined…',
    archive: 'AFGG annexes',
    links: { battles: ['1914:marne'] },
    sources: [{ source: 'source:pais-1982' }],
  };
  it('quotes the original with lang, shows the translation, archive and a clickable battle chip', () => {
    const onBack = vi.fn();
    render(<DocumentCardView doc={doc} sources={sources} labeller={labeller} onBack={onBack} />);
    expect(screen.getByText('Document · Order')).toBeInTheDocument();
    expect(screen.getByText(/person:joffre · 6 September 1914/)).toBeInTheDocument(); // unknown person falls back to the id
    const quote = screen.getByText('Au moment où s’engage une bataille…').closest('blockquote');
    expect(quote).toHaveAttribute('lang', 'fr');
    expect(screen.getByText(/At the moment when a battle is joined/)).toBeInTheDocument();
    expect(screen.getByText('AFGG annexes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'First Battle of the Marne' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Back to the narrative/ }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('<DocumentCardView> with a recording', () => {
  // The first cue in the real index, lent to a document as its recording.
  const lent = audioIndex.entries.find((e) => e.sources.length > 0)!;
  const role = lent.role;
  afterEach(() => {
    lent.role = role;
    vi.restoreAllMocks();
  });
  const doc = (audio?: string): Document => ({
    id: '1914:document-speech',
    title: 'A speech',
    date: '1914-08-06',
    author: 'A. Speaker',
    kind: 'speech',
    excerpt: 'Dies ist eine Probe.',
    ...(audio ? { audio } : {}),
    sources: [{ source: 'source:pais-1982' }],
  });
  const card = (audio?: string) =>
    render(<DocumentCardView doc={doc(audio)} sources={sources} labeller={labeller} />);

  it('offers the player and starts nothing itself', () => {
    lent.role = 'archival';
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const { container } = card(lent.id);
    const audio = container.querySelector('audio')!;
    expect(play).not.toHaveBeenCalled();
    expect(audio).not.toHaveAttribute('src');
    expect(audio).not.toHaveAttribute('autoplay');
    fireEvent.click(screen.getByRole('button', { name: 'Listen to recording' }));
    expect(play).toHaveBeenCalledOnce();
  });

  it('has no player without a recording, or for one the index does not have', () => {
    for (const audio of [undefined, 'cue:nowhere'])
      expect(card(audio).container.querySelector('audio')).toBeNull();
  });
});

describe('<MeanwhileFilter>', () => {
  it('lists available fields and toggles them', () => {
    const onToggle = vi.fn();
    const active = new Set<ScienceField>(['physics']);
    render(
      <MeanwhileFilter
        available={['physics', 'ideas-culture']}
        active={active}
        onToggle={onToggle}
      />,
    );
    expect(screen.getByRole('button', { name: 'Physics' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Ideas & culture' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ideas & culture' }));
    expect(onToggle).toHaveBeenCalledWith('ideas-culture');
  });
  it('renders nothing when no fields are available', () => {
    const { container } = render(
      <MeanwhileFilter available={[]} active={new Set()} onToggle={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
