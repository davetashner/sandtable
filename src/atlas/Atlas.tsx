/**
 * The atlas of eras (`sand-shn.1`), which is the home page (ADR 0024): every
 * campaign the app can open, grouped by arc, each a link into the campaign
 * shell.
 *
 * It reads `/pack/index.json` — a summary per era, a few kilobytes each —
 * rather than the bundles themselves, so listing twenty eras costs one small
 * request and not twenty large ones. The manifest is written at build time by
 * `scripts/lib/vite-plugin-pack.ts` from each `pack.json`, which means the
 * atlas cannot drift from what the build actually emitted: an era is on this
 * page if and only if there is a bundle behind it.
 *
 * Opening an era is a navigation to `/?pack=<id>`, not a runtime swap. That is
 * deliberate and it is what keeps ADR 0018's top-level `await` working: one
 * page load is one era, so every module in the campaign app goes on reading its
 * pack at module scope. **Every era is addressed with its `pack`, the seed one
 * included** — `/` is this page now, so a campaign link that named no campaign
 * would be a link that depended on which era happened to be the seed.
 */
import { useEffect, useState } from 'react';
import { PACK_DEFAULT, PACK_INDEX } from 'virtual:sandtable-pack';
import { ThemeToggle } from '../ui/ThemeToggle.js';
import { groupByArc, type Arc } from './arcs.js';
import { STAGE_LABEL, scopeFacts, stageOf, type PackScope } from './scope.js';
import { TheatreMap } from './TheatreMap.js';
import type { Region, Theatre } from './theatre.js';
import './atlas.css';

interface PackSummary {
  id: string;
  title: string;
  subtitle?: string;
  summary: string;
  arc?: string;
  timeRange: { start: string; end: string };
  region: Region;
  status: string;
  bytes: number;
  /** Both optional for the reason `arcs` is: an older index must still list. */
  scope?: PackScope;
  theatre?: Theatre;
}

interface PackIndex {
  default: string;
  /**
   * The arc table, authored in `content/shared/arcs.json` and carried on this
   * index so the atlas costs one request (`sand-shn.14`). Optional because an
   * index emitted before that field existed must still render: an absent table
   * groups every era under "Elsewhere", which lists all of them.
   */
  arcs?: Arc[];
  packs: PackSummary[];
}

/** "August 1914 – November 1914", from the pack's own clock. */
function span(range: { start: string; end: string }): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const from = fmt(range.start);
  const to = fmt(range.end);
  return from === to ? from : `${from} – ${to}`;
}

/** The year an era opens in — the eyebrow that makes the list scannable. */
const startYear = (range: { start: string; end: string }) =>
  String(new Date(range.start).getUTCFullYear());

/**
 * The first paragraph of the pack's summary, which is the one written to be
 * read first. The rest is the era's opening prose and belongs in the era: a
 * front door that printed all of Pearl Harbor's three paragraphs would bury
 * the two campaigns underneath it.
 */
const opener = (summary: string) => summary.split(/\n\s*\n/)[0]?.trim() ?? '';

const campaignHref = (id: string) => `/?pack=${encodeURIComponent(id)}`;

/** Where a newcomer is sent: the first campaign with a tour to take them round. */
function StartHere({ packs }: { packs: PackSummary[] }) {
  const first = packs.find((p) => p.scope?.hasTour);
  if (!first) return null;
  const minutes = first.scope?.tourMinutes;
  return (
    <p className="atlas__start">
      <span>
        New here? Start with {startYear(first.timeRange)}, the fullest campaign so far. Its guided
        tour {minutes ? `takes about ${minutes} minutes` : 'shows you round'}.
      </span>
      <a className="atlas__start-link" href={campaignHref(first.id)}>
        Open the {startYear(first.timeRange)} campaign
      </a>
    </p>
  );
}

/** One campaign. The whole card is the link, named by its title alone. */
function Era({ pack: p }: { pack: PackSummary }) {
  const stage = stageOf(p.status, p.scope);
  return (
    <a
      className="atlas__era"
      href={campaignHref(p.id)}
      data-stage={stage}
      aria-labelledby={`era-${p.id}`}
      aria-describedby={`scope-${p.id}`}
    >
      <TheatreMap theatre={p.theatre} region={p.region} />
      <div className="atlas__body">
        <p className="atlas__when">
          <span className="atlas__year">{startYear(p.timeRange)}</span>
          <span>{span(p.timeRange)}</span>
        </p>
        <h3 className="atlas__era-title" id={`era-${p.id}`}>
          {p.title}
        </h3>
        {p.subtitle && <p className="atlas__subtitle">{p.subtitle}</p>}
        <p className="atlas__summary">{opener(p.summary)}</p>
        {/* A campaign still being written says so, rather than letting a
            reader mistake two beats for a finished argument. */}
        <p className="atlas__meta" id={`scope-${p.id}`}>
          {stage && <span className="atlas__stage">{STAGE_LABEL[stage]}</span>}{' '}
          {p.scope && <span>{scopeFacts(p.scope).join(' · ')}</span>}
        </p>
      </div>
    </a>
  );
}

type State = { kind: 'loading' } | { kind: 'ready'; index: PackIndex } | { kind: 'failed' };

export function Atlas() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    fetch(PACK_INDEX)
      .then((r) => {
        if (!r.ok) throw new Error(`atlas index: HTTP ${r.status}`);
        return r.json() as Promise<PackIndex>;
      })
      .then((index) => {
        if (!cancelled) setState({ kind: 'ready', index });
      })
      .catch((e: unknown) => {
        console.warn('[atlas]', e);
        if (!cancelled) setState({ kind: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="atlas">
      <header className="atlas__head">
        <div className="atlas__bar">
          <p className="atlas__eyebrow">Sandtable</p>
          <ThemeToggle />
        </div>
        <h1 className="atlas__title">An atlas of campaigns you can walk through</h1>
        <p className="atlas__lede">
          Each campaign plays out on a map of the ground it was fought over. Follow the armies day
          by day, weigh the decisions their commanders faced, and in some campaigns take a branch to
          see where another choice might have led. The story is told in beats, short passages tied
          to a moment on the map. Every date, number and position cites a source.
        </p>
        {state.kind === 'ready' && <StartHere packs={state.index.packs} />}
      </header>

      {state.kind === 'loading' && (
        <p className="atlas__note" role="status">
          Opening the atlas…
        </p>
      )}

      {state.kind === 'failed' && (
        <p className="atlas__note atlas__note--failed" role="alert">
          The list of campaigns could not be loaded. The campaigns themselves are still there: try
          this page again, or{' '}
          <a href={campaignHref(PACK_DEFAULT)}>open the {PACK_DEFAULT.slice(0, 4)} campaign</a>.
        </p>
      )}

      {state.kind === 'ready' &&
        groupByArc(state.index.packs, state.index.arcs ?? []).map(({ arc, packs }) => (
          <section className="atlas__arc" key={arc?.id ?? 'rest'}>
            <h2 className="atlas__arc-title">{arc ? arc.title : 'Elsewhere'}</h2>
            <p className="atlas__arc-argument">
              {arc ? arc.argument : 'Campaigns that stand outside the series above.'}
            </p>
            <ol className="atlas__list">
              {packs.map((p) => (
                <li key={p.id}>
                  <Era pack={p} />
                </li>
              ))}
            </ol>
          </section>
        ))}
    </div>
  );
}
