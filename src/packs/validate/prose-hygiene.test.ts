import { describe, expect, it } from 'vitest';
import { registryFileName, type SharedRegistryDir } from '../schema/files.js';
import { proseHygieneFindings } from './prose-hygiene.js';
import type { RawContent, RawFile } from './tree.js';
import { validateContent } from './validate.js';

function entity(dir: SharedRegistryDir, data: { id: string } & Record<string, unknown>): RawFile {
  return { path: `shared/${dir}/${registryFileName(data.id)}`, data };
}

/** Minimal valid content tree for end-to-end validator integration tests. */
function fixture(): RawContent {
  const pack = {
    id: '1914:test',
    idPrefix: '1914',
    title: 'Test campaign',
    summary: 'The campaign opened in August 1914.',
    timeRange: { start: '1914-08-01T00:00:00Z', end: '1914-09-30T00:00:00Z' },
    region: [0, 47, 9, 52],
    borderYear: 1914,
    camera: { center: [4.5, 49.5], zoom: 6 },
    sides: [
      { id: 'de', name: 'German Empire' },
      { id: 'fr', name: 'France' },
      { id: 'gb', name: 'British Empire' },
    ],
    branches: [
      {
        id: '1914:historical',
        title: 'What happened',
        kind: 'historical',
        summary: 'The historical course of the campaign.',
      },
    ],
    defaultBranch: '1914:historical',
    status: 'draft',
  };
  const beat =
    '---\nid: 1914:beat-01\ntitle: Opening moves\ndateLabel: 4–12 August 1914\nfrom: 1914-08-04T00:00:00Z\nto: 1914-08-12T00:00:00Z\nsources:\n  - source: source:herwig-2009\n---\n[Sir John French](person:french-john) commanded the British force.[^herwig-2009]\n';
  return {
    packs: [
      {
        dir: '1914-test',
        pack: { path: 'eras/1914-test/pack.json', data: pack },
        collections: {},
        beats: [{ path: 'eras/1914-test/beats/01-opening.md', data: beat }],
      },
    ],
    shared: {
      registries: {
        people: [
          entity('people', {
            id: 'person:french-john',
            name: 'Sir John French',
            summary: 'Commander of the British Expeditionary Force in 1914.',
          }),
          entity('people', {
            id: 'person:king-ernest',
            name: 'Ernest J. King',
            summary: 'Commander-in-Chief, United States Fleet.',
          }),
          entity('people', {
            id: 'person:hull-cordell',
            name: 'Cordell Hull',
            summary: 'United States Secretary of State.',
          }),
          entity('people', {
            id: 'person:short-walter',
            name: 'Walter C. Short',
            summary: 'Commanding General, Hawaiian Department.',
          }),
        ],
        places: [
          entity('places', {
            id: 'place:meaux',
            name: 'Meaux',
            kind: 'town',
            lngLat: [2.88, 48.96],
          }),
        ],
        sources: [
          entity('sources', {
            id: 'source:herwig-2009',
            kind: 'book',
            tier: 'study',
            title: 'The Marne, 1914',
          }),
        ],
      },
      media: [],
      audio: [],
    },
    threads: [],
  };
}

describe('proseHygieneFindings', () => {
  describe('meta-leakage true positives', () => {
    it.each([
      ['this pack', 'this pack covers six weeks of 1914', 'meta-this-pack'],
      ["this pack's", "Nothing in this pack's bibliography settles it.", 'meta-this-pack'],
      ['curly apostrophe pack’s', 'The pack’s window stops in September.', 'meta-this-pack'],
      ['era pack', 'In the 1914 pack the timetable opens on 2 August.', 'meta-this-pack'],
      ['scenario pack', 'A scenario pack requires cited sources.', 'meta-this-pack'],
      ['this project', 'This project follows a strict hierarchy of evidence.', 'meta-this-project'],
      ['our project', 'Our project relies on official histories.', 'meta-this-project'],
      ['bead id (root)', 'Fixed under sand-vys during the overhaul.', 'meta-bead-id'],
      ['bead id (child)', 'Tracked as sand-vys.14 in the issue log.', 'meta-bead-id'],
      ['bead id (nested)', 'See sand-23b.57.1 for the sourcing rule.', 'meta-bead-id'],
      ['bead id (alphanumeric)', 'Added in sand-4ft.9 alongside audio splices.', 'meta-bead-id'],
      [
        'bead id (compound word with child)',
        'Tracked in sand-bar.1 for follow-up.',
        'meta-bead-id',
      ],
      ['ADR with number', 'Follows ADR 0019 naming rules.', 'meta-adr'],
      ['bare ADR', 'As decided in the ADR for branches.', 'meta-adr'],
      ['lowercase adr with number', 'See adr 0021 for receipts.', 'meta-adr'],
      ['borrow-only (hyphen)', 'The Internet Archive copy is borrow-only.', 'meta-borrow-only'],
      ['borrow only (space)', 'Only a borrow only scan exists online.', 'meta-borrow-only'],
      ['returns 403', 'Gallica returns 403 when queried automatically.', 'meta-http-403'],
      ['HTTP 403', 'The archive answered with HTTP 403.', 'meta-http-403'],
      ['403 Forbidden', 'Fetching the annex produced 403 Forbidden.', 'meta-http-403'],
      ['answers with 403', 'The server answers with 403 on every request.', 'meta-http-403'],
      ['pack README', 'See the pack README for sourcing notes.', 'meta-readme'],
      ['README.md', 'Documented in README.md beside the data.', 'meta-readme'],
      ['pace check', 'The route triggered the pace check at 24 knots.', 'meta-pace-check'],
      ['this repository', 'Stored in this repository alongside the map.', 'meta-repo-apparatus'],
      ['this environment', 'Gallica is blocked from this environment.', 'meta-repo-apparatus'],
      ['docs path', 'Per docs/sources.md rule 6.', 'meta-repo-apparatus'],
      ['shared registry', 'Listed in the shared registry.', 'meta-internal-registry'],
    ])('catches %s', (_label, text, expectedRule) => {
      const findings = proseHygieneFindings(text);
      expect(findings.map((f) => f.rule)).toContain(expectedRule);
      expect(findings.every((f) => f.kind === 'meta-leakage')).toBe(true);
    });
  });

  describe('meta-leakage false-positive exemptions', () => {
    it.each([
      [
        'soldier marching pack',
        'Each infantryman carried his rifle, ammunition pouches, pack with rolled greatcoat, and rations.',
      ],
      ['definite article soldier pack', 'The pack weighed twenty-five kilograms on the march.'],
      ['wolf pack', 'Submarines hunted in a wolf pack across the approaches.'],
      ['historical project', 'Coercion was inherent in the Bolshevik project from the outset.'],
      ['Manhattan / storage project', 'Its figure belonged to an underground storage project.'],
      ['Avalon Project', 'Reproduced by the Avalon Project at Yale Law School.'],
      ['verb project', 'Hoping to project national unity, Kerensky called a conference.'],
      [
        'sand-bar / sand-bag / sand-pit',
        'Soldiers fortified the sand-bar with sand-bag walls and a sand-pit.',
      ],
      [
        'sand-box / sand-cay / sand-bed',
        'The shoal crossed a narrow sand-cay above a shifting sand-bed.',
      ],
      ['ADR substrings', 'The Adriatic squadron shelled the coastal address near the cathedral.'],
      ['2,403 casualties (Pearl Harbor)', 'The attack killed 2,403 Americans and wounded 1,178.'],
      ['403 ordinary count', 'The corps deployed 403 guns along Route 403 across 403 km.'],
      ['borrowed', 'Schlieffen borrowed the double envelopment from Cannae.'],
      [
        'pace in normal prose',
        'The load set the pace of the march; officers checked the pace daily.',
      ],
      ['docks / natural environment', 'The dry docks survived in the harsh winter environment.'],
      ['civil / ship registry', 'The vessel appeared on the civil registry of Antwerp.'],
    ])('exempts %s', (_label, text) => {
      expect(proseHygieneFindings(text)).toEqual([]);
    });
  });

  describe('raw unlinked entity IDs', () => {
    it.each([
      [
        'backticked era id',
        'As `1914:event-ruffey-relieved` records, he was relieved.',
        '1914:event-ruffey-relieved',
      ],
      [
        'parenthesized era id',
        "Bohr's atom (1914:science-bohr-atom-1913) explained spectra.",
        '1914:science-bohr-atom-1913',
      ],
      [
        'hyphenated era prefix',
        'The attack struck 1941-pearl-harbor:oahu at dawn.',
        '1941-pearl-harbor:oahu',
      ],
      ['source id', 'Quoted from source:edmonds-1922 without alteration.', 'source:edmonds-1922'],
      [
        'person id',
        'Command passed to person:kluck-alexander-von on the wing.',
        'person:kluck-alexander-von',
      ],
      ['place id', 'Columns crossed the Marne near place:meaux.', 'place:meaux'],
      [
        'media id with slashes',
        'Shown in media:person/joffre-joseph/portrait-colorized.',
        'media:person/joffre-joseph/portrait-colorized',
      ],
      [
        'entity id used as link label',
        'The battle at [1914:ypres](1914:ypres) closed the flank.',
        '1914:ypres',
      ],
    ])('catches %s', (_label, text, expectedMatch) => {
      const findings = proseHygieneFindings(text);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        kind: 'raw-entity-id',
        rule: 'raw-entity-id',
        match: expectedMatch,
      });
    });

    it('exempts valid Markdown links, footnotes, clock times, ratios, URLs, and capitalized colons', () => {
      const clean = [
        '[Ruffey](1914:event-ruffey-relieved) and [Joffre](person:joffre-joseph) met at [Meaux](place:meaux).[^herwig-2009]',
        'Orders left at 20:30 for the 07:55 attack at a 3:1 ratio.',
        '1914: a year of crisis; 1914:The Outbreak; Source: Herwig.',
        'Archive scan at https://example.org/details/1914:item-1 for reference.',
      ].join(' ');
      expect(proseHygieneFindings(clean)).toEqual([]);
    });

    it('supports allowBareEntityId for fields that legitimately store either prose or an entity id', () => {
      expect(
        proseHygieneFindings('1914:tech-poison-gas-chemistry', { allowBareEntityId: true }),
      ).toEqual([]);
      expect(
        proseHygieneFindings('See 1914:tech-poison-gas-chemistry for details.', {
          allowBareEntityId: true,
        }),
      ).toHaveLength(1);
    });
  });

  describe('homonym person mislinks', () => {
    it.each([
      [
        '[French](person:french-john) and British',
        '[French](person:french-john) and British reconnaissance saw the wheel.',
        'homonym-french',
      ],
      [
        'whole [French](person:french-john) line',
        'From the Ourcq to Verdun the whole [French](person:french-john) line turned.',
        'homonym-french',
      ],
      [
        'the [French](person:french-john) left',
        'The [French](person:french-john) left broke at Charleroi.',
        'homonym-french',
      ],
      [
        'bare [French](person:french-john)',
        'At Maubeuge [French](person:french-john) refused to enter the fortress.',
        'homonym-french',
      ],
      [
        '[the French](person:french-john)',
        'On the Sambre [the French](person:french-john) fell back.',
        'homonym-french',
      ],
      [
        '[French army](person:french-john)',
        'The [French army](person:french-john) counterattacked.',
        'homonym-french',
      ],
      [
        'lowercase [french](person:french-john)',
        'A [french](person:french-john) corps arrived.',
        'homonym-french',
      ],
      [
        '[King](person:king-ernest) Albert',
        '[King](person:king-ernest) Albert led the Belgian field army.',
        'homonym-king',
      ],
      [
        'the [King](person:king-ernest) of Belgium',
        'The [King](person:king-ernest) of Belgium rejected the ultimatum.',
        'homonym-king',
      ],
      [
        'the [Hull](person:hull-cordell) of the battleship',
        'Torpedoes tore open the [Hull](person:hull-cordell) of the battleship.',
        'homonym-hull',
      ],
      [
        '[Hull](person:hull-cordell) plating',
        'Steel [Hull](person:hull-cordell) plating buckled below the waterline.',
        'homonym-hull',
      ],
      [
        '[Short](person:short-walter) of ammunition',
        'The garrison ran [Short](person:short-walter) of ammunition.',
        'homonym-short',
      ],
      [
        'a [Short](person:short-walter) range',
        'Guns fired at a [Short](person:short-walter) range.',
        'homonym-short',
      ],
      [
        'lowercase [short](person:short-walter)',
        'A [short](person:short-walter) campaign was expected.',
        'homonym-lowercase-person',
      ],
      [
        'lowercase [hull](person:hull-cordell)',
        'Flooding listed the [hull](person:hull-cordell) to port.',
        'homonym-lowercase-person',
      ],
      [
        'lowercase [branch](person:branch-frederick)',
        'Each [branch](person:branch-frederick) of the service reported.',
        'homonym-lowercase-person',
      ],
    ])('catches %s', (_label, text, expectedRule) => {
      const findings = proseHygieneFindings(text);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ kind: 'homonym-link', rule: expectedRule });
    });

    it('allows unambiguous person links and lowercase non-person links', () => {
      const clean = [
        '[Sir John French](person:french-john) met [Joffre](person:joffre-joseph) at Rethel.',
        '[Field Marshal French](person:french-john) and [General French](person:french-john) commanded the BEF.',
        '[Admiral King](person:king-ernest) and [King](person:king-ernest) insisted on Guadalcanal.',
        '[Cordell Hull](person:hull-cordell) and [Hull](person:hull-cordell) handed the note to Nomura.',
        '[Walter Short](person:short-walter) and [Short](person:short-walter) ordered Alert No. 1.',
        "[de Maud'huy](person:maud-huy-louis-de) and [d'Urbal](person:urbal-victor-d) held Flanders.",
        '[King Albert](person:albert-i-of-belgium) remained with his army.',
        'Historians debate [why the advance stalled](1914:historiography-marne) near [the Marne](place:meaux).',
      ].join(' ');
      expect(proseHygieneFindings(clean)).toEqual([]);
    });
  });
});

describe('validateContent prose hygiene integration', () => {
  it('passes cleanly on valid reader-facing prose (including clean citation notes) and ignores $comment and Document.excerpt', () => {
    const raw = fixture();
    const p = raw.packs[0]!;
    // Clean historical citation notes pass validation.
    p.beats[0]!.data =
      '---\nid: 1914:beat-01\ntitle: Opening moves\ndateLabel: 4–12 August 1914\nfrom: 1914-08-04T00:00:00Z\nto: 1914-08-12T00:00:00Z\nsources:\n  - source: source:herwig-2009\n    note: "Command structure and deployment dates in August 1914."\n---\n[Sir John French](person:french-john) led the BEF into Belgium.[^herwig-2009]\n';
    // Meta-jargon in $comment on shared media is explicitly exempt.
    raw.shared.media.push({
      path: 'shared/media/test/media.json',
      data: {
        $comment: 'Tracked in sand-vys.14 per ADR 0012; this pack note is internal.',
        id: 'media:test/sample',
        file: 'sample.jpg',
        width: 800,
        height: 600,
        colorized: false,
        original: { archive: 'Imperial War Museums', licence: 'Public domain' },
        content_policy: 'archive',
        caption: 'Infantry marching west.',
        credit: 'IWM',
      },
    });
    // ScienceCard.connections[].to may legitimately be a bare entity id.
    p.collections['tech.json'] = {
      path: 'eras/1914-test/tech.json',
      data: [
        {
          id: '1914:tech-gas',
          title: 'Chlorine gas',
          field: 'chemistry',
          introduced: { label: 'April 1915' },
          summary: 'First deployed at Ypres.',
          sources: [{ source: 'source:herwig-2009', note: 'Cylinder count and wind conditions.' }],
        },
      ],
    };
    p.collections['science.json'] = {
      path: 'eras/1914-test/science.json',
      data: [
        {
          id: '1914:science-haber',
          title: 'Nitrogen fixation',
          field: 'chemistry',
          at: '1914',
          summary: 'Industrial ammonia synthesis sustained munitions production.',
          connections: [{ to: '1914:tech-gas', note: 'Directed chlorine deployment.' }],
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    // Verbatim Document.excerpt backed by a receipt is exempt from prose-hygiene checks.
    p.collections['documents.json'] = {
      path: 'eras/1914-test/documents.json',
      data: [
        {
          id: '1914:document-dispatch',
          title: 'Field Dispatch',
          date: '1914-08-24',
          author: 'person:french-john',
          kind: 'report',
          excerpt: 'The pack README reference in a verbatim historical quote is untouched.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    raw.receipts = [
      {
        path: 'receipts/1914.json',
        data: [
          {
            id: 'receipt:dispatch',
            quote: 'The pack README reference in a verbatim historical quote is untouched.',
            source: 'source:herwig-2009',
            usedIn: ['1914:document-dispatch'],
            how: 'read',
            copy: 'Test copy',
            checkedAt: '2026-08-28',
            checkedBy: 'test',
            context: 'The pack README reference in a verbatim historical quote is untouched.',
            repeat: 'agreed',
          },
        ],
      },
    ];

    const report = validateContent(raw);
    expect(report.errors).toEqual([]);
  });

  it('catches meta-leakage, raw entity ids, and homonym mislinks across every reader-facing pack family', () => {
    const raw = fixture();
    const p = raw.packs[0]!;
    (p.pack.data as Record<string, unknown>).summary = 'This pack opens in August 1914.';
    p.beats[0]!.data =
      '---\nid: 1914:beat-01\ntitle: Opening moves\ndateLabel: 4–12 August 1914\nfrom: 1914-08-04T00:00:00Z\nto: 1914-08-12T00:00:00Z\nsources:\n  - source: source:herwig-2009\n---\n[French](person:french-john) and British troops fell back.[^herwig-2009]\n';
    p.collections['decisions.json'] = {
      path: 'eras/1914-test/decisions.json',
      data: [
        {
          id: '1914:decision-turn',
          at: '1914-08-30T12:00:00Z',
          title: 'Wheel inside Paris',
          question: 'Should the wing swing inside Paris?',
          options: [
            { id: 'inside', label: 'Swing east', summary: 'Follows sand-vys.14 notes.' },
            { id: 'outside', label: 'Swing west', summary: 'Pass west of Paris.' },
          ],
          historical: 'inside',
          reasoning: 'Pursued the retreating flank.',
          verdict: 'Exposed the flank along the Ourcq.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['tech.json'] = {
      path: 'eras/1914-test/tech.json',
      data: [
        {
          id: '1914:tech-rail',
          title: 'Railways',
          field: 'railways',
          introduced: { label: '1914' },
          summary: 'See ADR 0020 for rail speeds.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['science.json'] = {
      path: 'eras/1914-test/science.json',
      data: [
        {
          id: '1914:science-relativity',
          title: 'Relativity',
          field: 'physics',
          at: '1914',
          summary: 'Recorded in this project for context.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['vignettes.json'] = {
      path: 'eras/1914-test/vignettes.json',
      data: [
        {
          id: '1914:vignette-gate',
          title: 'At the gate',
          at: '1914-08-06T06:00:00Z',
          voice: 'A staff officer',
          kind: 'memoir',
          text: 'The memoir is borrow-only at the archive.[^herwig-2009]',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['cast.json'] = {
      path: 'eras/1914-test/cast.json',
      data: [
        {
          id: '1914:cast-french',
          person: 'person:french-john',
          role: 'Commander-in-Chief, BEF',
          side: 'gb',
          bio: 'Mentioned in source:herwig-2009 at Mons.[^herwig-2009]',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['tours.json'] = {
      path: 'eras/1914-test/tours.json',
      data: [
        {
          id: '1914:tour-main',
          title: 'Campaign overview',
          summary: 'Two steps across August.[^herwig-2009]',
          steps: [
            {
              id: 'one',
              title: 'Start',
              narration: 'Consult the pack README before continuing.[^herwig-2009]',
              at: '1914-08-04T00:00:00Z',
            },
            {
              id: 'two',
              title: 'Finish',
              narration: 'The march crossed the border.[^herwig-2009]',
              at: '1914-08-10T00:00:00Z',
            },
          ],
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['events.json'] = {
      path: 'eras/1914-test/events.json',
      data: [
        {
          id: '1914:event-crossing',
          title: 'Border crossing',
          at: '1914-08-04T08:00:00Z',
          kind: 'movement',
          significance: 'major',
          summary: 'Route passed the pace check on 4 August.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['historiography.json'] = {
      path: 'eras/1914-test/historiography.json',
      data: [
        {
          id: '1914:historiography-marne',
          title: 'Who ordered the counterattack?',
          question: 'Which headquarters decided on 4 September?',
          positions: [
            { label: 'Paris', who: 'Gallieni', summary: 'Paris forced the issue.' },
            { label: 'GQG', who: 'Joffre', summary: 'GQG decided independently.' },
          ],
          unread: 'The annex returns 403 from Gallica.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };

    const report = validateContent(raw);
    const msgs = report.errors.map((e) => `${e.id}: ${e.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^1914:test: summary: internal pack jargon "This pack"/),
        expect.stringMatching(
          /^1914:beat-01: body: ambiguous homonym link \[French\]\(person:french-john\)/,
        ),
        expect.stringMatching(
          /^1914:decision-turn: options\[0\]\.summary: issue-tracker bead id "sand-vys\.14"/,
        ),
        expect.stringMatching(/^1914:tech-rail: summary: internal ADR reference "ADR 0020"/),
        expect.stringMatching(
          /^1914:science-relativity: summary: internal project jargon "this project"/,
        ),
        expect.stringMatching(/^1914:vignette-gate: text: internal sourcing status "borrow-only"/),
        expect.stringMatching(/^1914:cast-french: bio: raw entity id "source:herwig-2009"/),
        expect.stringMatching(
          /^1914:tour-main: steps\[0\]\.narration: internal documentation reference "pack README"/,
        ),
        expect.stringMatching(
          /^1914:event-crossing: summary: internal validator jargon "pace check"/,
        ),
        expect.stringMatching(
          /^1914:historiography-marne: unread: HTTP\/fetch apparatus "returns 403"/,
        ),
      ]),
    );
    expect(msgs).toHaveLength(10);
  });

  it('rejects meta-leakage, raw entity ids, and homonym mislinks in displayed citation sources[].note and evidence[].note', () => {
    const raw = fixture();
    const p = raw.packs[0]!;
    p.beats[0]!.data =
      '---\nid: 1914:beat-01\ntitle: Opening moves\ndateLabel: 4–12 August 1914\nfrom: 1914-08-04T00:00:00Z\nto: 1914-08-12T00:00:00Z\nsources:\n  - source: source:herwig-2009\n    note: "this pack follows ADR 0021; Gallica returns 403 and copy is borrow-only"\n---\n[Sir John French](person:french-john) led the BEF into Belgium.[^herwig-2009]\n';
    p.collections['tech.json'] = {
      path: 'eras/1914-test/tech.json',
      data: [
        {
          id: '1914:tech-gas',
          title: 'Chlorine gas',
          field: 'chemistry',
          introduced: { label: 'April 1915' },
          summary: 'First deployed at Ypres.',
          sources: [
            { source: 'source:herwig-2009', note: 'Tracked in sand-vys.14 for this project.' },
          ],
        },
      ],
    };
    p.collections['formations.json'] = {
      path: 'eras/1914-test/formations.json',
      data: [
        {
          id: '1914:army-de-1',
          name: 'German 1st Army',
          side: 'de',
          kind: 'army',
          strength: {
            men: 320000,
            sources: [
              {
                source: 'source:herwig-2009',
                note: 'See pack README for order-of-battle breakdown.',
              },
            ],
          },
          sources: [
            {
              source: 'source:herwig-2009',
              note: 'Opposed the [French](person:french-john) left wing.',
            },
          ],
        },
      ],
    };
    p.collections['casualties.json'] = {
      path: 'eras/1914-test/casualties.json',
      data: [
        {
          id: '1914:casualties-mons',
          title: 'Battle of Mons',
          timeRange: { start: '1914-08-23T00:00:00Z', end: '1914-08-24T00:00:00Z' },
          figures: [
            {
              side: 'gb',
              category: 'casualties',
              value: 1600,
              confidence: 'high',
              sources: [
                {
                  source: 'source:herwig-2009',
                  note: 'Cross-referenced against source:herwig-2009 appendix.',
                },
              ],
            },
          ],
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['links.json'] = {
      path: 'eras/1914-test/links.json',
      data: [
        {
          id: '1914:link-sample',
          from: '1914:army-de-1',
          to: '1914:beat-01',
          relation: 'shaped',
          claim: 'The march shaped the opening moves.',
          confidence: 'high',
          evidence: [
            {
              source: 'source:herwig-2009',
              note: 'Validated against the pace check in this pack (ADR 0020).',
            },
          ],
        },
      ],
    };

    const report = validateContent(raw);
    const msgs = report.errors.map((e) => `${e.id}: ${e.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^1914:beat-01: sources\[0\]\.note: internal pack jargon "this pack"/,
        ),
        expect.stringMatching(
          /^1914:beat-01: sources\[0\]\.note: internal ADR reference "ADR 0021"/,
        ),
        expect.stringMatching(
          /^1914:beat-01: sources\[0\]\.note: HTTP\/fetch apparatus "returns 403"/,
        ),
        expect.stringMatching(
          /^1914:beat-01: sources\[0\]\.note: internal sourcing status "borrow-only"/,
        ),
        expect.stringMatching(
          /^1914:tech-gas: sources\[0\]\.note: issue-tracker bead id "sand-vys\.14"/,
        ),
        expect.stringMatching(
          /^1914:tech-gas: sources\[0\]\.note: internal project jargon "this project"/,
        ),
        expect.stringMatching(
          /^1914:army-de-1: sources\[0\]\.note: ambiguous homonym link \[French\]\(person:french-john\)/,
        ),
        expect.stringMatching(
          /^1914:army-de-1: strength\.sources\[0\]\.note: internal documentation reference "pack README"/,
        ),
        expect.stringMatching(
          /^1914:casualties-mons: figures\[0\]\.sources\[0\]\.note: raw entity id "source:herwig-2009"/,
        ),
        expect.stringMatching(
          /^1914:link-sample: evidence\[0\]\.note: internal validator jargon "pace check"/,
        ),
        expect.stringMatching(
          /^1914:link-sample: evidence\[0\]\.note: internal pack jargon "this pack"/,
        ),
        expect.stringMatching(
          /^1914:link-sample: evidence\[0\]\.note: internal ADR reference "ADR 0020"/,
        ),
      ]),
    );
    expect(msgs).toHaveLength(12);
  });

  it('excludes internal derivation and pace notes while rejecting leakage in causal-link claim and evidence[].note', () => {
    const raw = fixture();
    const p = raw.packs[0]!;
    (p.pack.data as Record<string, unknown>).pace = {
      sea: {
        sustained: 26,
        limit: 46,
        note: 'Internal ADR 0020 pace check note for this pack (sand-vys.14).',
        sources: [{ source: 'source:herwig-2009', note: 'borrow-only copy; returns 403' }],
      },
    };
    p.collections['formations.json'] = {
      path: 'eras/1914-test/formations.json',
      data: [
        { id: '1914:army-de-1', name: 'German 1st Army', side: 'de', kind: 'army' },
        { id: '1914:railhead-de-1', name: '1st Army railhead', side: 'de', kind: 'other' },
      ],
    };
    p.collections['routes.json'] = {
      path: 'eras/1914-test/routes.json',
      data: [
        {
          id: '1914:route-de-1',
          formation: '1914:army-de-1',
          waypoints: [
            [6.08, 50.78, '1914-08-13T06:00:00Z'],
            [4.35, 50.85, '1914-08-20T12:00:00Z'],
          ],
          derivation: 'Derived per ADR 0020 pace check in this pack.',
          notes: 'Internal sand-vys.14 route note.',
          sources: [{ source: 'source:herwig-2009' }],
        },
        {
          id: '1914:route-railhead-de-1',
          formation: '1914:railhead-de-1',
          mode: 'sea',
          waypoints: [
            [6.08, 50.78, '1914-08-13T06:00:00Z'],
            [5.8, 50.8, '1914-08-20T12:00:00Z'],
          ],
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['tracks.json'] = {
      path: 'eras/1914-test/tracks.json',
      data: [
        {
          id: '1914:track-french',
          person: 'person:french-john',
          kind: 'hq',
          post: 'BEF GHQ',
          side: 'gb',
          waypoints: [
            [3.95, 50.45, '1914-08-22T06:00:00Z'],
            [3.4, 50.0, '1914-08-25T12:00:00Z'],
          ],
          derivation: 'Internal pace check derivation (sand-vys.14).',
          notes: 'See pack README.',
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    p.collections['links.json'] = {
      path: 'eras/1914-test/links.json',
      data: [
        {
          id: '1914:link-sample',
          from: '1914:army-de-1',
          to: '1914:beat-01',
          relation: 'shaped',
          claim: 'The march shaped the opening moves.',
          confidence: 'high',
          evidence: [{ source: 'source:herwig-2009', note: 'Orders of 13–20 August 1914.' }],
        },
      ],
    };
    expect(validateContent(raw).errors).toEqual([]);

    // Inject meta-leakage into both the causal link's claim and its displayed evidence[].note.
    const link = (
      p.collections['links.json'].data as {
        claim: string;
        evidence: { source: string; note?: string }[];
      }[]
    )[0]!;
    link.claim = 'This pack traces the march to the Marne.';
    link.evidence[0]!.note = 'See ADR 0021 for evidence notes.';
    const report = validateContent(raw);
    expect(report.errors.map((e) => `${e.id}: ${e.message}`)).toEqual([
      expect.stringMatching(/^1914:link-sample: claim: internal pack jargon "This pack"/),
      expect.stringMatching(
        /^1914:link-sample: evidence\[0\]\.note: internal ADR reference "ADR 0021"/,
      ),
    ]);
  });

  it('rejects meta-leakage, raw entity ids, and homonym mislinks in shared person summaries, role titles, and citation notes', () => {
    const raw = fixture();
    const french = raw.shared.registries.people[0]!.data as Record<string, unknown>;
    french.summary =
      'Commanded alongside the [French](person:french-john) left; tracked in sand-vys.14 for this pack.';
    french.roles = [{ title: 'Commander (see pack README)' }];
    french.sources = [
      { source: 'source:herwig-2009', note: 'Reference data only, per docs/sources.md §8.' },
    ];

    const king = raw.shared.registries.people[1]!.data as Record<string, unknown>;
    king.summary = 'Cited from source:herwig-2009 under ADR 0022.';

    const report = validateContent(raw);
    expect(report.ok).toBe(false);
    expect(report.errors.map((e) => `${e.path} [${e.id}]: ${e.message}`)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^shared\/people\/french-john\.json \[person:french-john\]: summary: ambiguous homonym link \[French\]\(person:french-john\)/,
        ),
        expect.stringMatching(
          /^shared\/people\/french-john\.json \[person:french-john\]: summary: issue-tracker bead id "sand-vys\.14"/,
        ),
        expect.stringMatching(
          /^shared\/people\/french-john\.json \[person:french-john\]: summary: internal pack jargon "this pack"/,
        ),
        expect.stringMatching(
          /^shared\/people\/french-john\.json \[person:french-john\]: roles\[0\]\.title: internal documentation reference "pack README"/,
        ),
        expect.stringMatching(
          /^shared\/people\/french-john\.json \[person:french-john\]: sources\[0\]\.note: internal repository reference "docs\/sources\.md"/,
        ),
        expect.stringMatching(
          /^shared\/people\/king-ernest\.json \[person:king-ernest\]: summary: raw entity id "source:herwig-2009"/,
        ),
        expect.stringMatching(
          /^shared\/people\/king-ernest\.json \[person:king-ernest\]: summary: internal ADR reference "ADR 0022"/,
        ),
      ]),
    );
    expect(report.errors).toHaveLength(7);
  });

  it('rejects meta-leakage, raw entity ids, and homonym mislinks in shared media captions and credits while exempting $comment and internal notes', () => {
    const raw = fixture();
    raw.shared.media.push(
      {
        path: 'shared/media/test/clean/media.json',
        data: {
          $comment: 'Tracked in sand-vys.14 per ADR 0012; this pack note is internal.',
          id: 'media:test/clean',
          file: 'clean.jpg',
          width: 800,
          height: 600,
          colorized: false,
          original: {
            archive: 'Imperial War Museums',
            licence: 'Public domain (reviewed for this project under ADR 0007)',
          },
          content_policy: 'archive',
          caption: 'Infantry column on the road near Meaux, September 1914.',
          credit: 'Imperial War Museums',
          confidence: 'medium',
          review: {
            reviewedOn: '2026-08-30',
            frameChecked: true,
            checks: {
              caption: 'high',
              date: 'medium',
              identification: 'high',
              provenance: 'high',
              colorization: 'not_applicable',
            },
            notes: 'Internal review note for this pack (ADR 0007, sand-vys.14).',
          },
          notes: 'Internal manifest note referencing source:herwig-2009 and ADR 0012.',
        },
      },
      {
        path: 'shared/media/test/leaked/media.json',
        data: {
          $comment: 'Internal $comment mentioning sand-vys.14 and ADR 0012 stays exempt.',
          id: 'media:test/leaked',
          file: 'leaked.jpg',
          width: 800,
          height: 600,
          colorized: false,
          original: { archive: 'Imperial War Museums', licence: 'Public domain' },
          content_policy: 'archive',
          caption:
            'This pack follows ADR 0021; [French](person:french-john) troops near source:herwig-2009.',
          credit: 'Imperial War Museums (see pack README)',
        },
      },
    );

    const report = validateContent(raw);
    expect(report.ok).toBe(false);
    expect(report.errors.map((e) => `${e.path} [${e.id}]: ${e.message}`)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^shared\/media\/test\/leaked\/media\.json \[media:test\/leaked\]: caption: internal pack jargon "This pack"/,
        ),
        expect.stringMatching(
          /^shared\/media\/test\/leaked\/media\.json \[media:test\/leaked\]: caption: internal ADR reference "ADR 0021"/,
        ),
        expect.stringMatching(
          /^shared\/media\/test\/leaked\/media\.json \[media:test\/leaked\]: caption: raw entity id "source:herwig-2009"/,
        ),
        expect.stringMatching(
          /^shared\/media\/test\/leaked\/media\.json \[media:test\/leaked\]: caption: ambiguous homonym link \[French\]\(person:french-john\)/,
        ),
        expect.stringMatching(
          /^shared\/media\/test\/leaked\/media\.json \[media:test\/leaked\]: credit: internal documentation reference "pack README"/,
        ),
      ]),
    );
    expect(report.errors).toHaveLength(5);
  });

  it('rejects meta-leakage in shared audio credits/translations, pack annotations, formation concentration areas, and threads while exempting archival transcripts and audio $comment', () => {
    const raw = fixture();
    const p = raw.packs[0]!;
    (p.pack.data as Record<string, unknown>).annotations = [
      {
        id: '1914:map-gap',
        kind: 'vector',
        label: 'Gap (ADR 0020)',
        path: [
          [2.88, 48.96],
          [3.5, 49.1],
        ],
        sources: [{ source: 'source:herwig-2009', note: 'Tracked in sand-vys.14.' }],
      },
    ];
    p.collections['formations.json'] = {
      path: 'eras/1914-test/formations.json',
      data: [
        {
          id: '1914:army-de-1',
          name: 'German 1st Army',
          side: 'de',
          kind: 'army',
          concentration: {
            area: 'Aachen sector (see pack README)',
            position: [6.08, 50.78],
          },
          sources: [{ source: 'source:herwig-2009' }],
        },
      ],
    };
    raw.shared.audio = [
      {
        path: 'shared/audio/test/cue.json',
        data: {
          $comment: 'Internal audio note for this pack (ADR 0008, sand-vys.14).',
          id: 'cue:test-speech',
          title: 'Speech (this pack)',
          role: 'archival',
          file: 'speech.wav',
          duration: 30,
          loop: false,
          credit: 'National Archives (see docs/sources.md)',
          provenance: {
            tool: 'Archival transfer for this project',
            licence: 'Public domain: copyright expired',
          },
          archivalClips: [
            {
              id: 'clip-1',
              startSec: 0,
              endSec: 20,
              title: 'Address (ADR 0008)',
              speaker: 'A. Speaker',
              date: '1914-08-06',
              source: 'Imperial Archive',
              archiveUrl: 'https://archive.example.org/item/1',
              licence: 'Public domain: copyright expired',
              transcript: 'Verbatim transcript mentioning this pack and ADR 0008 stays exempt.',
              language: 'de',
              translation: 'Translated for this project from source:herwig-2009.',
            },
          ],
        },
      },
    ];
    raw.threads = [
      {
        path: 'threads/test.json',
        data: {
          id: 'thread:test',
          title: 'Through-line (this pack)',
          summary: 'Tracked under sand-vys.14.',
          steps: [
            {
              pack: '1914:test',
              beat: '1914:beat-01',
              note: 'Opens with [French](person:french-john) troops.',
            },
            {
              pack: '1914:test',
              at: '1914-08-10T00:00:00Z',
              note: 'Continues along the Meuse.',
            },
          ],
          sources: [{ source: 'source:herwig-2009', note: 'Copy is borrow-only.' }],
        },
      },
    ];

    const report = validateContent(raw);
    expect(report.ok).toBe(false);
    expect(report.errors.map((e) => `${e.id}: ${e.message}`)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^1914:map-gap: label: internal ADR reference "ADR 0020"/),
        expect.stringMatching(
          /^1914:map-gap: sources\[0\]\.note: issue-tracker bead id "sand-vys\.14"/,
        ),
        expect.stringMatching(
          /^1914:army-de-1: concentration\.area: internal documentation reference "pack README"/,
        ),
        expect.stringMatching(/^cue:test-speech: title: internal pack jargon "this pack"/),
        expect.stringMatching(
          /^cue:test-speech: credit: internal repository reference "docs\/sources\.md"/,
        ),
        expect.stringMatching(
          /^cue:test-speech: archivalClips\[0\]\.title: internal ADR reference "ADR 0008"/,
        ),
        expect.stringMatching(
          /^cue:test-speech: archivalClips\[0\]\.translation: internal project jargon "this project"/,
        ),
        expect.stringMatching(
          /^cue:test-speech: archivalClips\[0\]\.translation: raw entity id "source:herwig-2009"/,
        ),
        expect.stringMatching(/^thread:test: title: internal pack jargon "this pack"/),
        expect.stringMatching(/^thread:test: summary: issue-tracker bead id "sand-vys\.14"/),
        expect.stringMatching(
          /^thread:test: steps\[0\]\.note: ambiguous homonym link \[French\]\(person:french-john\)/,
        ),
        expect.stringMatching(
          /^thread:test: sources\[0\]\.note: internal sourcing status "borrow-only"/,
        ),
      ]),
    );
    expect(report.errors).toHaveLength(12);
  });
});
