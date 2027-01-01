import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { Side, Source, TechCard } from '../packs/schema/index.js';
import {
  linksToChips,
  sideKitComparisons,
  TechCardView,
  type TechComparisonCard,
} from './TechCardView.js';

const sources: Source[] = [
  {
    id: 'source:strachan-2001',
    kind: 'book',
    tier: 'study',
    author: 'Strachan, Hew',
    title: 'To Arms',
    year: 2001,
    publisher: 'OUP, Oxford',
  },
];
const card: TechCard = {
  id: '1914:tech-x',
  title: 'Heavy siege artillery',
  field: 'artillery',
  introduced: { at: '1914-08-12', label: 'First fired at Liège, 12 August 1914' },
  summary: 'Forts built against 21 cm met **42 cm** howitzers.[^strachan-2001]',
  body: 'They fell in days.',
  links: { events: ['1914:event-liege'], places: ['place:liege'], people: ['person:nobody'] },
  sources: [{ source: 'source:strachan-2001', pages: '209–212', note: 'the siege train' }],
};

const labeller = {
  label: (id: string) =>
    ({ '1914:event-liege': 'Siege of Liège', 'place:liege': 'Liège' })[id] as string | undefined,
  open: (id: string, kind: string) => (kind === 'events' ? () => void id : undefined),
};

describe('<TechCardView>', () => {
  it('renders eyebrow, title, when, markdown, chips and sources with a back link', () => {
    const onBack = vi.fn();
    render(<TechCardView card={card} sources={sources} labeller={labeller} onBack={onBack} />);
    expect(screen.getByText('Technology · Artillery')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Heavy siege artillery' }),
    ).toBeInTheDocument();
    expect(screen.getByText('First fired at Liège, 12 August 1914')).toBeInTheDocument();
    expect(screen.getByText('42 cm')).toBeInTheDocument();
    expect(screen.getByText('They fell in days.')).toBeInTheDocument();
    const related = screen.getByRole('list', { name: 'Related' });
    expect(related).toHaveTextContent('Siege of Liège');
    expect(related).toHaveTextContent('Liège');
    expect(related).not.toHaveTextContent('nobody'); // unknown ids are skipped
    expect(screen.getByRole('button', { name: 'Liège' })).toBeDisabled(); // place chips are inert
    expect(screen.getByRole('region', { name: 'Sources' })).toHaveTextContent(
      /Strachan, Hew.*pp\. 209–212.*the siege train/,
    );
    fireEvent.click(screen.getByRole('button', { name: /Back to the narrative/ }));
    expect(onBack).toHaveBeenCalled();
  });

  it('turns links into chips with singular kinds', () => {
    const chips = linksToChips(card.links, labeller);
    expect(chips.map((c) => [c.kind, c.label])).toEqual([
      ['event', 'Siege of Liège'],
      ['place', 'Liège'],
    ]);
    expect(chips[0]!.onClick).toBeTypeOf('function');
    expect(chips[1]!.onClick).toBeUndefined();
  });

  it('renders hero media, at-a-glance specs and a plate set when provided', () => {
    const entry = (id: string, caption: string) => ({
      id,
      dir: 'kit/sample',
      original: { src: 'sample.jpg', width: 800, height: 600, type: 'image/jpeg' },
      variants: [{ src: 'sample-400.webp', width: 400, height: 300, type: 'image/webp' }],
      width: 800,
      height: 600,
      caption,
      credit: 'Museum credit; public domain.',
      licence: 'public domain',
      colorized: false,
      present: true,
    });
    const mediaMap = new Map([
      ['media:kit/hero/hero', entry('media:kit/hero/hero', 'Hero infantry photo')],
      ['media:kit/a/a', entry('media:kit/a/a', 'Pickelhaube under cover')],
      ['media:kit/b/b', entry('media:kit/b/b', 'Gewehr 98 rifle')],
    ]);
    const kitCard: TechCard = {
      ...card,
      media: ['media:kit/hero/hero'],
      specs: [
        { label: 'Uniform', value: '*Feldgrau* (field-grey)' },
        { label: 'Rifle', value: 'Mauser Gewehr 98' },
      ],
      plates: {
        axis: 'German headgear and weapons, 1914',
        items: [
          { media: 'media:kit/a/a', label: 'Pickelhaube' },
          { media: 'media:kit/b/b', label: 'Gewehr 98' },
        ],
      },
    };
    render(
      <TechCardView
        card={kitCard}
        sources={sources}
        labeller={labeller}
        resolveMedia={(id) => mediaMap.get(id)}
      />,
    );
    expect(screen.getByAltText('Hero infantry photo')).toBeInTheDocument();
    const specs = screen.getByRole('region', { name: 'At a glance' });
    expect(specs).toHaveTextContent('Uniform');
    expect(specs).toHaveTextContent('Feldgrau');
    expect(specs).toHaveTextContent('Mauser Gewehr 98');
    expect(
      screen.getByRole('figure', { name: 'German headgear and weapons, 1914' }),
    ).toHaveTextContent('Pickelhaube');
  });

  it('strips inline [^slug] markers from summary, body and specs while keeping Sources', () => {
    const citedCard: TechCard = {
      ...card,
      summary: 'German infantry wore *feldgrau*.[^strachan-2001] [^herwig-2009]',
      body: 'Field howitzers backed the line.[^strachan-2001]\n\nMarching loads neared 30 kg.[^herwig-2009]',
      specs: [
        {
          label: 'Uniform',
          value: '*Feldgrau* wool adopted 1907.[^strachan-2001]',
        },
        {
          label: 'Field gun',
          value: '7.7 cm FK 96 *neuer Art*, backed by howitzers.[^strachan-2001] [^herwig-2009]',
        },
      ],
    };
    const { container } = render(
      <TechCardView card={citedCard} sources={sources} labeller={labeller} />,
    );
    expect(container.textContent).not.toContain('[^');
    expect(container.querySelector('.footnotes')).toBeNull();
    expect(screen.getByText(/German infantry wore/)).toBeInTheDocument();
    expect(screen.getByText('Field howitzers backed the line.')).toBeInTheDocument();
    expect(screen.getByText('Marching loads neared 30 kg.')).toBeInTheDocument();
    const specs = screen.getByRole('region', { name: 'At a glance' });
    expect(specs).toHaveTextContent('Feldgrau wool adopted 1907.');
    expect(specs).toHaveTextContent('7.7 cm FK 96 neuer Art, backed by howitzers.');
    expect(specs.textContent).not.toContain('[^');
    expect(screen.getByRole('region', { name: 'Sources' })).toHaveTextContent(/Strachan, Hew/);
  });

  it('resets scroll position and hero image error state when switching between army kit cards', () => {
    const entry = (id: string, caption: string) => ({
      id,
      dir: 'kit/sample',
      original: { src: `${id}.jpg`, width: 800, height: 600, type: 'image/jpeg' },
      variants: [{ src: `${id}-400.webp`, width: 400, height: 300, type: 'image/webp' }],
      width: 800,
      height: 600,
      caption,
      credit: 'Museum credit; public domain.',
      licence: 'public domain',
      colorized: false,
      present: true,
    });
    const mediaMap = new Map([
      ['media:kit/de/hero', entry('media:kit/de/hero', 'German infantry in feldgrau')],
      ['media:kit/fr/hero', entry('media:kit/fr/hero', 'French infantry in pantalon rouge')],
    ]);
    const germanCard: TechCard = {
      ...card,
      id: '1914:tech-kit-germany-1914',
      title: 'German Army kit (1914)',
      media: ['media:kit/de/hero'],
    };
    const frenchCard: TechCard = {
      ...card,
      id: '1914:tech-kit-france-1914',
      title: 'French Army kit (1914)',
      media: ['media:kit/fr/hero'],
    };
    const resolveMedia = (id: string) => mediaMap.get(id);

    const { container, rerender } = render(
      <TechCardView
        card={germanCard}
        sources={sources}
        labeller={labeller}
        resolveMedia={resolveMedia}
      />,
    );

    const germanArticle = container.querySelector('article.card')!;
    germanArticle.scrollTop = 240;
    const germanImg = container.querySelector('.card__hero img')!;
    fireEvent.error(germanImg);
    expect(container.querySelector('.card__hero img')).toBeNull();
    expect(screen.getByText('Picture not in this build')).toBeInTheDocument();

    rerender(
      <TechCardView
        card={frenchCard}
        sources={sources}
        labeller={labeller}
        resolveMedia={resolveMedia}
      />,
    );

    const frenchArticle = container.querySelector('article.card')!;
    expect(frenchArticle).not.toBe(germanArticle);
    expect(frenchArticle.scrollTop).toBe(0);
    const frenchImg = container.querySelector('.card__hero img');
    expect(frenchImg).toBeInTheDocument();
    expect(frenchImg).toHaveAttribute('alt', 'French infantry in pantalon rouge');
    expect(screen.queryByText('Picture not in this build')).toBeNull();
  });

  it('uses media--contain (untoned) for a tall portrait hero and keeps media--band for a landscape hero', () => {
    const makeEntry = (id: string, width: number, height: number, caption: string) => ({
      id,
      dir: 'kit/sample',
      original: { src: `${id}.jpg`, width, height, type: 'image/jpeg' },
      variants: [
        {
          src: `${id}-320.webp`,
          width: 320,
          height: Math.round((320 * height) / width),
          type: 'image/webp',
        },
      ],
      width,
      height,
      caption,
      credit: 'Museum credit; public domain.',
      licence: 'public domain',
      colorized: false,
      present: true,
    });
    const mediaMap = new Map([
      [
        'media:kit/tall/hero',
        makeEntry('media:kit/tall/hero', 1200, 2463, 'French 1914 uniform full length'),
      ],
      [
        'media:kit/wide/hero',
        makeEntry('media:kit/wide/hero', 1609, 977, 'British infantry in khaki'),
      ],
    ]);
    const resolveMedia = (id: string) => mediaMap.get(id);

    const { container, rerender } = render(
      <TechCardView
        card={{ ...card, id: '1914:tech-kit-france-1914', media: ['media:kit/tall/hero'] }}
        sources={sources}
        labeller={labeller}
        resolveMedia={resolveMedia}
      />,
    );

    const tallFigure = container.querySelector('figure.card__hero');
    expect(tallFigure).toHaveClass('media--contain');
    expect(tallFigure).not.toHaveClass('media--band');
    expect(tallFigure).not.toHaveClass('media--toned');

    rerender(
      <TechCardView
        card={{ ...card, id: '1914:tech-kit-britain-1914', media: ['media:kit/wide/hero'] }}
        sources={sources}
        labeller={labeller}
        resolveMedia={resolveMedia}
      />,
    );

    const wideFigure = container.querySelector('figure.card__hero');
    expect(wideFigure).toHaveClass('media--band');
    expect(wideFigure).not.toHaveClass('media--contain');
    expect(wideFigure).toHaveClass('media--toned');
  });

  it('renders a side-by-side comparison across four armies, filters by spec, and opens peer cards', () => {
    const deCard: TechCard = {
      ...card,
      id: '1914:tech-kit-germany-1914',
      title: 'German Army kit (1914): Feldgrau, Pickelhaube',
      field: 'other',
      specs: [
        { label: 'Uniform', value: '*Feldgrau* wool, adopted 1907.[^strachan-2001]' },
        { label: 'Rifle', value: 'Mauser Gewehr 98 (7.9 mm).' },
        { label: 'Field gun', value: '7.7 cm FK 96 *neuer Art*.' },
      ],
    };
    const frCard: TechCard = {
      ...card,
      id: '1914:tech-kit-france-1914',
      title: 'French Army kit (1914): Capote, pantalon rouge',
      field: 'other',
      specs: [
        { label: 'Uniform', value: 'Dark blue *capote* and *pantalon rouge*.[^strachan-2001]' },
        { label: 'Rifle', value: 'Lebel mle 1886 (8 mm).' },
        { label: 'Field gun', value: 'Canon de 75 mm mle 1897.' },
      ],
    };
    const gbCard: TechCard = {
      ...card,
      id: '1914:tech-kit-britain-1914',
      title: 'British Expeditionary Force kit (1914): Khaki, SMLE',
      field: 'other',
      specs: [
        { label: 'Uniform', value: 'Khaki woollen service dress (1902).' },
        { label: 'Rifle', value: 'SMLE Mk III (.303 in).' },
        { label: 'Field gun', value: 'Ordnance QF 18-pounder.' },
      ],
    };
    const beCard: TechCard = {
      ...card,
      id: '1914:tech-kit-belgium-1914',
      title: 'Belgian Army kit (1914): Greatcoat, shako',
      field: 'other',
      specs: [
        { label: 'Uniform', value: 'Dark blue greatcoat; khaki in 1915.' },
        { label: 'Rifle', value: 'Mauser m/1889 (7.65 mm).' },
        // Deliberately omit Field gun to verify graceful fallback.
      ],
    };
    const comparisons: TechComparisonCard[] = [
      { card: deCard, label: 'Germany', colorToken: '--army-1' },
      { card: frCard, label: 'France', colorToken: '--french' },
      { card: gbCard, label: 'Britain', colorToken: '--olive' },
      { card: beCard, label: 'Belgium', colorToken: '--brass' },
    ];
    const opened: string[] = [];
    const peerLabeller = {
      label: (id: string) => comparisons.find((c) => c.card.id === id)?.card.title,
      open: (id: string, kind: string) => (kind === 'tech' ? () => opened.push(id) : undefined),
    };

    const { rerender } = render(
      <TechCardView
        card={deCard}
        sources={sources}
        labeller={peerLabeller}
        comparisons={comparisons}
      />,
    );

    const section = screen.getByRole('region', { name: 'Side-by-side comparison' });
    expect(section).not.toHaveTextContent('[^');

    // All four armies appear in the header strip; Germany is marked current, peers open their cards.
    const armies = within(section).getByRole('list', { name: 'Compared' });
    expect(within(armies).getByText('Germany')).toHaveAttribute('aria-current', 'true');
    const franceBtn = within(armies).getByRole('button', {
      name: /France — open French Army kit/,
    });
    fireEvent.click(franceBtn);
    expect(opened).toEqual(['1914:tech-kit-france-1914']);

    // All three specification rows are rendered side by side with all four armies' values.
    const uniformRow = within(section).getByRole('group', { name: 'Uniform' });
    expect(uniformRow).toHaveTextContent('Feldgrau wool, adopted 1907.');
    expect(uniformRow).toHaveTextContent('Dark blue capote and pantalon rouge.');
    expect(uniformRow).toHaveTextContent('Khaki woollen service dress (1902).');
    expect(uniformRow).toHaveTextContent('Dark blue greatcoat; khaki in 1915.');
    expect(uniformRow.querySelector('[data-current="true"]')).toHaveTextContent('Germany');

    const fieldGunRow = within(section).getByRole('group', { name: 'Field gun' });
    expect(fieldGunRow).toHaveTextContent('7.7 cm FK 96 neuer Art.');
    expect(fieldGunRow).toHaveTextContent('Canon de 75 mm mle 1897.');
    expect(fieldGunRow).toHaveTextContent('Ordnance QF 18-pounder.');
    expect(fieldGunRow).toHaveTextContent('—');

    // Filtering narrows to one specification across all four armies and toggles back cleanly.
    const filters = within(section).getByRole('group', {
      name: 'Filter comparison by specification',
    });
    const rifleFilter = within(filters).getByRole('button', { name: 'Rifle' });
    expect(within(filters).getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(rifleFilter);
    expect(rifleFilter).toHaveAttribute('aria-pressed', 'true');
    expect(within(section).queryByRole('group', { name: 'Uniform' })).toBeNull();
    const rifleRow = within(section).getByRole('group', { name: 'Rifle' });
    expect(rifleRow).toHaveTextContent('Mauser Gewehr 98 (7.9 mm).');
    expect(rifleRow).toHaveTextContent('Lebel mle 1886 (8 mm).');
    expect(rifleRow).toHaveTextContent('SMLE Mk III (.303 in).');
    expect(rifleRow).toHaveTextContent('Mauser m/1889 (7.65 mm).');

    // Switching to another army resets the active filter back to All and moves the current marker.
    rerender(
      <TechCardView
        card={frCard}
        sources={sources}
        labeller={peerLabeller}
        comparisons={comparisons}
      />,
    );
    const updated = screen.getByRole('region', { name: 'Side-by-side comparison' });
    expect(within(updated).getByRole('group', { name: 'Uniform' })).toBeInTheDocument();
    expect(within(updated).getByRole('group', { name: 'Rifle' })).toBeInTheDocument();
    expect(
      within(within(updated).getByRole('list', { name: 'Compared' })).getByText('France'),
    ).toHaveAttribute('aria-current', 'true');
  });

  it('omits the side-by-side comparison when fewer than two peer cards carry specs', () => {
    render(
      <TechCardView
        card={card}
        sources={sources}
        labeller={labeller}
        comparisons={[
          {
            card: { ...card, id: '1914:tech-kit-de', specs: [{ label: 'Uniform', value: 'Grey' }] },
            label: 'Germany',
          },
          { card: { ...card, id: '1914:tech-no-specs' }, label: 'France' },
        ]}
      />,
    );
    expect(screen.queryByRole('region', { name: 'Side-by-side comparison' })).toBeNull();
  });
});

describe('sideKitComparisons', () => {
  const sides: Side[] = [
    {
      id: 'de',
      name: 'German Empire',
      short: 'Germany',
      alliance: 'Central Powers',
      kit: '1914:tech-kit-de',
    },
    {
      id: 'fr',
      name: 'French Republic',
      short: 'France',
      alliance: 'Entente',
      kit: '1914:tech-kit-fr',
    },
    {
      id: 'ru',
      name: 'Russian Empire',
      short: 'Russia',
      alliance: 'Entente',
    },
  ];
  const deKit: TechCard = {
    ...card,
    id: '1914:tech-kit-de',
    field: 'other',
    specs: [{ label: 'Uniform', value: 'Feldgrau' }],
  };
  const frKit: TechCard = {
    ...card,
    id: '1914:tech-kit-fr',
    field: 'other',
    specs: [{ label: 'Uniform', value: 'Capote' }],
  };
  const overview: TechCard = {
    ...card,
    id: '1914:tech-uniforms',
    field: 'other',
    links: { tech: ['1914:tech-kit-de', '1914:tech-kit-fr'] },
  };
  const firepower: TechCard = {
    ...card,
    id: '1914:tech-firepower',
    field: 'machine-guns',
    links: { tech: ['1914:tech-kit-de', '1914:tech-kit-fr'] },
  };
  const byId = new Map<string, TechCard>([
    [deKit.id, deKit],
    [frKit.id, frKit],
    [overview.id, overview],
    [firepower.id, firepower],
  ]);

  it('returns side kit cards in pack order for kit cards and uniforms overview cards only', () => {
    const forKit = sideKitComparisons(sides, (id) => byId.get(id), deKit);
    expect(forKit.map((e) => [e.label, e.card.id])).toEqual([
      ['Germany', '1914:tech-kit-de'],
      ['France', '1914:tech-kit-fr'],
    ]);
    expect(forKit.every((e) => Boolean(e.colorToken))).toBe(true);

    const forOverview = sideKitComparisons(sides, (id) => byId.get(id), overview);
    expect(forOverview.map((e) => e.card.id)).toEqual(['1914:tech-kit-de', '1914:tech-kit-fr']);

    // Unrelated tech cards do not attach the army-kit comparison.
    expect(sideKitComparisons(sides, (id) => byId.get(id), firepower)).toEqual([]);
    expect(sideKitComparisons(sides, (id) => byId.get(id), card)).toEqual([]);
    expect(sideKitComparisons([sides[0]!], (id) => byId.get(id), deKit)).toEqual([]);
  });

  it('renders innovation chain links and the technology tree door when provided', () => {
    const openPeer = vi.fn();
    const onOpenLink = vi.fn();
    const onOpenTechTree = vi.fn();
    const peerLabeller = {
      label: (id: string) =>
        ({
          '1914:tech-field-guns-1914': 'The field gun of each army — four answers',
          '1914:tech-tank-armour': 'The tank — Flers-Courcelette',
        })[id],
      open: () => openPeer,
    };
    const fakeLink = {
      id: '1914:link-firepower-tank',
      from: card.id,
      to: '1914:tech-tank-armour',
      relation: 'motivated' as const,
      claim: 'Firepower motivated tanks.',
      confidence: 'high' as const,
      evidence: [{ source: 'source:herwig-2009' }],
    };

    render(
      <TechCardView
        card={card}
        sources={sources}
        labeller={peerLabeller}
        techChain={{
          incoming: [
            {
              id: '1914:link-guns-firepower',
              from: '1914:tech-field-guns-1914',
              to: card.id,
              relation: 'enabled',
            },
          ],
          outgoing: [
            {
              id: fakeLink.id,
              from: card.id,
              to: '1914:tech-tank-armour',
              relation: 'motivated',
              claim: fakeLink.claim,
              confidence: fakeLink.confidence,
              link: fakeLink,
            },
          ],
        }}
        onOpenLink={onOpenLink}
        onOpenTechTree={onOpenTechTree}
      />,
    );

    expect(screen.getByRole('heading', { level: 3, name: 'Innovation chain' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'The tank — Flers-Courcelette' }));
    expect(openPeer).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Evidence:.*to The tank/ }));
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-firepower-tank');

    fireEvent.click(screen.getByRole('button', { name: /View technology tree/ }));
    expect(onOpenTechTree).toHaveBeenCalledTimes(1);
  });

  it('renders "Where this leads" for non-tech forward threads without duplicating tech-tree links', () => {
    const onOpenLink = vi.fn();
    const techLink = {
      id: '1914:link-tech-wireless-to-naval',
      from: card.id,
      to: '1914:tech-naval',
      relation: 'shaped' as const,
      claim: 'Wireless shaped naval intelligence.',
      confidence: 'high' as const,
      evidence: [{ source: 'source:strachan-2001' }],
    };
    const broadcastLink = {
      id: '1914:link-wireless-to-broadcasting',
      from: card.id,
      to: '1915:science-commercial-radio-1920',
      toLabel: 'Commercial radio broadcasting (1920)',
      relation: 'accelerated' as const,
      claim: 'Wartime vacuum tubes enabled broadcasting.',
      confidence: 'high' as const,
      evidence: [{ source: 'source:strachan-2001' }],
    };
    const networkLink = {
      id: '1914:link-broadcasting-to-mass-networks',
      from: '1915:science-commercial-radio-1920',
      fromLabel: 'Commercial radio broadcasting (1920)',
      to: 'consequence:mass-broadcasting-networks',
      toLabel: 'Mass broadcasting networks',
      relation: 'enabled' as const,
      claim: 'Daily programming created mass networks.',
      confidence: 'high' as const,
      evidence: [{ source: 'source:strachan-2001' }],
    };
    render(
      <TechCardView
        card={card}
        sources={sources}
        labeller={{
          label: (id: string) => ({ '1914:tech-naval': 'Naval warfare' })[id],
        }}
        techChain={{
          incoming: [],
          outgoing: [
            {
              id: techLink.id,
              from: card.id,
              to: '1914:tech-naval',
              relation: 'shaped',
              link: techLink,
            },
          ],
        }}
        links={[techLink, broadcastLink, networkLink]}
        onOpenLink={onOpenLink}
      />,
    );
    const strip = screen.getByRole('region', { name: 'Where this leads' });
    expect(strip).toHaveTextContent('Commercial radio broadcasting (1920)');
    expect(strip).toHaveTextContent('Mass broadcasting networks');
    expect(strip).not.toHaveTextContent('Naval warfare');
    fireEvent.click(screen.getByRole('button', { name: /Mass broadcasting networks/ }));
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-broadcasting-to-mass-networks');
  });
});
