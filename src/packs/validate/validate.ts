/**
 * Pack validator — the rules a schema cannot express.
 *
 * Pass 1 parses every file against the Zod schemas and indexes every entity
 * id. Pass 2 checks referential integrity (every id resolves, in this pack,
 * in shared/, or — for causal links and threads — in any pack), time ordering
 * and containment, branch semantics (ADR 0005), beat coverage, required
 * citations and the imagery policy. Errors fail CI; warnings are printed.
 *
 * Pure: no filesystem. `scripts/validate-content.ts` feeds it the tree.
 */
import type { ZodType } from 'zod';
import { entityLinksIn } from '../../engine/entity-links.js';
import { boxContains } from '../../engine/geo.js';
import { ArchivalSplice, Cue } from '../schema/audio.js';
import {
  type Battle,
  type Branch,
  type CausalLink,
  type Citation,
  type DecisionPoint,
  type Document,
  type Event,
  type Formation,
  type Historiography,
  type Links,
  type MovementMode,
  type PaceBand,
  type Cue as CueT,
  type ScoreEntry as ScoreEntryT,
  Media,
  type Media as MediaT,
  type NarrativeBeat,
  Pack,
  type Pack as PackT,
  PACK_COLLECTIONS,
  type PackCollectionFile,
  type Person,
  type Place,
  type PlateSet,
  Receipt,
  type Receipt as ReceiptT,
  type Route,
  type ScienceCard,
  registryFileName,
  SHARED_REGISTRIES,
  SHARED_REGISTRY_DIRS,
  type SharedRegistryDir,
  type Source,
  type TechCard,
  Thread,
  type Thread as ThreadT,
  type TimeRange,
  ARCHIVAL_AUDIO_FILE,
  BeatFrontMatter,
  type CastEntry,
  type CasualtyRecord,
  type SupplyLine,
  type Tally,
  type Timetable,
  type MapAnnotation,
  type PersonTrack as PersonTrackT,
  type Tour,
  type Vignette,
} from '../schema/index.js';
import { cueProblems, provenanceProblems } from './archival.js';
import { footnoteLabels, splitFrontMatter } from './frontmatter.js';
import { PACE_CEILING, paceBandMessages, paceFindings, paceMessage } from './pace.js';
import {
  cueProseProblems,
  mediaProseProblems,
  packProseProblems,
  sharedPeopleProseProblems,
  threadProseProblems,
} from './prose-hygiene.js';
import { missingFragment, missingFromAny, parseReceiptBacklog } from './receipts.js';
import type { RawContent, RawFile, RawPack } from './tree.js';

// ------------------------------------------------------------------ report

export type Level = 'error' | 'warning';

export interface Problem {
  level: Level;
  /** File the problem was found in (relative to content/). */
  path: string;
  /** Entity id, when known. */
  id?: string;
  message: string;
}

export interface ParsedPack {
  dir: string;
  pack: PackT;
  formations: Formation[];
  routes: Route[];
  events: Event[];
  battles: Battle[];
  decisions: DecisionPoint[];
  tech: TechCard[];
  science: ScienceCard[];
  documents: Document[];
  historiography: Historiography[];
  links: CausalLink[];
  sources: Source[];
  cast: CastEntry[];
  clocks: Timetable[];
  tallies: Tally[];
  supply: SupplyLine[];
  casualties: CasualtyRecord[];
  vignettes: Vignette[];
  tours: Tour[];
  tracks: PersonTrackT[];
  score: ScoreEntryT[];
  beats: NarrativeBeat[];
  /** Stems of diagrams/*.svg, and the text, for the beats that inline them. */
  diagrams: Map<string, string>;
}

export interface ParsedContent {
  packs: ParsedPack[];
  shared: {
    people: Person[];
    places: Place[];
    sources: Source[];
    media: MediaT[];
    audio: CueT[];
  };
  threads: ThreadT[];
  /** Verification receipts (ADR 0021) — apparatus, not pack content. */
  receipts: ReceiptT[];
}

export interface Report {
  ok: boolean;
  errors: Problem[];
  warnings: Problem[];
  /** Parsed content — complete only when there are no schema errors. */
  content: ParsedContent;
  counts: Record<string, number>;
  /**
   * Which shared-registry ids each pack resolves, keyed by pack directory and
   * sorted (`sand-shn.15`). The build emits only the shared entities an era
   * reaches, so this is what `scripts/pack-bundle.test.ts` holds that emission
   * against: everything the validator resolved here must be in that era's
   * bundle, or the pack would validate in CI and dangle in the browser.
   */
  sharedRefs: Record<string, string[]>;
}

// ------------------------------------------------------------------- index

type Kind =
  | 'pack'
  | 'cast'
  | 'clock'
  | 'tally'
  | 'supply'
  | 'casualties'
  | 'vignette'
  | 'tour'
  | 'track'
  | 'branch'
  | 'annotation'
  | 'formation'
  | 'route'
  | 'event'
  | 'battle'
  | 'decision'
  | 'tech'
  | 'science'
  | 'document'
  | 'historiography'
  | 'link'
  | 'source'
  | 'beat'
  | 'person'
  | 'place'
  | 'media'
  | 'cue'
  | 'score'
  | 'thread'
  | 'receipt';

/** The kinds that live in `content/shared/` rather than in one era. */
const SHARED_KINDS: Kind[] = ['person', 'place', 'source', 'media', 'cue'];

interface IndexEntry {
  kind: Kind;
  path: string;
  /** Pack dir for pack-scoped entities; undefined for shared. */
  pack?: string;
  /** Battle id for battle-level sub-entities. */
  battle?: string;
}

class Ctx {
  readonly errors: Problem[] = [];
  readonly warnings: Problem[] = [];
  readonly index = new Map<string, IndexEntry>();
  /** What each audio cue is for, so narration and music cannot be swapped. */
  readonly cueRoles = new Map<string, CueT['role']>();
  /** How long each audio cue runs, in seconds, for what is timed against it. */
  readonly cueDurations = new Map<string, number>();
  /** Every source id anything cites, so the registry can be checked for rot. */
  readonly cited = new Set<string>();
  /** Shared entities reached from each pack directory (`sand-shn.15`). */
  readonly sharedRefs = new Map<string, Set<string>>();

  /**
   * Note that a pack file reached a shared entity, so the build can be checked
   * against what the validator actually resolved. The pack comes from the
   * path, which is `eras/<dir>/…` for everything a pack owns, beats included;
   * a reference from `shared/` or `threads/` belongs to no era and is skipped.
   */
  noteShared(path: string, id: string) {
    const entry = this.index.get(id);
    if (!entry || entry.pack || !SHARED_KINDS.includes(entry.kind)) return;
    const dir = /^eras\/([^/]+)\//.exec(path)?.[1];
    if (!dir) return;
    const seen = this.sharedRefs.get(dir) ?? new Set<string>();
    seen.add(id);
    this.sharedRefs.set(dir, seen);
  }

  error(path: string, message: string, id?: string) {
    this.errors.push(
      id ? { level: 'error', path, id, message } : { level: 'error', path, message },
    );
  }
  warn(path: string, message: string, id?: string) {
    this.warnings.push(
      id ? { level: 'warning', path, id, message } : { level: 'warning', path, message },
    );
  }

  /** Register an id; duplicates anywhere in content/ are errors. */
  register(id: string, entry: IndexEntry) {
    const prev = this.index.get(id);
    if (prev) {
      this.error(entry.path, `duplicate id ${id} (also defined in ${prev.path})`, id);
      return;
    }
    this.index.set(id, entry);
  }

  /** Assert `id` resolves to one of `kinds`; returns the entry or undefined. */
  ref(
    path: string,
    owner: string,
    id: string,
    kinds: Kind[],
    what: string,
    level: Level = 'error',
  ) {
    const entry = this.index.get(id);
    if (!entry) {
      this[level === 'error' ? 'error' : 'warn'](path, `${what} ${id} does not exist`, owner);
      return undefined;
    }
    if (!kinds.includes(entry.kind)) {
      this.error(path, `${what} ${id} is a ${entry.kind}, expected ${kinds.join('|')}`, owner);
      return undefined;
    }
    this.noteShared(path, id);
    return entry;
  }
}

// ----------------------------------------------------------------- helpers

function parseWith<T>(ctx: Ctx, schema: ZodType<T>, file: RawFile, label: string): T | undefined {
  const r = schema.safeParse(file.data);
  if (r.success) return r.data;
  for (const issue of r.error.issues) {
    const at = issue.path.length ? issue.path.map(String).join('.') : '(root)';
    ctx.error(file.path, `${label}: ${at}: ${issue.message}`);
  }
  return undefined;
}

const t = (iso: string) => Date.parse(iso);

function within(range: TimeRange, iso: string) {
  const x = t(iso);
  return x >= t(range.start) && x <= t(range.end);
}

function checkRange(ctx: Ctx, path: string, id: string, range: TimeRange, what = 'timeRange') {
  if (!(t(range.start) < t(range.end)))
    ctx.error(path, `${what}.start must precede ${what}.end`, id);
}

/**
 * docs/sources.md §8: Wikipedia carries reference data — a person's dates, a
 * place's coordinates — and never an operational claim. The shared people and
 * place registries are where reference data lives, so a citation to it there
 * is in order; anywhere else it is standing in front of a strength, a
 * position, a time of day or a casualty figure, and owes the reader a real
 * source. A warning, not an error: the standard admits the pointer "until a
 * better reference replaces it". The 1914 pack now carries none — the last of
 * them, the twelve forts of Liège, went to Reichsarchiv Bd. 1 pp. 105–120 in
 * sand-23b.5, after the sand-1l0.16 pass.
 */
const REFERENCE_ONLY_SOURCE = 'source:wikipedia-en';
/** Anything under `shared/people/` or `shared/places/` — one file per entity, ADR 0022. */
const REFERENCE_REGISTRIES = /(?:^|\/)shared\/(?:people|places)\//;

function checkCitations(
  ctx: Ctx,
  path: string,
  id: string,
  citations: Citation[] | undefined,
  required: boolean,
  what = 'sources',
) {
  if (required && (!citations || citations.length === 0)) {
    ctx.error(path, `${what}: at least one citation is required`, id);
  }
  for (const c of citations ?? []) {
    ctx.cited.add(c.source);
    ctx.ref(path, id, c.source, ['source'], `${what}: citation`);
    if (c.source === REFERENCE_ONLY_SOURCE && !REFERENCE_REGISTRIES.test(path)) {
      ctx.warn(
        path,
        `${what}: ${REFERENCE_ONLY_SOURCE} is reference data only — an operational claim needs a source from the hierarchy of evidence (docs/sources.md §8)`,
        id,
      );
    }
  }
}

const LINK_KINDS: Record<keyof Links, Kind[]> = {
  people: ['person'],
  formations: ['formation'],
  places: ['place'],
  events: ['event'],
  battles: ['battle'],
  tech: ['tech'],
  science: ['science'],
  documents: ['document'],
  casualties: ['casualties'],
  historiography: ['historiography'],
  media: ['media'],
};

function checkLinks(ctx: Ctx, path: string, id: string, links: Links | undefined) {
  if (!links) return;
  for (const key of Object.keys(links) as (keyof Links)[]) {
    for (const target of links[key] ?? [])
      ctx.ref(path, id, target, LINK_KINDS[key], `links.${key}`);
  }
}

function checkIds(
  ctx: Ctx,
  path: string,
  ids: string[] | undefined,
  owner: string,
  kinds: Kind[],
  what: string,
) {
  for (const id of ids ?? []) ctx.ref(path, owner, id, kinds, what);
}

// ------------------------------------------------------------------- pass 1

interface PackState extends ParsedPack {
  files: Record<string, string>; // collection → path
  branchById: Map<string, Branch>;
  historical?: Branch | undefined;
}

/** Which entity kind each shared registry directory holds. */
const SHARED_REGISTRY_KINDS: Record<SharedRegistryDir, Kind> = {
  people: 'person',
  places: 'place',
  sources: 'source',
};

function parseShared(ctx: Ctx, raw: RawContent): ParsedContent['shared'] {
  const shared: ParsedContent['shared'] = {
    people: [],
    places: [],
    sources: [],
    media: [],
    audio: [],
  };
  for (const [dir, schema] of Object.entries(SHARED_REGISTRIES) as [SharedRegistryDir, ZodType][]) {
    const kind = SHARED_REGISTRY_KINDS[dir];
    for (const f of raw.shared.registries[dir] ?? []) {
      const item = parseWith(ctx, schema, f, kind) as { id: string } | undefined;
      if (!item) continue;
      // The file name is the id (ADR 0022), which is what lets a reader who
      // knows one know the other. A file that disagrees is a rename half done,
      // and would leave a registry whose directory listing is not its index.
      const want = registryFileName(item.id);
      const have = f.path.split('/').pop();
      if (want !== undefined && want !== have)
        ctx.error(f.path, `${item.id} belongs in shared/${dir}/${want}`, item.id);
      ctx.register(item.id, { kind, path: f.path });
      if (kind === 'person') shared.people.push(item as Person);
      else if (kind === 'place') shared.places.push(item as Place);
      else shared.sources.push(item as Source);
    }
  }
  for (const f of raw.shared.media) {
    const m = parseWith(ctx, Media, f, 'media.json');
    if (!m) continue;
    ctx.register(m.id, { kind: 'media', path: f.path });
    shared.media.push(m);
  }
  for (const f of raw.shared.audio ?? []) {
    const c = parseWith(ctx, Cue, f, 'cue.json');
    if (!c) continue;
    ctx.register(c.id, { kind: 'cue', path: f.path });
    ctx.cueRoles.set(c.id, c.role);
    ctx.cueDurations.set(c.id, c.duration);
    shared.audio.push(c);
  }
  return shared;
}

/** Which entity kind each pack collection file holds. */
const PACK_COLLECTION_KINDS: Record<PackCollectionFile, Kind> = {
  'formations.json': 'formation',
  'routes.json': 'route',
  'events.json': 'event',
  'battles.json': 'battle',
  'decisions.json': 'decision',
  'tech.json': 'tech',
  'science.json': 'science',
  'documents.json': 'document',
  'historiography.json': 'historiography',
  'links.json': 'link',
  'sources.json': 'source',
  'cast.json': 'cast',
  'clocks.json': 'clock',
  'tallies.json': 'tally',
  'supply.json': 'supply',
  'casualties.json': 'casualties',
  'vignettes.json': 'vignette',
  'tours.json': 'tour',
  'tracks.json': 'track',
  'score.json': 'score',
};

/**
 * `diagrams/<stem>.svg` → its text, keyed by the stem, because that is what a
 * beat names in `diagram.file`. A file that somehow arrived as JSON rather
 * than text becomes the empty string, and `checkDiagram` reports it as an SVG
 * with no `<svg>` element rather than crashing on it here.
 */
function indexDiagrams(files: RawFile[] | undefined): Map<string, string> {
  return new Map(
    (files ?? []).map((f) => [
      (f.path.split('/').pop() ?? '').replace(/\.svg$/, ''),
      typeof f.data === 'string' ? f.data : '',
    ]),
  );
}

/** The state pass 1 fills: the pack itself, and every collection still empty. */
function emptyPackState(raw: RawPack, pack: PackT): PackState {
  return {
    dir: raw.dir,
    pack,
    formations: [],
    routes: [],
    events: [],
    battles: [],
    decisions: [],
    tech: [],
    science: [],
    documents: [],
    historiography: [],
    links: [],
    sources: [],
    cast: [],
    clocks: [],
    tallies: [],
    supply: [],
    casualties: [],
    vignettes: [],
    tours: [],
    tracks: [],
    score: [],
    beats: [],
    diagrams: indexDiagrams(raw.diagrams),
    files: {},
    branchById: new Map(),
  };
}

/**
 * A battle carries its own formations, routes and events for the zoom-in.
 * They are referable like any others, so they are indexed too — tagged with
 * the battle they belong to, which is how pass 2 tells a battle-level unit
 * from a campaign-level one.
 */
function registerBattleParts(ctx: Ctx, battles: Battle[], path: string, dir: string) {
  for (const b of battles) {
    for (const x of b.formations ?? [])
      ctx.register(x.id, { kind: 'formation', path, pack: dir, battle: b.id });
    for (const x of b.routes ?? [])
      ctx.register(x.id, { kind: 'route', path, pack: dir, battle: b.id });
    for (const x of b.events ?? [])
      ctx.register(x.id, { kind: 'event', path, pack: dir, battle: b.id });
  }
}

/**
 * Parse each collection file against its schema, index every id it defines and
 * hang the items on the state under the collection's own name. A file we do
 * not recognise is reported and ignored rather than silently dropped.
 */
function parseCollections(ctx: Ctx, raw: RawPack, state: PackState) {
  for (const [file, schema] of Object.entries(PACK_COLLECTIONS) as [
    PackCollectionFile,
    ZodType,
  ][]) {
    const f = raw.collections[file];
    if (!f) continue;
    state.files[file] = f.path;
    const items = parseWith(ctx, schema.array(), f, file) as { id: string }[] | undefined;
    if (!items) continue;
    const kind = PACK_COLLECTION_KINDS[file];
    // Score entries are anonymous — they say when a cue plays, they are not
    // themselves referable.
    for (const item of items)
      if (item.id) ctx.register(item.id, { kind, path: f.path, pack: raw.dir });
    const key = file.replace('.json', '') as keyof ParsedPack;
    (state as unknown as Record<string, unknown>)[key] = items;
    if (kind === 'battle') registerBattleParts(ctx, items as Battle[], f.path, raw.dir);
  }
  for (const unknownFile of Object.keys(raw.collections)) {
    if (!(unknownFile in PACK_COLLECTIONS) && unknownFile !== ARCHIVAL_AUDIO_FILE)
      ctx.warn(raw.collections[unknownFile]!.path, `unknown pack file ${unknownFile} is ignored`);
  }
}

/**
 * A beat is Markdown with YAML front matter, so it is three things before it
 * is a beat: text, front matter that parses, and a body under it. Each failure
 * is reported against the file and the remaining beats still parse — an author
 * fixing one broken beat should see the rest of the report, not just this one.
 */
function parseBeats(ctx: Ctx, raw: RawPack, state: PackState) {
  for (const f of raw.beats) {
    if (typeof f.data !== 'string') {
      ctx.error(f.path, 'beat must be Markdown text');
      continue;
    }
    const split = splitFrontMatter(f.data);
    if (!split) {
      ctx.error(f.path, 'beat needs YAML front matter between --- lines');
      continue;
    }
    const fm = parseWith(ctx, BeatFrontMatter, { path: f.path, data: split.data }, 'front matter');
    if (!fm) continue;
    if (!split.body) {
      ctx.error(f.path, 'beat body is empty', fm.id);
      continue;
    }
    ctx.register(fm.id, { kind: 'beat', path: f.path, pack: raw.dir });
    state.beats.push({ ...fm, body: split.body, file: f.path });
  }
}

function parsePack(ctx: Ctx, raw: RawPack): PackState | undefined {
  const pack = parseWith(ctx, Pack, raw.pack, 'pack.json');
  if (!pack) return undefined;
  const state = emptyPackState(raw, pack);
  // The pack and its branches are declared in pack.json itself; every other id
  // arrives from a collection file or a beat.
  ctx.register(pack.id, { kind: 'pack', path: raw.pack.path, pack: raw.dir });
  for (const b of pack.branches) {
    ctx.register(b.id, { kind: 'branch', path: raw.pack.path, pack: raw.dir });
    state.branchById.set(b.id, b);
  }
  for (const a of pack.annotations ?? [])
    ctx.register(a.id, { kind: 'annotation', path: raw.pack.path, pack: raw.dir });
  parseCollections(ctx, raw, state);
  parseBeats(ctx, raw, state);
  return state;
}

// ------------------------------------------------------------------- pass 2

function checkPack(ctx: Ctx, s: PackState, allPrefixes: Map<string, string>) {
  const { pack } = s;
  const path = `eras/${s.dir}/pack.json`;
  const prefix = `${pack.idPrefix}:`;

  checkRange(ctx, path, pack.id, pack.timeRange);
  if (!pack.id.startsWith(prefix)) ctx.error(path, `pack id must start with "${prefix}"`, pack.id);
  const other = allPrefixes.get(pack.idPrefix);
  if (other && other !== s.dir)
    ctx.error(path, `idPrefix "${pack.idPrefix}" is also used by ${other}`, pack.id);
  allPrefixes.set(pack.idPrefix, s.dir);

  const sideIds = new Set<string>();
  for (const side of pack.sides) {
    if (sideIds.has(side.id)) ctx.error(path, `duplicate side ${side.id}`, pack.id);
    sideIds.add(side.id);
    if (side.kit) ctx.ref(path, pack.id, side.kit, ['tech'], `sides[${side.id}].kit`);
  }

  const historical = pack.branches.filter((b) => b.kind === 'historical');
  if (historical.length !== 1)
    ctx.error(
      path,
      `exactly one historical branch is required (found ${historical.length})`,
      pack.id,
    );
  s.historical = historical[0];
  if (!s.branchById.has(pack.defaultBranch))
    ctx.error(path, `defaultBranch ${pack.defaultBranch} is not one of branches[]`, pack.id);
  for (const b of pack.branches) {
    if (b.kind === 'counterfactual') {
      if (!b.divergesAt) ctx.error(path, 'counterfactual branch needs divergesAt', b.id);
      else if (!within(pack.timeRange, b.divergesAt))
        ctx.error(path, 'divergesAt is outside the pack timeRange', b.id);
    } else if (b.divergesAt) ctx.error(path, 'historical branch must not set divergesAt', b.id);
    checkCitations(ctx, path, b.id, b.sources, false);
    for (const f of b.feasibility ?? [])
      checkCitations(ctx, path, b.id, f.sources, false, 'feasibility.sources');
  }
  checkCitations(ctx, path, pack.id, pack.sources, false);
  checkPaceTable(ctx, s, path);
  checkOpening(ctx, path, pack);

  // every pack-scoped id carries the prefix
  for (const [id, entry] of ctx.index) {
    if (entry.pack === s.dir && entry.kind !== 'pack' && !id.startsWith(prefix)) {
      ctx.error(entry.path, `id must start with "${prefix}" (pack idPrefix)`, id);
    }
  }
  return { path, sideIds };
}

/**
 * The pack's own pace bands (ADR 0020): the three things a declaration can be
 * wrong about that the schema cannot say.
 *
 * The band is a claim about the past like any other, so its citations are
 * required and are checked the way every other citation is. The ceiling is
 * what stops the declaration being an off switch. And a band nobody moves by
 * is a warning rather than an error for the same reason an uncited `Source`
 * is: nothing is broken, but somebody wrote a sourced number that judges
 * nothing, and that is usually a mode left off the routes it belongs on.
 */
function checkPaceTable(ctx: Ctx, s: PackState, path: string) {
  const { pace } = s.pack;
  if (!pace) return;
  const moved = new Set<MovementMode>([
    ...s.routes.map((r) => r.mode ?? 'march'),
    ...s.tracks.map((tk) => tk.mode ?? 'motor'),
  ]);
  for (const [mode, band] of Object.entries(pace) as [MovementMode, PaceBand][]) {
    if (!band) continue;
    checkCitations(ctx, path, s.pack.id, band.sources, true, `pace.${mode}.sources`);
    if (band.sustained > band.limit) ctx.error(path, paceBandMessages.inverted(mode), s.pack.id);
    for (const bar of ['sustained', 'limit'] as const)
      if (band[bar] > PACE_CEILING[mode][bar])
        ctx.error(path, paceBandMessages.aboveCeiling(mode, bar, band[bar]), s.pack.id);
    if (!moved.has(mode) && s.pack.status !== 'seed')
      ctx.warn(path, paceBandMessages.unused(mode), s.pack.id);
  }
}

/**
 * Resolve an entity's `branch`. Absent = every branch. For routes the
 * historical branch is the base and may not be named; beats and events may
 * name it to mean "historical only, after the divergence".
 */
function checkBranchRef(
  ctx: Ctx,
  s: PackState,
  path: string,
  id: string,
  branch: string | undefined,
  allowHistorical: boolean,
) {
  if (!branch) return undefined;
  const b = s.branchById.get(branch);
  if (!b) {
    ctx.error(path, `branch ${branch} is not defined in pack.json`, id);
    return undefined;
  }
  if (b.kind === 'historical' && !allowHistorical)
    ctx.error(
      path,
      `omit "branch" for the historical branch (${branch}); the base route is historical`,
      id,
    );
  return b;
}

function checkFormation(
  ctx: Ctx,
  s: PackState,
  path: string,
  f: Formation,
  sideIds: Set<string>,
  scope?: Battle,
) {
  if (!sideIds.has(f.side)) ctx.error(path, `side "${f.side}" is not one of pack.sides`, f.id);
  if (f.commander) ctx.ref(path, f.id, f.commander, ['person'], 'commander');
  if (f.parent) {
    const p = ctx.ref(path, f.id, f.parent, ['formation'], 'parent');
    if (p && p.pack !== s.dir) ctx.error(path, `parent ${f.parent} belongs to another pack`, f.id);
    if (f.parent === f.id) ctx.error(path, 'formation cannot be its own parent', f.id);
  }
  checkIds(ctx, path, f.media, f.id, ['media'], 'media');
  checkPlateSet(ctx, path, f.id, f.plates);
  checkCitations(ctx, path, f.id, f.sources, false);
  checkCitations(ctx, path, f.id, f.strength?.sources, false, 'strength.sources');
  if (f.dissolved) {
    const range = scope?.timeRange ?? s.pack.timeRange;
    if (!within(range, f.dissolved))
      ctx.error(
        path,
        `dissolved (${f.dissolved}) is outside the ${scope ? 'battle' : 'pack'} timeRange`,
        f.id,
      );
    if (f.concentration?.asOf && t(f.dissolved) <= t(f.concentration.asOf))
      ctx.error(path, 'dissolved must be later than concentration.asOf', f.id);
  }
  if (f.concentration) {
    const c = f.concentration;
    checkCitations(ctx, path, f.id, c.sources, false, 'concentration.sources');
    const range = scope?.timeRange ?? s.pack.timeRange;
    if (c.asOf && !within(range, c.asOf))
      ctx.error(
        path,
        `concentration.asOf (${c.asOf}) is outside the ${scope ? 'battle' : 'pack'} timeRange`,
        f.id,
      );
    const region = scope?.region ?? s.pack.region;
    if (c.position && !boxContains(region, c.position)) {
      const [x, y] = c.position;
      ctx.warn(
        path,
        `concentration.position [${x}, ${y}] is outside the ${scope ? 'battle' : 'pack'} region`,
        f.id,
      );
    }
  }
}

function checkRoute(
  ctx: Ctx,
  s: PackState,
  path: string,
  r: Route,
  range: TimeRange,
  scope?: Battle,
) {
  const fe = ctx.ref(path, r.id, r.formation, ['formation'], 'formation');
  if (fe && fe.pack !== s.dir)
    ctx.error(path, `formation ${r.formation} belongs to another pack`, r.id);
  if (fe && scope && fe.battle && fe.battle !== scope.id)
    ctx.error(path, `formation ${r.formation} belongs to another battle`, r.id);
  if (fe && !scope && fe.battle)
    ctx.error(path, `campaign route cannot use battle-level formation ${r.formation}`, r.id);

  const branch = checkBranchRef(ctx, s, path, r.id, r.branch, false);
  let prev = -Infinity;
  r.waypoints.forEach((w, i) => {
    const at = t(w[2]);
    if (!(at > prev))
      ctx.error(path, `waypoints[${i}] is not later than the previous waypoint`, r.id);
    prev = at;
    if (!within(range, w[2]))
      ctx.error(
        path,
        `waypoints[${i}] (${w[2]}) is outside the ${scope ? 'battle' : 'pack'} timeRange`,
        r.id,
      );
  });
  if (branch?.divergesAt && r.waypoints[0] && t(r.waypoints[0][2]) < t(branch.divergesAt)) {
    ctx.error(
      path,
      `branch route starts before the branch diverges (${branch.divergesAt}); only waypoints after divergence belong here`,
      r.id,
    );
  }
  // nothing teleports: every leg is held to the pace of its own mode, at this
  // pack's declared speeds for that mode or at 1914's (ADR 0020)
  const mode = r.mode ?? 'march';
  for (const f of paceFindings(r.waypoints, mode, r.confidence, s.pack.pace))
    ctx[f.level === 'error' ? 'error' : 'warn'](path, paceMessage(f, mode), r.id);
  checkCitations(ctx, path, r.id, r.sources, true);
}

/**
 * A formation's route may be written in legs, one per mode — march, then the
 * train west, then march again — and the engine concatenates them into one
 * path. So the legs must meet: each begins at the instant and the place the
 * one before it ended. A gap would draw a line nobody sourced across it, and
 * an overlap would put the formation in two places at once.
 */
function checkRouteLegs(ctx: Ctx, path: string, routes: Route[]) {
  const byFormation = new Map<string, Route[]>();
  for (const r of routes) {
    const key = `${r.formation}|${r.branch ?? ''}`;
    const legs = byFormation.get(key);
    if (legs) legs.push(r);
    else byFormation.set(key, [r]);
  }
  for (const [key, legs] of byFormation) {
    if (legs.length < 2) continue;
    const [formation, branch] = key.split('|') as [string, string];
    const where = branch ? `branch ${branch}` : 'the historical branch';
    const ordered = [...legs].sort((a, b) => t(a.waypoints[0]![2]) - t(b.waypoints[0]![2]));
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const next = ordered[i]!;
      const end = prev.waypoints[prev.waypoints.length - 1]!;
      const start = next.waypoints[0]!;
      if (t(start[2]) === t(end[2]) && start[0] === end[0] && start[1] === end[1]) continue;
      ctx.error(
        path,
        `does not join ${prev.id}, the previous leg of ${formation} in ${where}: that leg ends at [${end[0]}, ${end[1]}] on ${end[2]} and this one starts at [${start[0]}, ${start[1]}] on ${start[2]}. Legs of one route must meet — write the movement between them as a leg of its own, with the mode that carried it`,
        next.id,
      );
    }
  }
}

function checkEvent(
  ctx: Ctx,
  s: PackState,
  path: string,
  e: Event,
  range: TimeRange,
  scope?: Battle,
) {
  if (!e.at && !e.timeRange) ctx.error(path, 'event needs "at" or "timeRange"', e.id);
  if (e.at && e.timeRange) ctx.error(path, 'event has both "at" and "timeRange"; use one', e.id);
  if (e.at && !within(range, e.at))
    ctx.error(path, `at (${e.at}) is outside the ${scope ? 'battle' : 'pack'} timeRange`, e.id);
  if (e.timeRange) {
    checkRange(ctx, path, e.id, e.timeRange);
    if (!within(range, e.timeRange.start) || !within(range, e.timeRange.end))
      ctx.error(path, `timeRange is outside the ${scope ? 'battle' : 'pack'} timeRange`, e.id);
  }
  checkBranchRef(ctx, s, path, e.id, e.branch, true);
  if (e.place) ctx.ref(path, e.id, e.place, ['place'], 'place');
  checkLinks(ctx, path, e.id, e.links);
  checkCitations(ctx, path, e.id, e.sources, true);
}

function checkBattle(ctx: Ctx, s: PackState, path: string, b: Battle, sideIds: Set<string>) {
  checkRange(ctx, path, b.id, b.timeRange);
  // What a level's window means is the pack's to say, not ours to guess
  // (ADR 0015). Ordinarily it is when the thing happened and it sits inside
  // the campaign; `placed` says it is a position on the campaign strip and
  // not a period; `outside` says it is a real period the campaign does not
  // contain, and buys the level its own clock.
  const inPack =
    within(s.pack.timeRange, b.timeRange.start) && within(s.pack.timeRange, b.timeRange.end);
  if (b.window === 'outside') {
    if (inPack)
      ctx.error(
        path,
        'window "outside" but the timeRange is inside the pack timeRange — drop the declaration',
        b.id,
      );
    if (b.routes?.length)
      ctx.error(
        path,
        'window "outside" is for chapters: a zoom-in set outside the campaign would replay its routes against campaign tokens that are not there',
        b.id,
      );
  } else if (!inPack) {
    ctx.error(
      path,
      'battle timeRange is outside the pack timeRange (a prologue or an epilogue declares window "outside"; a chapter parked on the strip declares window "placed")',
      b.id,
    );
  }
  // `west > east` is not an error: it is how a box says it crosses the
  // antimeridian, which an assault zoom-in in the central Pacific has to be
  // able to say (`sand-lry.22`). What is left to check is that the box has a
  // width and a height at all — `west === east` is nothing, and it is also the
  // one reading the wrap convention cannot disambiguate.
  const [w, so, e, n] = b.region;
  if (w === e || !(so < n))
    ctx.error(
      path,
      'region must be [west, south, east, north] with west ≠ east and south < north ' +
        '(west > east is legal: the box crosses the antimeridian)',
      b.id,
    );
  if (b.place) ctx.ref(path, b.id, b.place, ['place'], 'place');
  for (const p of b.participants ?? []) {
    const fe = ctx.ref(path, b.id, p, ['formation'], 'participants');
    if (fe?.battle)
      ctx.error(
        path,
        `participants must be campaign-level formations (${p} is battle-level)`,
        b.id,
      );
  }
  for (const f of b.formations ?? []) checkFormation(ctx, s, path, f, sideIds, b);
  for (const r of b.routes ?? []) checkRoute(ctx, s, path, r, b.timeRange, b);
  checkRouteLegs(ctx, path, b.routes ?? []);
  for (const ev of b.events ?? []) checkEvent(ctx, s, path, ev, b.timeRange, b);
  checkLinks(ctx, path, b.id, b.links);
  checkCitations(ctx, path, b.id, b.sources, true);
}

function checkDecision(ctx: Ctx, s: PackState, path: string, d: DecisionPoint) {
  if (!within(s.pack.timeRange, d.at)) ctx.error(path, 'at is outside the pack timeRange', d.id);
  if (d.actor) ctx.ref(path, d.id, d.actor, ['person'], 'actor');
  const optionIds = new Set<string>();
  for (const o of d.options) {
    if (optionIds.has(o.id)) ctx.error(path, `duplicate option id ${o.id}`, d.id);
    optionIds.add(o.id);
    if (o.branch) {
      const b = s.branchById.get(o.branch);
      if (!b)
        ctx.error(path, `option ${o.id}: branch ${o.branch} is not defined in pack.json`, d.id);
    }
  }
  if (!optionIds.has(d.historical))
    ctx.error(path, `historical option "${d.historical}" is not one of options[]`, d.id);
  checkLinks(ctx, path, d.id, d.links);
  checkCitations(ctx, path, d.id, d.sources, true);
  checkProseLinks(ctx, path, d.id, d.reasoning, 'reasoning');
  checkProseLinks(ctx, path, d.id, d.verdict, 'verdict');
  for (const o of d.options) checkProseLinks(ctx, path, d.id, o.summary, `option ${o.id}`);
}

/**
 * A plate set (ADR 0014). The count is the schema's — two at least, four at
 * most — because the cap is the decision and a cap in one place is a cap. The
 * rules here are the ones that make the set a comparison rather than a strip
 * of pictures that happen to be on the same card: every plate is a real
 * image, no image appears twice, and no two plates claim the same point on
 * the axis. A set that fails any of them still renders; it just compares
 * nothing.
 */
function checkPlateSet(ctx: Ctx, path: string, id: string, set: PlateSet | undefined) {
  if (!set) return;
  const seen = new Map<string, number>();
  const labels = new Map<string, number>();
  set.items.forEach((item, i) => {
    ctx.ref(path, id, item.media, ['media'], `plates.items[${i}].media`);
    const first = seen.get(item.media);
    if (first !== undefined)
      ctx.error(
        path,
        `plates: ${item.media} appears twice (items[${first}] and items[${i}]) — a picture compared with itself is not a comparison`,
        id,
      );
    else seen.set(item.media, i);
    const key = item.label.trim().toLowerCase();
    const firstLabel = labels.get(key);
    if (firstLabel !== undefined)
      ctx.error(
        path,
        `plates: two plates are labelled "${item.label}" (items[${firstLabel}] and items[${i}]) — each is one point on the axis`,
        id,
      );
    else labels.set(key, i);
  });
}

function checkCard(ctx: Ctx, path: string, c: TechCard | ScienceCard | Document) {
  if ('counter' in c && c.counter) ctx.ref(path, c.id, c.counter, ['tech'], 'counter');
  if ('plates' in c) checkPlateSet(ctx, path, c.id, c.plates);
  if ('people' in c) checkIds(ctx, path, c.people, c.id, ['person'], 'people');
  if ('media' in c) checkIds(ctx, path, c.media, c.id, ['media'], 'media');
  if ('audio' in c && c.audio) checkVoiceRef(ctx, path, c.id, c.audio, 'audio', 'archival');
  if ('author' in c && c.author.includes(':')) ctx.ref(path, c.id, c.author, ['person'], 'author');
  checkLinks(ctx, path, c.id, c.links);
  checkCitations(ctx, path, c.id, c.sources, true);
  if ('body' in c) {
    checkProseLinks(ctx, path, c.id, c.body, 'body');
    checkFootnotes(ctx, path, c.id, c.body, c.sources, 'body');
  }
  if ('summary' in c) {
    checkProseLinks(ctx, path, c.id, c.summary, 'summary');
    checkFootnotes(ctx, path, c.id, c.summary, c.sources, 'summary');
  }
  if ('specs' in c && c.specs) {
    c.specs.forEach((spec, i) => {
      checkProseLinks(ctx, path, c.id, spec.value, `specs[${i}].value`);
      checkFootnotes(ctx, path, c.id, spec.value, c.sources, `specs[${i}].value`);
    });
  }
}

function checkCast(ctx: Ctx, path: string, c: CastEntry, sideIds: Set<string>) {
  ctx.ref(path, c.id, c.person, ['person'], 'person');
  if (c.side && !sideIds.has(c.side)) ctx.error(path, `side ${c.side} is not a pack side`, c.id);
  checkCitations(ctx, path, c.id, c.sources, true);
  const slugs = new Set(c.sources.map((x) => x.source.split(':')[1] ?? x.source));
  for (const m of c.bio.matchAll(/\[\^([^\]\s]+)\]/g)) {
    if (!slugs.has(m[1]!))
      ctx.error(path, `bio footnote [^${m[1]}] is not one of the entry's sources`, c.id);
  }
  checkProseLinks(ctx, path, c.id, c.bio, 'bio');
}

function checkClock(ctx: Ctx, path: string, c: Timetable) {
  const ids = new Set<string>();
  for (const m of c.milestones) {
    if (ids.has(m.id)) ctx.error(path, `duplicate milestone id ${m.id}`, c.id);
    ids.add(m.id);
    if (m.plannedDay === undefined && m.plannedAt === undefined && !m.actualAt)
      ctx.error(path, `milestone ${m.id} needs a plannedDay, a plannedAt or an actualAt`, c.id);
    if (m.plannedDay !== undefined && m.plannedAt !== undefined)
      ctx.error(
        path,
        `milestone ${m.id} has both plannedDay and plannedAt; give one — plannedAt is the day, measured from the origin`,
        c.id,
      );
    if (m.plannedAt && t(m.plannedAt) < t(c.origin))
      ctx.error(path, `milestone ${m.id}: plannedAt is before the timetable origin`, c.id);
    if (m.actualAt && t(m.actualAt) < t(c.origin))
      ctx.error(path, `milestone ${m.id}: actualAt is before the timetable origin`, c.id);
    if (m.place) ctx.ref(path, c.id, m.place, ['place'], `milestone ${m.id} place`);
    checkCitations(ctx, path, c.id, m.sources, false, `milestone ${m.id} sources`);
  }
  checkCitations(ctx, path, c.id, c.sources, true);
  const slugs = new Set(c.sources.map((x) => x.source.split(':')[1] ?? x.source));
  for (const m of c.assumption.matchAll(/\[\^([^\]\s]+)\]/g)) {
    if (!slugs.has(m[1]!))
      ctx.error(path, `assumption footnote [^${m[1]}] is not one of the timetable's sources`, c.id);
  }
}

function checkTally(ctx: Ctx, s: PackState, path: string, c: Tally) {
  const range = s.pack.timeRange;
  if (!within(range, c.start.asOf))
    ctx.error(path, 'start.asOf is outside the pack timeRange', c.id);
  checkCitations(ctx, path, c.id, c.start.sources, false, 'start.sources');
  const ids = new Set<string>();
  let prev = -Infinity;
  for (const e of c.entries) {
    if (ids.has(e.id)) ctx.error(path, `duplicate entry id ${e.id}`, c.id);
    ids.add(e.id);
    const at = t(e.at);
    if (!(at >= prev)) ctx.error(path, `entry ${e.id} is earlier than the previous entry`, c.id);
    prev = at;
    if (!within(range, e.at))
      ctx.error(path, `entry ${e.id}: at is outside the pack timeRange`, c.id);
    checkIds(ctx, path, e.formations, c.id, ['formation'], `entry ${e.id} formations`);
    if (e.place) ctx.ref(path, c.id, e.place, ['place'], `entry ${e.id} place`);
    checkCitations(ctx, path, c.id, e.sources, false, `entry ${e.id} sources`);
  }
  for (const cmp of c.comparisons ?? []) {
    if (cmp.a < 0 || cmp.b < 0)
      ctx.error(path, `comparison ${cmp.id}: quantities must be >= 0`, c.id);
    checkCitations(ctx, path, c.id, cmp.sources, false, `comparison ${cmp.id} sources`);
  }
  checkCitations(ctx, path, c.id, c.sources, true);
  if (c.summary) {
    const slugs = new Set(c.sources.map((x) => x.source.split(':')[1] ?? x.source));
    for (const m of c.summary.matchAll(/\[\^([^\]\s]+)\]/g)) {
      if (!slugs.has(m[1]!))
        ctx.error(path, `summary footnote [^${m[1]}] is not one of the tally's sources`, c.id);
    }
  }
}

function checkSupply(ctx: Ctx, s: PackState, path: string, c: SupplyLine) {
  const army = ctx.ref(path, c.id, c.army, ['formation'], 'army');
  const railhead = ctx.ref(path, c.id, c.railhead, ['formation'], 'railhead');
  for (const [what, fe, id] of [
    ['army', army, c.army],
    ['railhead', railhead, c.railhead],
  ] as const) {
    if (fe && fe.pack !== s.dir) ctx.error(path, `${what} ${id} belongs to another pack`, c.id);
    if (fe && !s.routes.some((r) => r.formation === id && !r.branch))
      ctx.error(path, `${what} ${id} has no historical route to measure`, c.id);
  }
  checkCitations(ctx, path, c.id, c.sources, true);
  if (c.summary) {
    const slugs = new Set(c.sources.map((x) => x.source.split(':')[1] ?? x.source));
    for (const m of c.summary.matchAll(/\[\^([^\]\s]+)\]/g)) {
      if (!slugs.has(m[1]!))
        ctx.error(
          path,
          `summary footnote [^${m[1]}] is not one of the supply line's sources`,
          c.id,
        );
    }
  }
}

/** What is drawn on the map (sand-4ft.4): when, for whom, and where. */
function checkAnnotation(
  ctx: Ctx,
  s: PackState,
  path: string,
  a: MapAnnotation,
  sideIds: Set<string>,
) {
  const range = s.pack.timeRange;
  for (const key of ['from', 'to'] as const)
    if (a[key] && !within(range, a[key]))
      ctx.error(path, `${key} (${a[key]}) is outside the pack timeRange`, a.id);
  if (!(t(a.from ?? range.start) < t(a.to ?? range.end)))
    ctx.error(path, 'from must precede to', a.id);
  checkBranchRef(ctx, s, path, a.id, a.branch, true);
  if (a.focus && !s.battles.some((b) => b.id === a.focus))
    ctx.error(path, `focus ${a.focus} is not a battle in this pack`, a.id);
  if (a.side && !sideIds.has(a.side))
    ctx.error(path, `side "${a.side}" is not one of pack.sides`, a.id);
  const region = s.battles.find((b) => b.id === a.focus)?.region ?? s.pack.region;
  const points = a.kind === 'rangeRing' ? [a.center] : a.kind === 'corridor' ? a.polygon : a.path;
  if (!points.some((p) => boxContains(region, p)))
    ctx.error(path, `no part of it is inside the ${a.focus ? 'battle' : 'pack'} region`, a.id);
  checkCitations(ctx, path, a.id, a.sources, true);
}

function checkFootnotes(
  ctx: Ctx,
  path: string,
  id: string,
  text: string | undefined,
  sources: { source: string }[],
  what: string,
) {
  if (!text) return;
  const slugs = new Set(sources.map((x) => x.source.split(':')[1] ?? x.source));
  for (const m of text.matchAll(/\[\^([^\]\s]+)\]/g)) {
    if (!slugs.has(m[1]!))
      ctx.error(path, `${what} footnote [^${m[1]}] is not one of the entity's sources`, id);
  }
}

/**
 * Entity links in prose (sand-1l0.29): `[Joffre](person:joffre-joseph)` opens
 * a card, so a target that does not exist is a link the reader can click and
 * get nothing from.
 */
function checkProseLinks(
  ctx: Ctx,
  path: string,
  id: string,
  text: string | undefined,
  what: string,
) {
  if (!text) return;
  for (const target of entityLinksIn(text)) {
    if (!ctx.index.has(target)) ctx.error(path, `${what} link ${target} does not exist`, id);
    else ctx.noteShared(path, target);
  }
}

/**
 * A picture in the prose (ADR 0012). Markdown image syntax renders an <img>
 * with no caption, no credit and no colorized label — everything ADR 0007
 * requires — and it is the second picture a beat is not allowed. Pictures
 * arrive through the `media` slot, which renders all three.
 */
function checkNoInlineImage(ctx: Ctx, path: string, id: string, text: string, what: string) {
  if (/!\[[^\]]*\]\(/.test(text))
    ctx.error(
      path,
      `${what} embeds an image — a picture belongs in the media slot, which renders its caption and credit`,
      id,
    );
}

function checkCasualties(
  ctx: Ctx,
  s: PackState,
  path: string,
  c: CasualtyRecord,
  sideIds: Set<string>,
) {
  const range = s.pack.timeRange;
  checkRange(ctx, path, c.id, c.timeRange);
  if (!within(range, c.timeRange.start) || !within(range, c.timeRange.end))
    ctx.error(path, 'timeRange is outside the pack timeRange', c.id);
  if (c.battle) {
    const b = ctx.ref(path, c.id, c.battle, ['battle'], 'battle');
    if (b && b.pack !== s.dir) ctx.error(path, `battle ${c.battle} belongs to another pack`, c.id);
  }
  if (c.event) ctx.ref(path, c.id, c.event, ['event'], 'event');
  if (c.place) ctx.ref(path, c.id, c.place, ['place'], 'place');
  c.figures.forEach((f, i) => {
    if (!sideIds.has(f.side))
      ctx.error(path, `figures[${i}]: side ${f.side} is not a pack side`, c.id);
    checkCitations(ctx, path, c.id, f.sources, false, `figures[${i}] sources`);
  });
  checkLinks(ctx, path, c.id, c.links);
  checkCitations(ctx, path, c.id, c.sources, true);
  checkFootnotes(ctx, path, c.id, c.summary, c.sources, 'summary');
  checkFootnotes(ctx, path, c.id, c.historiography, c.sources, 'historiography');
}

/**
 * A contested point (ADR 0017). The schema already refuses a card with fewer
 * than two positions; what a schema cannot say is that the two must be
 * *different* positions and that each must be attributable — a card whose two
 * sides carry the same label, or the same holders, is one argument written
 * twice, which is rule 6 of `docs/sources.md` evaded rather than met.
 *
 * `unread` is not required, but a card that has one is making the pack's most
 * frequent honest admission — the volume that would settle it cannot be
 * opened from here — and it has to cite nothing, because "we have not read
 * it" needs no source.
 */
function checkHistoriography(ctx: Ctx, path: string, h: Historiography) {
  const labels = new Set<string>();
  const holders = new Set<string>();
  h.positions.forEach((p, i) => {
    const label = p.label.trim().toLowerCase();
    if (labels.has(label))
      ctx.error(path, `positions[${i}]: two positions are labelled "${p.label}"`, h.id);
    labels.add(label);
    const who = p.who.trim().toLowerCase();
    if (holders.has(who))
      ctx.error(
        path,
        `positions[${i}]: "${p.who}" is given as the holder of two positions — a dispute needs two sides, not one side twice`,
        h.id,
      );
    holders.add(who);
    checkFootnotes(ctx, path, h.id, p.summary, h.sources, `positions[${i}].summary`);
    checkProseLinks(ctx, path, h.id, p.summary, `positions[${i}].summary`);
  });
  for (const [what, text] of [
    ['question', h.question],
    ['settled', h.settled],
    ['unread', h.unread],
  ] as const) {
    checkFootnotes(ctx, path, h.id, text, h.sources, what);
    checkProseLinks(ctx, path, h.id, text, what);
  }
  checkLinks(ctx, path, h.id, h.links);
  checkCitations(ctx, path, h.id, h.sources, true);
}

function checkVignette(ctx: Ctx, s: PackState, path: string, v: Vignette) {
  if (!within(s.pack.timeRange, v.at)) ctx.error(path, 'at is outside the pack timeRange', v.id);
  checkBranchRef(ctx, s, path, v.id, v.branch, true);
  if (v.place) ctx.ref(path, v.id, v.place, ['place'], 'place');
  checkIds(ctx, path, v.people, v.id, ['person'], 'people');
  checkLinks(ctx, path, v.id, v.links);
  checkCitations(ctx, path, v.id, v.sources, true);
  checkFootnotes(ctx, path, v.id, v.text, v.sources, 'text');
  checkProseLinks(ctx, path, v.id, v.text, 'text');
}

/**
 * The opening sequence (sand-1l0.26). The premise is authored content, so the
 * claim it rests on must resolve and its footnotes must cite the opening's own
 * sources — a headline number with nothing behind it is the one thing this
 * screen must not do. The camera, if given, is checked against the pack region
 * the same way any other camera is.
 */
function checkOpening(ctx: Ctx, path: string, pack: PackT) {
  const o = pack.opening;
  if (!o) return;
  const CARD_KINDS: Kind[] = [
    'tech',
    'science',
    'document',
    'decision',
    'clock',
    'tally',
    'supply',
    'casualties',
    'vignette',
    'link',
    'person',
  ];
  if (o.claim) ctx.ref(path, pack.id, o.claim.card, CARD_KINDS, 'opening.claim.card');
  if (o.chain) {
    if (o.chain.card) ctx.ref(path, pack.id, o.chain.card, CARD_KINDS, 'opening.chain.card');
    // The backstory's map identity: a chapter or zoom-in the camera can go to.
    if (o.chain.focus) ctx.ref(path, pack.id, o.chain.focus, ['battle'], 'opening.chain.focus');
    if (!o.chain.card && !o.chain.focus)
      ctx.warn(path, 'opening.chain has neither card nor focus, so it does nothing', pack.id);
  }
  checkCitations(ctx, path, pack.id, o.sources, false, 'opening.sources');
  checkFootnotes(ctx, path, pack.id, o.lede, o.sources ?? [], 'opening.lede');
  if (o.camera && !boxContains(pack.region, o.camera.center))
    ctx.warn(path, 'opening.camera.center is outside the pack region', pack.id);
}

/**
 * A guided tour (sand-1l0.14). Each step is a complete view: its clock instant
 * must sit inside the range the step will actually be shown on — the pack's,
 * or the battle's when the step names a `focus` — and every id it opens must
 * resolve. Steps that run backwards in time are legal (a tour may compare a
 * branch with history) but warned about, since it is usually a typo.
 */
function checkTour(ctx: Ctx, s: PackState, path: string, tr: Tour) {
  const CARD_KINDS: Kind[] = [
    'tech',
    'science',
    'document',
    'decision',
    'clock',
    'tally',
    'supply',
    'casualties',
    'vignette',
    'link',
    'person',
  ];
  const seen = new Set<string>();
  let previous: string | undefined;
  tr.steps.forEach((step, i) => {
    const where = `steps[${i}] (${step.id})`;
    if (seen.has(step.id)) ctx.error(path, `${where}: duplicate step id`, tr.id);
    seen.add(step.id);
    let range = s.pack.timeRange;
    if (step.focus) {
      const b = ctx.ref(path, tr.id, step.focus, ['battle'], `${where}: focus`);
      if (b && b.pack !== s.dir)
        ctx.error(path, `${where}: focus ${step.focus} belongs to another pack`, tr.id);
      const battle = s.battles.find((x) => x.id === step.focus);
      if (battle) range = battle.timeRange;
    }
    const scope = step.focus ? `the battle's timeRange` : `the pack timeRange`;
    if (!within(range, step.at)) ctx.error(path, `${where}: at is outside ${scope}`, tr.id);
    if (step.playUntil) {
      if (!(t(step.at) < t(step.playUntil)))
        ctx.error(path, `${where}: playUntil must be after at`, tr.id);
      if (!within(range, step.playUntil))
        ctx.error(path, `${where}: playUntil is outside ${scope}`, tr.id);
    }
    checkBranchRef(ctx, s, path, tr.id, step.branch, true);
    if (step.card) ctx.ref(path, tr.id, step.card, CARD_KINDS, `${where}: card`);
    if (step.narrationCue)
      checkVoiceRef(ctx, path, tr.id, step.narrationCue, `${where}: narrationCue`);
    checkFootnotes(ctx, path, tr.id, step.narration, tr.sources, `${where} narration`);
    if (previous && t(step.at) < t(previous))
      ctx.warn(path, `${where}: at runs backwards from the previous step`, tr.id);
    previous = step.at;
  });
  checkFootnotes(ctx, path, tr.id, tr.summary, tr.sources, 'summary');
  checkCitations(ctx, path, tr.id, tr.sources, true);
}

const CONSEQUENCE_PREFIX = 'consequence:';

function checkLinksCollection(ctx: Ctx, path: string, links: CausalLink[]) {
  const outgoing = new Map<string, string[]>();
  for (const l of links) {
    const list = outgoing.get(l.from);
    if (list) list.push(l.to);
    else outgoing.set(l.from, [l.to]);
  }
  const reachableConsequences = new Set<string>();
  const queue = links.map((l) => l.from).filter((id) => !id.startsWith(CONSEQUENCE_PREFIX));
  const visited = new Set<string>(queue);
  while (queue.length > 0) {
    const cur = queue.pop()!;
    for (const next of outgoing.get(cur) ?? []) {
      if (next.startsWith(CONSEQUENCE_PREFIX)) reachableConsequences.add(next);
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  const consequenceLabels = new Map<string, string>();
  const checkConsequenceLabel = (
    l: CausalLink,
    id: string,
    label: string | undefined,
    field: 'fromLabel' | 'toLabel',
  ) => {
    if (!label) {
      ctx.error(path, `consequence endpoint ${id} requires ${field}`, l.id);
      return;
    }
    const prev = consequenceLabels.get(id);
    if (prev === undefined) consequenceLabels.set(id, label);
    else if (prev !== label)
      ctx.error(
        path,
        `consequence endpoint ${id} has conflicting labels ("${prev}" vs "${label}")`,
        l.id,
      );
  };
  for (const l of links) checkLink(ctx, path, l, reachableConsequences, checkConsequenceLabel);
}

function checkLink(
  ctx: Ctx,
  path: string,
  l: CausalLink,
  consequenceTargets: ReadonlySet<string>,
  checkConsequenceLabel: (
    l: CausalLink,
    id: string,
    label: string | undefined,
    field: 'fromLabel' | 'toLabel',
  ) => void,
) {
  const any: Kind[] = [
    'pack',
    'branch',
    'formation',
    'event',
    'battle',
    'decision',
    'tech',
    'science',
    'document',
    'casualties',
    'vignette',
    'beat',
    'person',
    'place',
  ];
  if (l.from.startsWith(CONSEQUENCE_PREFIX)) {
    checkConsequenceLabel(l, l.from, l.fromLabel, 'fromLabel');
    if (!consequenceTargets.has(l.from)) {
      ctx.error(
        path,
        `from ${l.from} is a consequence endpoint that is never reached as a link target in this pack`,
        l.id,
      );
    }
  } else {
    ctx.ref(path, l.id, l.from, any, 'from');
  }
  if (l.to.startsWith(CONSEQUENCE_PREFIX)) {
    checkConsequenceLabel(l, l.to, l.toLabel, 'toLabel');
  } else {
    ctx.ref(path, l.id, l.to, any, 'to');
  }
  if (l.from === l.to) ctx.error(path, 'from and to are the same entity', l.id);
  checkCitations(ctx, path, l.id, l.evidence, true, 'evidence');
}

/**
 * A beat's schematic must be there and must be a drawing, not a stray file.
 * The SVG is inlined into the page (sand-1l0.33), so it inherits the theme
 * tokens — and so anything in it runs: a <script> or an event handler in
 * content is a hole, and the validator is where that is caught, not review.
 */
function checkDiagram(
  ctx: Ctx,
  s: PackState,
  path: string,
  id: string,
  diagram: { file: string; caption: string; alt: string },
) {
  const svg = s.diagrams.get(diagram.file);
  if (svg === undefined) {
    ctx.error(path, `diagram.file "${diagram.file}.svg" is not in the pack's diagrams/`, id);
    return;
  }
  if (!/<svg[\s>]/i.test(svg)) {
    ctx.error(path, `diagrams/${diagram.file}.svg has no <svg> element`, id);
  }
  if (/<script[\s>]/i.test(svg) || /\son[a-z]+\s*=/i.test(svg)) {
    ctx.error(
      path,
      `diagrams/${diagram.file}.svg carries a script or an inline event handler; a schematic is a drawing`,
      id,
    );
  }
  if (!/viewBox=/i.test(svg)) {
    ctx.warn(path, `diagrams/${diagram.file}.svg has no viewBox, so it will not scale`, id);
  }
}

/**
 * Commander tracks (sand-1l0.27). A track says where a man — or the
 * headquarters he commanded from — was, so the checks are the route checks
 * plus the one rule that keeps the two kinds honest: a person has at most one
 * `hq` track, because he cannot command from two places at once, while he may
 * have as many documented journeys as the sources record.
 */
function checkTracks(ctx: Ctx, s: PackState, path: string, range: TimeRange, sideIds: Set<string>) {
  const hqOf = new Map<string, string>();
  for (const tk of s.tracks) {
    ctx.ref(path, tk.id, tk.person, ['person'], 'person');
    if (tk.side && !sideIds.has(tk.side)) ctx.error(path, `unknown side ${tk.side}`, tk.id);
    if (tk.kind === 'hq' && !tk.post)
      ctx.error(path, 'an hq track must name the post it commanded from', tk.id);
    if (tk.kind === 'journey' && tk.post)
      ctx.warn(path, 'a journey is the man, not a headquarters; drop `post`', tk.id);
    if (tk.kind === 'hq') {
      const seen = hqOf.get(tk.person);
      if (seen)
        ctx.error(
          path,
          `${tk.person} already has an hq track (${seen}); a commander runs one headquarters at a time — split the posts by time in a single track, or make this a journey`,
          tk.id,
        );
      else hqOf.set(tk.person, tk.id);
    }
    let prev = -Infinity;
    tk.waypoints.forEach((w, i) => {
      const at = t(w[2]);
      if (!(at > prev))
        ctx.error(path, `waypoints[${i}] is not later than the previous waypoint`, tk.id);
      prev = at;
      if (!within(range, w[2]))
        ctx.error(path, `waypoints[${i}] (${w[2]}) is outside the pack timeRange`, tk.id);
    });
    // A commander travelled by car or by train, and a headquarters moves the
    // same way; an unmarked track is read as road travel, never as a march.
    const mode = tk.mode ?? 'motor';
    for (const f of paceFindings(tk.waypoints, mode, tk.confidence, s.pack.pace))
      ctx[f.level === 'error' ? 'error' : 'warn'](path, paceMessage(f, mode), tk.id);
    checkCitations(ctx, path, tk.id, tk.sources, true);
  }
}

/**
 * A beat's inline footnotes `[^slug]` must be among its own citations. The
 * message spells the shape out because what goes in the brackets is the
 * source's slug, not the full `source:` id — the mistake every author makes
 * once. The generic `checkFootnotes` says the same thing less helpfully; a
 * beat is where prose and citations meet often enough to earn its own wording.
 */
function checkBeatFootnotes(ctx: Ctx, b: NarrativeBeat) {
  const slugs = new Set(b.sources.map((c) => c.source.split(':')[1]));
  for (const label of footnoteLabels(b.body)) {
    if (!slugs.has(label))
      ctx.error(
        b.file,
        `footnote [^${label}] is not one of this beat's sources (use the source slug, e.g. [^herwig-2009])`,
        b.id,
      );
  }
}

/**
 * One beat on its own: it sits inside a time range, everything it names
 * resolves, and its prose stays within what a dossier page can render.
 * `asides` is the chapters drawn on their own strip, so a beat that focuses on
 * one is measured against that strip.
 */
function checkBeat(ctx: Ctx, s: PackState, b: NarrativeBeat, asides: Map<string, Battle>) {
  const path = b.file;
  checkRange(ctx, path, b.id, { start: b.from, end: b.to }, 'from/to');
  const aside = b.focus ? asides.get(b.focus) : undefined;
  const range = aside?.timeRange ?? s.pack.timeRange;
  if (!within(range, b.from) || !within(range, b.to))
    ctx.error(
      path,
      `beat from/to is outside the ${aside ? `timeRange of ${aside.id}` : 'pack timeRange'}`,
      b.id,
    );
  checkBranchRef(ctx, s, path, b.id, b.branch, true);
  if (b.focus) {
    const f = ctx.ref(path, b.id, b.focus, ['battle'], 'focus');
    if (f && f.pack !== s.dir) ctx.error(path, `focus ${b.focus} belongs to another pack`, b.id);
  }
  const theatre = s.battles.find((x) => x.id === b.focus)?.region ?? s.pack.region;
  if (b.camera && !boxContains(theatre, b.camera.center))
    ctx.warn(
      path,
      `camera.center is outside the ${b.focus ? `region of ${b.focus}` : 'pack region'}`,
      b.id,
    );
  if (b.media) ctx.ref(path, b.id, b.media, ['media'], 'media');
  if (b.narration) checkVoiceRef(ctx, path, b.id, b.narration, 'narration');
  checkMapCues(ctx, s, b, theatre);
  if (b.diagram) checkDiagram(ctx, s, path, b.id, b.diagram);
  checkLinks(ctx, path, b.id, b.links);
  checkCitations(ctx, path, b.id, b.sources, true);
  checkProseLinks(ctx, path, b.id, b.body, 'body');
  checkNoInlineImage(ctx, path, b.id, b.body, 'body');
  checkBeatFootnotes(ctx, b);
}

/** What the map can ring. */
const ON_THE_MAP: Kind[] = ['formation', 'person', 'place', 'battle', 'event'];

/**
 * A beat's map cues are timed against its recording, so they need one, run in
 * order and fall inside it; and each points at something that beat's map can
 * show. Errors all: a cue that misses is a map that moves for no reason.
 */
function checkMapCues(ctx: Ctx, s: PackState, b: NarrativeBeat, theatre: PackT['region']) {
  if (!b.mapCues) return;
  const bad = (message: string) => ctx.error(b.file, message, b.id);
  if (!b.narration) bad('mapCues need a narration to be timed against');
  const duration = ctx.cueDurations.get(b.narration ?? '') ?? Infinity;
  let last = -1;
  b.mapCues.forEach((cue, i) => {
    const where = `mapCues[${i}]`;
    if (cue.atSec <= last) bad(`${where}: atSec ${cue.atSec} is not after the cue before it`);
    last = cue.atSec;
    if (cue.atSec >= duration)
      bad(`${where}: atSec ${cue.atSec} is past the end of the recording, at ${duration} s`);
    if (cue.camera && !boxContains(theatre, cue.camera.center))
      bad(`${where}: camera.center is outside the region of the beat's map`);
    if (cue.highlight) ctx.ref(b.file, b.id, cue.highlight, ON_THE_MAP, `${where}: highlight`);
    if (!cue.annotationId) return;
    const note = s.pack.annotations?.find((a) => a.id === cue.annotationId);
    if (!note) bad(`${where}: annotationId ${cue.annotationId} is not one of this pack's`);
    else if (
      (note.focus && note.focus !== b.focus) ||
      (note.branch && note.branch !== (b.branch ?? s.pack.defaultBranch))
    )
      bad(`${where}: annotation ${note.id} belongs to another zoom-in or branch`);
  });
}

/** Beats a reader sees together, in time order, must not run into each other. */
function checkNoOverlap(ctx: Ctx, beats: NarrativeBeat[], branchId: string, focus: string) {
  const sorted = [...beats].sort((a, b) => t(a.from) - t(b.from));
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (t(cur.from) < t(prev.to)) {
      ctx.error(
        cur.file,
        `overlaps ${prev.id} (${prev.file}) in branch ${branchId}${focus ? ` / focus ${focus}` : ''}: beats visible together must not overlap in time`,
        cur.id,
      );
    }
  }
}

/**
 * Coverage. What a reader sees at one moment is one branch — the shared beats
 * plus that branch's own — on one strip, so overlap is checked per branch and
 * per focus, and a branch with nothing to read at all is worth saying out loud
 * once the pack is past `seed`.
 */
function checkBeatCoverage(ctx: Ctx, s: PackState) {
  for (const branch of s.pack.branches) {
    const visible = s.beats.filter((b) => !b.branch || b.branch === branch.id);
    const byFocus = new Map<string, NarrativeBeat[]>();
    for (const b of visible) {
      const key = b.focus ?? '';
      byFocus.set(key, [...(byFocus.get(key) ?? []), b]);
    }
    for (const [focus, beats] of byFocus) checkNoOverlap(ctx, beats, branch.id, focus);
    if (visible.length === 0 && s.pack.status !== 'seed')
      ctx.warn(`eras/${s.dir}/pack.json`, `branch ${branch.id} has no narrative beats`, branch.id);
  }
}

function checkBeats(ctx: Ctx, s: PackState) {
  // A chapter with `window: "outside"` is drawn on its own strip, so its beats
  // are checked against that strip and not against the campaign's (ADR 0015).
  const asides = new Map(s.battles.filter((b) => b.window === 'outside').map((b) => [b.id, b]));
  for (const b of s.beats) checkBeat(ctx, s, b, asides);
  checkBeatCoverage(ctx, s);
}

function checkMedia(ctx: Ctx, m: MediaT, path: string) {
  const flagged = [m.original.licence, m.colorization?.status, m.colorization?.licence, m.$comment]
    .filter((x): x is string => typeof x === 'string')
    .join(' ');
  if (/\b(BLOCKED|UNVERIFIED|UNKNOWN|HOLD)\b/i.test(flagged))
    ctx.error(
      path,
      'manifest is flagged BLOCKED/UNVERIFIED/UNKNOWN/HOLD — resolve before merging',
      m.id,
    );
  if (!m.original.archive && !m.original.archive_url)
    ctx.error(path, 'no archive record (original.archive or original.archive_url)', m.id);
  if (m.colorized) {
    if (!/colori[sz]ed/i.test(m.caption))
      ctx.error(path, 'colorized=true but the caption does not say so', m.id);
    if (!m.colorization) ctx.error(path, 'colorized=true needs a colorization block', m.id);
  }
  if (/^Bundesarchiv/.test(m.original.archive ?? '') && !/Bundesarchiv, Bild/.test(m.credit))
    ctx.error(
      path,
      "Bundesarchiv image without the required 'Bundesarchiv, Bild …' credit string",
      m.id,
    );
  if (m.review) {
    if (!m.confidence) ctx.error(path, 'review requires a top-level confidence rating', m.id);
    if (m.colorized && m.review.checks.colorization === 'not_applicable')
      ctx.error(
        path,
        'colorized=true cannot have review.checks.colorization="not_applicable"',
        m.id,
      );
    if (!m.colorized && m.review.checks.colorization !== 'not_applicable')
      ctx.error(
        path,
        'uncolorized image must have review.checks.colorization="not_applicable"',
        m.id,
      );
    if (
      m.confidence === 'high' &&
      Object.values(m.review.checks).some((v) => v === 'low' || v === 'contested')
    )
      ctx.error(
        path,
        'confidence cannot be "high" when a review check is "low" or "contested"',
        m.id,
      );
  }
  if ((m.confidence === 'low' || m.confidence === 'contested') && !m.review?.notes && !m.notes)
    ctx.error(
      path,
      'low or contested confidence requires review.notes or notes explaining the caveat',
      m.id,
    );
  if (m.cameraBearing !== undefined && !m.cameraLocation)
    ctx.error(path, 'cameraBearing requires cameraLocation', m.id);
  if (m.cameraLocation && !m.cameraBasis)
    ctx.error(path, 'cameraLocation requires cameraBasis ("verified" or "estimated")', m.id);
  if (m.cameraBasis && !m.cameraLocation)
    ctx.error(path, 'cameraBasis requires cameraLocation', m.id);
  if (m.cameraLocation && !m.review?.frameChecked)
    ctx.error(
      path,
      'cameraLocation requires review.frameChecked: true (visually inspect the frame before placing a map pin)',
      m.id,
    );
  if (m.cameraBasis === 'estimated' && !m.notes && !m.review?.notes)
    ctx.error(
      path,
      'estimated cameraBasis requires notes explaining how the viewpoint was inferred',
      m.id,
    );
  // Provisional manifests predate the person registry: a dangling `person` is
  // still a warning until sand-y0u.2 formalizes the Media entity.
  if (m.person) ctx.ref(path, m.id, m.person, ['person'], 'person', 'warning');
  // `used_by` is an author's note of intent (ADR 0014) — nothing renders from
  // it — but it is also the one place a picture can claim a beat from outside,
  // which is what ADR 0012's one-picture-per-beat rule polices. That rule only
  // bites on ids that really are beats, so a stale entry hides a genuine
  // double-claim until the day someone recreates the id. An id that does not
  // resolve is therefore a mistake, not a backlog item: fix it, or drop it and
  // put the intention in `notes`, where prose cannot rot into a false claim.
  for (const u of m.used_by ?? []) {
    if (!ctx.index.has(u))
      ctx.error(
        path,
        `used_by ${u} does not exist — fix the reference, or drop it and record the intention in notes`,
        m.id,
      );
  }
  for (const problem of mediaProseProblems(m, path))
    ctx.error(problem.path, `${problem.field}: ${problem.finding.message}`, problem.id);
}

/**
 * One picture per beat (ADR 0012). The schema gives a beat a single `media`
 * id, so the only way a second photograph can reach one is a manifest naming
 * it as a placement — which is how a dossier becomes a slideshow, one
 * reasonable addition at a time. Only claims on ids that really are beats
 * count; `used_by` is also where an author records intentions for cards and
 * battles that do not exist yet.
 */
function checkOnePicturePerBeat(ctx: Ctx, media: MediaT[]) {
  const claims = new Map<string, string[]>();
  for (const m of media) {
    for (const u of m.used_by ?? []) {
      if (ctx.index.get(u)?.kind !== 'beat') continue;
      claims.set(u, [...(claims.get(u) ?? []), m.id]);
    }
  }
  for (const [beat, ids] of claims) {
    if (ids.length < 2) continue;
    ctx.error(
      ctx.index.get(beat)!.path,
      `${ids.length} images claim this beat as a placement (${ids.join(', ')}) — a beat has one hero image`,
      beat,
    );
  }
}

function checkShared(ctx: Ctx, shared: ParsedContent['shared'], raw: RawContent) {
  // Each entity has a file of its own (ADR 0022), and the index already knows
  // which — so a problem names the file an author would open to fix it rather
  // than the registry it belongs to.
  const p = (id: string, dir: SharedRegistryDir) =>
    ctx.index.get(id)?.path ?? `shared/${dir}/${registryFileName(id) ?? id}`;
  for (const person of shared.people) {
    const path = p(person.id, 'people');
    checkIds(ctx, path, person.media, person.id, ['media'], 'media');
    checkCitations(ctx, path, person.id, person.sources, false);
    if (person.born && person.died && t(person.born) > t(person.died))
      ctx.error(path, 'born is after died', person.id);
  }
  for (const problem of sharedPeopleProseProblems(shared.people, (id) => p(id, 'people')))
    ctx.error(problem.path, `${problem.field}: ${problem.finding.message}`, problem.id);
  for (const place of shared.places)
    checkCitations(ctx, p(place.id, 'places'), place.id, place.sources, false);
  raw.shared.media.forEach((f, i) => {
    const m = shared.media[i];
    if (m) checkMedia(ctx, m, f.path);
  });
  checkOnePicturePerBeat(ctx, shared.media);
  checkRegistryIsUsed(ctx, shared.sources, (s) => p(s.id, 'sources'));
  (raw.shared.audio ?? []).forEach((f, i) => {
    const c = shared.audio[i];
    if (c) checkCue(ctx, c, f.path);
  });
}

/**
 * A work in the registry that nothing cites (sand-shn.5).
 *
 * The bibliography is generated from the pack's own citations and lists only
 * the works it uses, so an entry nothing cites is invisible to every reader —
 * it is not a quiet extra on a list, it is a row of metadata nobody will ever
 * see. A warning rather than an error, because a registry entry legitimately
 * lands one PR ahead of the content that cites it; a warning that stays is a
 * work that was added and then not used.
 */
function checkRegistryIsUsed(ctx: Ctx, sources: Source[], path: (s: Source) => string) {
  for (const s of sources) {
    if (ctx.cited.has(s.id)) continue;
    ctx.warn(
      path(s),
      'nothing cites this source, so it appears in no bibliography — cite it or drop it (docs/sources.md)',
      s.id,
    );
  }
}

function checkScore(ctx: Ctx, s: PackState, path: string) {
  const entries = s.score;
  if (!entries.length) return;
  let opening = 0;
  entries.forEach((e, i) => {
    const where = `score[${i}]`;
    if (e.cue) {
      ctx.ref(path, s.pack.id, e.cue, ['cue'], `${where}: cue`);
      const role = ctx.cueRoles.get(e.cue);
      if (role === 'narration' || role === 'archival')
        ctx.error(path, `${where}: cue ${e.cue} is ${role}, which the score cannot play`);
    }
    if (e.focus) ctx.ref(path, s.pack.id, e.focus, ['battle'], `${where}: focus`);
    if (e.branch) checkBranchRef(ctx, s, path, s.pack.id, e.branch, true);
    if (e.from && e.to) {
      if (!within(s.pack.timeRange, e.from))
        ctx.error(path, `${where}: from is outside the pack timeRange`);
      if (!within(s.pack.timeRange, e.to))
        ctx.error(path, `${where}: to is outside the pack timeRange`);
    }
    if (e.opening) opening += 1;
  });
  if (opening > 1) ctx.error(path, 'more than one entry claims the opening sequence');
  if (entries.filter((e) => e.vignette).length > 1)
    ctx.error(path, 'more than one entry names the vignette bed');
  // A campaign moment with nothing to play is not an error — the score may be
  // deliberately sparse — but a pack whose score never covers the start is
  // almost certainly a mistake in authoring rather than a choice.
  const start = s.pack.timeRange.start;
  const covered = entries.some(
    (e) => e.from && e.to && within({ start: e.from, end: e.to }, start),
  );
  if (!covered && entries.some((e) => e.from))
    ctx.warn(path, 'no score entry covers the start of the campaign');
}

/**
 * A beat or tour step may only be read aloud by a cue recorded as narration,
 * and a document only heard in a recording from its own time.
 */
function checkVoiceRef(
  ctx: Ctx,
  path: string,
  owner: string,
  id: string,
  what: string,
  expected: 'narration' | 'archival' = 'narration',
) {
  if (!ctx.ref(path, owner, id, ['cue'], what)) return;
  const role = ctx.cueRoles.get(id);
  if (role !== expected)
    ctx.error(path, `${what} ${id} has role "${role}", expected "${expected}"`, owner);
}

/** The recordings an era wants spliced into its narration (`sand-4ft.9`). */
function checkArchivalSplices(ctx: Ctx, file: RawFile | undefined, dir: string) {
  if (!file) return;
  const splices = parseWith(ctx, ArchivalSplice.array(), file, ARCHIVAL_AUDIO_FILE) ?? [];
  const seen = new Set<string>();
  for (const s of splices) {
    if (seen.has(s.id)) ctx.error(file.path, `${s.id} is listed twice`, s.id);
    seen.add(s.id);
    const beat = ctx.ref(file.path, s.id, s.beatId, ['beat'], 'beatId');
    if (beat && beat.pack !== dir)
      ctx.error(file.path, `beatId ${s.beatId} is not in this pack`, s.id);
    for (const problem of provenanceProblems(s)) ctx.error(file.path, problem, s.id);
  }
}

/**
 * Whether `provenance.voice` says anything: not blank, not punctuation, not a
 * stock non-answer. The flag words checkCue looks for are refused there.
 */
const namesAVoice = (voice = '') =>
  /\p{L}/u.test(voice) && !/^\W*(n\W?a|none|tba|tbc|placeholder)\W*$/i.test(voice);

function checkCue(ctx: Ctx, c: CueT, path: string) {
  // The same bar the imagery policy sets: a manifest still carrying a
  // placeholder is not ready to ship, whoever or whatever made the sound.
  const flagged = [c.provenance.licence, c.provenance.tool, c.provenance.voice, c.$comment]
    .filter((x): x is string => typeof x === 'string')
    .join(' ');
  if (/\b(BLOCKED|UNVERIFIED|UNKNOWN|HOLD|TODO|TBD)\b/i.test(flagged))
    ctx.error(
      path,
      'cue is flagged BLOCKED/UNVERIFIED/UNKNOWN/HOLD/TODO — resolve before merging',
      c.id,
    );
  // A generated cue without its prompt cannot be regenerated or defended.
  if (/suno|udio|generated|ai/i.test(c.provenance.tool) && !c.provenance.prompt)
    ctx.warn(path, 'generated audio without provenance.prompt — record what produced it', c.id);
  if (c.role === 'bed' && (c.mixDb === undefined || c.mixDb >= 0))
    ctx.warn(path, 'a bed should carry a negative mixDb so it sits under the cue it joins', c.id);
  for (const problem of cueProblems(c)) ctx.error(path, problem, c.id);
  if (c.role === 'narration') {
    if (c.loop) ctx.error(path, 'narration must not loop', c.id);
    // Whose voice it is, and on whose consent, is what a listener is owed.
    if (!namesAVoice(c.provenance.voice))
      ctx.error(path, 'narration needs provenance.voice — whose voice, read or cloned', c.id);
  }
  // Softer than the media rule above, deliberately: no audio invariant depends
  // on a cue's `used_by` the way one picture per beat depends on media's, and
  // the cue registry is still being built. Promote it when it has one.
  for (const u of c.used_by ?? [])
    if (!ctx.index.has(u)) ctx.warn(path, `used_by ${u} does not exist yet`, c.id);
  for (const problem of cueProseProblems(c, path))
    ctx.error(problem.path, `${problem.field}: ${problem.finding.message}`, problem.id);
}

function checkThread(ctx: Ctx, path: string, th: ThreadT) {
  for (const step of th.steps) {
    const pk = ctx.ref(path, th.id, step.pack, ['pack'], 'step.pack');
    if (step.beat) {
      const be = ctx.ref(path, th.id, step.beat, ['beat'], 'step.beat');
      if (be && pk && be.pack !== pk.pack)
        ctx.error(path, `step.beat ${step.beat} is not in pack ${step.pack}`, th.id);
    }
    if (step.branch) {
      const br = ctx.ref(path, th.id, step.branch, ['branch'], 'step.branch');
      if (br && pk && br.pack !== pk.pack)
        ctx.error(path, `step.branch ${step.branch} is not in pack ${step.pack}`, th.id);
    }
    if (!step.beat && !step.at)
      ctx.warn(path, 'step has neither beat nor at; it will open the pack at its start', th.id);
  }
  checkCitations(ctx, path, th.id, th.sources, false);
  for (const problem of threadProseProblems(th, path))
    ctx.error(problem.path, `${problem.field}: ${problem.finding.message}`, problem.id);
}

// -------------------------------------------------------------- quotations

/**
 * Every string an entity carries, joined — the haystack a receipt's quotation
 * is looked for in.
 *
 * Deliberately indiscriminate. A quotation can sit in a document's `excerpt`,
 * a card's `body`, a vignette's `text`, a historiography position's `summary`
 * or — as the 1941 pack does throughout, because its page markers would not
 * repeat — inside a citation's `note`. Enumerating those fields per family
 * would be twenty branches of plumbing that goes stale the next time the
 * content model grows a prose field, and the check this feeds only asks
 * whether the receipt still points at content that carries its words.
 */
function stringLeaves(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringLeaves(v, out);
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) stringLeaves(v, out);
  return out;
}

/**
 * The text of every entity a receipt could name, keyed by id: the raw JSON
 * object for anything in a collection file, and the whole Markdown file for a
 * beat. Built from `raw` rather than from the parsed entities so that it
 * covers every family without naming any of them.
 */
function quotableText(raw: RawContent, packs: PackState[]): Map<string, string> {
  const text = new Map<string, string>();
  const add = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const id = (value as { id?: unknown }).id;
    if (typeof id === 'string') text.set(id, stringLeaves(value).join('\n'));
  };
  const addFile = (f: RawFile | undefined) => {
    if (!f) return;
    if (Array.isArray(f.data)) for (const item of f.data) add(item);
    else add(f.data);
  };
  for (const p of raw.packs) {
    addFile(p.pack);
    for (const f of Object.values(p.collections)) addFile(f);
  }
  for (const dir of SHARED_REGISTRY_DIRS) for (const f of raw.shared.registries[dir]) addFile(f);
  for (const f of [...raw.shared.media, ...raw.shared.audio, ...raw.threads]) addFile(f);
  for (const s of packs) for (const b of s.beats) text.set(b.id, `${b.title}\n${b.body}`);
  return text;
}

/**
 * One receipt's internal rules (ADR 0021).
 *
 * The containment check is the whole mechanism: a receipt that cannot show its
 * quotation inside the text it says it retrieved is an assertion, and an
 * assertion is what this exists to replace. Everything else here is the two
 * incidents of 2026-08-27 written as rules — name the copy you opened, and do
 * not carry a page off a retrieval that would not repeat itself.
 */
function checkReceipt(ctx: Ctx, path: string, r: ReceiptT, text: Map<string, string>) {
  ctx.ref(path, r.id, r.source, ['source'], 'source');

  if (r.how === 'fetch' && !r.url)
    ctx.error(path, 'how: "fetch" needs the url that was fetched', r.id);
  if (r.how === 'read' && !r.copy)
    ctx.error(
      path,
      'how: "read" needs `copy` — which copy was opened, named closely enough that somebody ' +
        'else could find the same one. A read receipt is an attestation and nothing can re-run it',
      r.id,
    );

  const missing = missingFragment(r.quote, r.context);
  if (missing !== undefined)
    ctx.error(
      path,
      `context does not contain the quotation — "${missing}" is not in the retrieved text. ` +
        'The context is the receipt: paste back what the source actually returned, with the ' +
        'quotation inside it (ADR 0021)',
      r.id,
    );

  if (r.repeat === 'differed') {
    if (!r.note)
      ctx.error(path, 'repeat: "differed" needs a note saying what differed between fetches', r.id);
    if (r.pages)
      ctx.error(
        path,
        'repeat: "differed" and a page number cannot both be true. A locator taken from a ' +
          'retrieval that would not repeat itself is not a locator — quote the sentence and ' +
          'give the chapter instead, the way the 1941 pack does (docs/sources.md §3)',
        r.id,
      );
  }

  for (const id of r.usedIn) {
    const entry = ctx.index.get(id);
    if (!entry) {
      ctx.error(path, `usedIn ${id} does not exist`, r.id);
      continue;
    }
    const body = text.get(id);
    if (body === undefined) continue;
    const gone = missingFragment(r.quote, body);
    if (gone !== undefined)
      ctx.error(
        path,
        `usedIn ${id} no longer carries this quotation — "${gone}" is not in it. Either the ` +
          'content was edited away from the receipt, or the receipt names the wrong entity',
        r.id,
      );
  }
}

/**
 * The gate, and it is deliberately one field wide (ADR 0021).
 *
 * `Document.excerpt` is the only place in the content model whose *definition*
 * is a quotation — "the real text, in the original language where we have it".
 * Everywhere else, telling a quotation from a term of art is a judgement no
 * regular expression makes: the corpus holds some seven hundred quoted spans
 * of four words or more, most of them genuine quotations inside `sources[]
 * .note`, and among them "race to the sea", "Public domain" and the titles of
 * nine music cues. A gate that fired on all of them would be noise, and noise
 * is how a gate stops being read.
 *
 * A translation is not gated. Where the pack made the translation itself —
 * 1917 does, and says so in the field — there is no source text to retrieve;
 * where it is quoted from a published edition, write it a second receipt.
 */
function checkDocumentReceipts(
  ctx: Ctx,
  packs: PackState[],
  byUsedIn: Map<string, ReceiptT[]>,
  backlog: Set<string>,
) {
  for (const s of packs) {
    const path = s.files['documents.json'] ?? `eras/${s.dir}/documents.json`;
    for (const d of s.documents) {
      const covering = byUsedIn.get(d.id) ?? [];
      if (covering.length === 0) {
        if (backlog.has(d.id)) continue;
        ctx.error(
          path,
          'the excerpt is a quotation and needs a verification receipt: add one to ' +
            'content/receipts/ naming this id in `usedIn` (ADR 0021, docs/authoring.md §8). ' +
            'If the work cannot be opened from here, cite it without quoting it — the answer ' +
            'to an unreadable source is to stop quoting it, not to stop citing it',
          d.id,
        );
        continue;
      }
      const missing = missingFromAny(
        d.excerpt,
        covering.map((r) => r.context),
      );
      if (missing === undefined) continue;
      ctx.error(
        path,
        `the receipts do not show the whole excerpt — "${missing}" is in none of the retrieved ` +
          'text they carry. Every passage the excerpt prints has to have been seen, not just ' +
          'the first one',
        d.id,
      );
    }
  }
}

/**
 * The backlog is an allowance, and an allowance has to be able to end
 * (`sand-23b.57.1`). Same two rules `scripts/media-index-backlog.txt` had: a
 * line for an id nothing defines is rot, and a line for an id that now has a
 * receipt is a line somebody forgot to delete — which is how a one-time
 * allowance quietly becomes the policy.
 */
function checkReceiptBacklog(
  ctx: Ctx,
  file: RawFile,
  ids: string[],
  byUsedIn: Map<string, ReceiptT[]>,
) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) ctx.error(file.path, `${id} is listed twice`);
    seen.add(id);
    const entry = ctx.index.get(id);
    if (!entry || entry.kind !== 'document') {
      ctx.error(file.path, `${id} is not a document in any pack — delete the line`);
      continue;
    }
    if ((byUsedIn.get(id) ?? []).length > 0)
      ctx.error(
        file.path,
        `${id} now has a receipt — delete its line. The allowance is for documents that do ` +
          'not have one yet, and it cannot be allowed to outlive them',
      );
  }
}

// ------------------------------------------------------------------- entry

export function validateContent(raw: RawContent): Report {
  const ctx = new Ctx();

  // pass 1 — parse + index
  const shared = parseShared(ctx, raw);
  const packs = raw.packs
    .map((p) => parsePack(ctx, p))
    .filter((p): p is PackState => p !== undefined);
  const threads: ThreadT[] = [];
  const threadFiles: RawFile[] = [];
  for (const f of raw.threads) {
    const th = parseWith(ctx, Thread, f, 'thread.json');
    if (!th) continue;
    ctx.register(th.id, { kind: 'thread', path: f.path });
    threads.push(th);
    threadFiles.push(f);
  }
  const receipts: ReceiptT[] = [];
  const receiptFiles = new Map<string, string>(); // receipt id → file it came from
  for (const f of raw.receipts ?? []) {
    const items = parseWith(ctx, Receipt.array(), f, 'receipts');
    if (!items) continue;
    for (const r of items) {
      ctx.register(r.id, { kind: 'receipt', path: f.path });
      receiptFiles.set(r.id, f.path);
      receipts.push(r);
    }
  }

  // pass 2 — rules
  const prefixes = new Map<string, string>();
  for (const s of packs) {
    const { sideIds } = checkPack(ctx, s, prefixes);
    const range = s.pack.timeRange;
    const file = (k: string) => s.files[k] ?? `eras/${s.dir}/${k}`;
    for (const a of s.pack.annotations ?? [])
      checkAnnotation(ctx, s, `eras/${s.dir}/pack.json`, a, sideIds);
    for (const f of s.formations) checkFormation(ctx, s, file('formations.json'), f, sideIds);
    const seenRoute = new Set<string>();
    for (const r of s.routes) {
      checkRoute(ctx, s, file('routes.json'), r, range);
      seenRoute.add(`${r.formation}|${r.branch ?? ''}`);
    }
    checkRouteLegs(ctx, file('routes.json'), s.routes);
    for (const f of s.formations) {
      if (!seenRoute.has(`${f.id}|`) && s.pack.status !== 'seed')
        ctx.warn(file('formations.json'), 'formation has no historical route', f.id);
    }
    for (const e of s.events) checkEvent(ctx, s, file('events.json'), e, range);
    for (const b of s.battles) checkBattle(ctx, s, file('battles.json'), b, sideIds);
    for (const d of s.decisions) checkDecision(ctx, s, file('decisions.json'), d);
    for (const c of s.tech) checkCard(ctx, file('tech.json'), c);
    for (const c of s.science) checkCard(ctx, file('science.json'), c);
    for (const c of s.documents) checkCard(ctx, file('documents.json'), c);
    for (const h of s.historiography) checkHistoriography(ctx, file('historiography.json'), h);
    checkLinksCollection(ctx, file('links.json'), s.links);
    for (const c of s.clocks) checkClock(ctx, file('clocks.json'), c);
    for (const c of s.tallies) checkTally(ctx, s, file('tallies.json'), c);
    for (const c of s.supply) checkSupply(ctx, s, file('supply.json'), c);
    for (const c of s.casualties) checkCasualties(ctx, s, file('casualties.json'), c, sideIds);
    for (const v of s.vignettes) checkVignette(ctx, s, file('vignettes.json'), v);
    for (const tr of s.tours) checkTour(ctx, s, file('tours.json'), tr);
    checkTracks(ctx, s, file('tracks.json'), range, sideIds);
    checkScore(ctx, s, file('score.json'));
    const seenCast = new Set<string>();
    for (const c of s.cast) {
      checkCast(ctx, file('cast.json'), c, sideIds);
      if (seenCast.has(c.person))
        ctx.error(file('cast.json'), `person ${c.person} appears twice in the cast`, c.id);
      seenCast.add(c.person);
    }
    checkBeats(ctx, s);
    for (const p of packProseProblems(s, s.files))
      ctx.error(p.path, `${p.field}: ${p.finding.message}`, p.id);
    const source = raw.packs.find((p) => p.dir === s.dir);
    checkArchivalSplices(ctx, source?.collections[ARCHIVAL_AUDIO_FILE], s.dir);
  }
  checkShared(ctx, shared, raw);
  threads.forEach((th, i) => checkThread(ctx, threadFiles[i]!.path, th));

  // Quotations (ADR 0021). Last, because a receipt points at entities every
  // other pass has already indexed, and because the text it is held against is
  // the raw content rather than anything the passes above produce.
  const byUsedIn = new Map<string, ReceiptT[]>();
  for (const r of receipts)
    for (const id of r.usedIn) byUsedIn.set(id, [...(byUsedIn.get(id) ?? []), r]);
  const quotable = quotableText(raw, packs);
  for (const r of receipts) checkReceipt(ctx, receiptFiles.get(r.id)!, r, quotable);
  const backlog = raw.receiptBacklog;
  const backlogIds = backlog ? parseReceiptBacklog(String(backlog.data)) : [];
  if (backlog) checkReceiptBacklog(ctx, backlog, backlogIds, byUsedIn);
  checkDocumentReceipts(ctx, packs, byUsedIn, new Set(backlogIds));

  const counts: Record<string, number> = {};
  for (const { kind } of ctx.index.values()) counts[kind] = (counts[kind] ?? 0) + 1;

  const content: ParsedContent = {
    packs: packs.map(({ files: _f, branchById: _b, historical: _h, ...rest }) => rest),
    shared,
    threads,
    receipts,
  };
  return {
    ok: ctx.errors.length === 0,
    errors: ctx.errors,
    warnings: ctx.warnings,
    content,
    counts,
    sharedRefs: Object.fromEntries([...ctx.sharedRefs].map(([dir, ids]) => [dir, [...ids].sort()])),
  };
}
