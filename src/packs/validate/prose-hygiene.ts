/**
 * Prose hygiene checks for reader-facing pack content (`sand-vys.14`).
 *
 * The schema verifies structure and `validate.ts` verifies referential
 * integrity, but neither stops internal developer apparatus ("this pack",
 * "sand-vys.14", "ADR 0019", "borrow-only", "returns 403", "pack README",
 * "pace check"), raw unlinked entity ids, or homonym person mislinks
 * (`[French](person:french-john)` used for the nationality) from leaking into
 * prose the reader sees.
 *
 * Every rule here is deterministic and narrow enough to produce zero false
 * positives on historical prose (for example, "2,403 dead", a soldier's
 * marching "pack", "the Bolshevik project", "sand-bar", or
 * `[Sir John French](person:french-john)`). Displayed citation notes
 * (`sources[].note`, `evidence[].note`, and nested figure/strength citation
 * notes rendered through `Card.tsx`, `CausalView.tsx`, and `withFootnotes`),
 * shared people (`summary`, `roles[].title`, `sources[].note`), shared media
 * (`caption`, `credit` rendered through `MediaFigure`, `MediaLightbox`, and
 * `MediaCredit`), shared audio (`title`, `credit`, `archivalClips[].title`,
 * `archivalClips[].translation`), and cross-era threads are validated alongside
 * pack prose. Non-reader internal apparatus (`$comment`, media `notes` and
 * `review.notes`, route/track derivation and internal notes, `pack.pace[].note`
 * and `pack.pace[].sources`) and verbatim primary-source text (`Document.excerpt`
 * backed by receipts and `archivalClips[].transcript`) are intentionally
 * excluded.
 *
 * Pure: no filesystem, no network. Wired into per-pack, shared-entity, and
 * thread validation in `src/packs/validate/validate.ts`.
 */
import {
  registryFileName,
  type Battle,
  type CastEntry,
  type CasualtyRecord,
  type CausalLink,
  type Citation,
  type Cue,
  type DecisionPoint,
  type Document,
  type Event,
  type Formation,
  type Historiography,
  type Media,
  type NarrativeBeat,
  type Pack,
  type Person,
  type ScienceCard,
  type SupplyLine,
  type Tally,
  type TechCard,
  type Thread,
  type Timetable,
  type Tour,
  type Vignette,
} from '../schema/index.js';

export type ProseHygieneKind = 'meta-leakage' | 'raw-entity-id' | 'homonym-link';

export interface ProseHygieneFinding {
  kind: ProseHygieneKind;
  rule: string;
  match: string;
  message: string;
}

export interface ProseCheckOptions {
  /**
   * Permit the entire trimmed string to be a single bare entity id.
   * Used for fields whose schema explicitly accepts either prose or an id
   * (such as `ScienceCard.connections[].to`).
   */
  allowBareEntityId?: boolean;
}

export interface PackProseProblem {
  /** File relative to `content/`. */
  path: string;
  /** Owning entity id. */
  id: string;
  /** Dotted field path within the entity. */
  field: string;
  finding: ProseHygieneFinding;
}

/** Structural slice of a parsed pack checked for prose hygiene. */
export interface PackProseInput {
  dir: string;
  pack: Pack;
  beats: NarrativeBeat[];
  decisions: DecisionPoint[];
  tech: TechCard[];
  science: ScienceCard[];
  vignettes: Vignette[];
  cast: CastEntry[];
  tours: Tour[];
  events: Event[];
  historiography: Historiography[];
  battles: Battle[];
  formations: Formation[];
  links: CausalLink[];
  clocks: Timetable[];
  tallies: Tally[];
  supply: SupplyLine[];
  casualties: CasualtyRecord[];
  documents: Document[];
}

// -------------------------------------------------------------------- rules

interface ApparatusRule {
  rule: string;
  pattern: RegExp;
  describe: (match: string) => string;
  /** Return true to exempt a specific match as legitimate prose. */
  exempt?: (match: string) => boolean;
}

/**
 * Common three-letter English nouns/adjectives that can follow `sand-` in
 * legitimate historical prose ("sand-bar", "sand-bag", "sand-pit"). Dot-suffixed
 * ids such as `sand-bar.1` are never exempted.
 */
const SAND_COMPOUND_SUFFIXES = new Set([
  'ash',
  'bag',
  'bar',
  'bed',
  'bin',
  'box',
  'cap',
  'cay',
  'cup',
  'cut',
  'dam',
  'dig',
  'dry',
  'fan',
  'fly',
  'fog',
  'gap',
  'hat',
  'hog',
  'hot',
  'jet',
  'key',
  'lot',
  'low',
  'man',
  'mat',
  'mix',
  'mud',
  'oil',
  'pad',
  'pan',
  'pit',
  'rag',
  'red',
  'rib',
  'rim',
  'row',
  'run',
  'sea',
  'set',
  'tan',
  'tin',
  'top',
  'way',
  'wet',
]);

const APPARATUS_RULES: readonly ApparatusRule[] = [
  {
    rule: 'meta-this-pack',
    pattern:
      /\b(?:this|our)\s+pack(?:'s|’s)?\b|\b(?:scenario|era|\d{4})\s+pack(?:'s|’s)?\b|\bthe\s+pack(?:'s|’s)\b/gi,
    describe: (m) => `internal pack jargon "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-this-project',
    pattern: /\b(?:this|our)\s+project(?:'s|’s)?\b/gi,
    describe: (m) => `internal project jargon "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-bead-id',
    pattern: /\bsand-[0-9a-z]{3}(?:\.[0-9a-z]+)*\b/gi,
    exempt: (m) => {
      if (m.includes('.')) return false;
      return SAND_COMPOUND_SUFFIXES.has(m.slice(5).toLowerCase());
    },
    describe: (m) => `issue-tracker bead id "${m}" leaked into reader-facing prose`,
  },
  {
    rule: 'meta-adr',
    pattern: /\bADR(?:\s+\d{3,4})?\b|\badr\s+\d{3,4}\b/g,
    describe: (m) => `internal ADR reference "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-borrow-only',
    pattern: /\bborrow[- ]only\b/gi,
    describe: (m) => `internal sourcing status "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-http-403',
    pattern:
      /\b(?:returns?|returning|returned|answers?(?:\s+with)?|responded\s+with|http|status|error|code)\s+403\b|\b403\s+(?:forbidden|error|response|status|from)\b/gi,
    describe: (m) => `HTTP/fetch apparatus "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-readme',
    pattern: /\b(?:pack\s+)?README(?:\.md)?\b/gi,
    describe: (m) => `internal documentation reference "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-pace-check',
    pattern: /\bpace\s+check\b/gi,
    describe: (m) => `internal validator jargon "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-repo-apparatus',
    pattern:
      /\b(?:this|the|our)\s+(?:repository|repo)\b|\bthis\s+environment\b|\bdocs\/[a-z0-9._/-]+/gi,
    describe: (m) => `internal repository reference "${m}" in reader-facing prose`,
  },
  {
    rule: 'meta-internal-registry',
    pattern: /\b(?:shared|source|entity|person|place|media|audio)\s+registry\b/gi,
    describe: (m) => `internal registry jargon "${m}" in reader-facing prose`,
  },
];

/**
 * Raw qualified entity id left visible in prose (for example `source:edmonds-1922`,
 * `person:kluck`, `1914:event-marne`, `1941-pearl-harbor:oahu`).
 *
 * Case-sensitive on purpose: entity ids are strictly lower-case, so a missing
 * space before a capitalised word ("1914:The War") is not misread as an id,
 * and clock times ("20:30") have no letter in the slug.
 */
const RAW_ENTITY_ID =
  /(?<![\w:/])(?:person|place|source|media|cue|thread|receipt|\d{4}(?:-[a-z0-9]+)*):(?:[a-z](?:[a-z0-9._/-]*[a-z0-9])?|[0-9]+[a-z](?:[a-z0-9._/-]*[a-z0-9])?)/g;

const EXACT_ENTITY_ID =
  /^(?:person|place|source|media|cue|thread|receipt|\d{4}(?:-[a-z0-9]+)*):(?:[a-z](?:[a-z0-9._/-]*[a-z0-9])?|[0-9]+[a-z](?:[a-z0-9._/-]*[a-z0-9])?)$/;

/** Markdown link `[label](target)` (non-image). */
const MARKDOWN_LINK = /(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g;

/**
 * Visible prose with Markdown link targets and web URLs removed so only text
 * the reader actually sees is checked for raw entity ids.
 */
function visibleProse(text: string): string {
  return text.replace(/\]\([^()\s]+\)/g, ']').replace(/https?:\/\/[^\s)]+/gi, '');
}

const FRENCH_NATIONALITY_LABEL =
  /^(?:the\s+)?french(?:\s+(?:army|armies|line|left|right|centre|center|front|forces|troops|corps|flank|wing|sector|units|command|high\s+command|government|artillery|cavalry|infantry|divisions?|soldiers|officers|positions?|defen[cs]es?|trenches|offensive|retreat|advance|reconnaissance|\d+(?:st|nd|rd|th)))?$/i;

function checkHomonymLinks(text: string): ProseHygieneFinding[] {
  const findings: ProseHygieneFinding[] = [];
  for (const m of text.matchAll(MARKDOWN_LINK)) {
    const raw = m[0];
    const label = m[1]!.trim();
    const target = m[2]!;
    if (!target.startsWith('person:')) continue;

    const index = m.index ?? 0;
    const before = text.slice(Math.max(0, index - 32), index);
    const after = text.slice(index + raw.length, index + raw.length + 48);

    // 1. Sir John French vs. the nationality/adjective "French".
    if (target === 'person:french-john' && FRENCH_NATIONALITY_LABEL.test(label)) {
      findings.push({
        kind: 'homonym-link',
        rule: 'homonym-french',
        match: raw,
        message:
          `ambiguous homonym link ${raw} — use "[Sir John French](person:french-john)" ` +
          'for the commander, or remove the person link if referring to France or French forces',
      });
      continue;
    }

    // 2. Admiral Ernest King vs. royal title "King ...".
    if (
      target === 'person:king-ernest' &&
      label === 'King' &&
      (/\bthe\s+$/i.test(before) || /^\s+(?:of\b|[A-Z][a-z]+\b)/.test(after))
    ) {
      findings.push({
        kind: 'homonym-link',
        rule: 'homonym-king',
        match: raw,
        message:
          `likely homonym mislink ${raw} — use "[Admiral King](person:king-ernest)" or ` +
          '"[Ernest King](person:king-ernest)" for the admiral, or remove the link if using the royal title',
      });
      continue;
    }

    // 3. Secretary Cordell Hull vs. a ship's hull.
    if (
      target === 'person:hull-cordell' &&
      label === 'Hull' &&
      (/\b(?:the|its|her|ship['’]s|outer|inner|armou?red|steel|damaged|pierced)\s+$/i.test(
        before,
      ) ||
        /^\s+(?:of\s+the|plating|plates?|damage|breach|below\s+the\s+waterline)\b/i.test(after))
    ) {
      findings.push({
        kind: 'homonym-link',
        rule: 'homonym-hull',
        match: raw,
        message:
          `likely homonym mislink ${raw} — use "[Cordell Hull](person:hull-cordell)" for the ` +
          "Secretary of State, or remove the link if referring to a ship's hull",
      });
      continue;
    }

    // 4. General Walter Short vs. the adjective "short".
    if (
      target === 'person:short-walter' &&
      label === 'Short' &&
      (/\b(?:a|an|the|too|very|in)\s+$/i.test(before) ||
        /^\s+(?:of|range|notice|supply|lived|term|distance|warning|march|time|order|wave)\b/i.test(
          after,
        ))
    ) {
      findings.push({
        kind: 'homonym-link',
        rule: 'homonym-short',
        match: raw,
        message:
          `likely homonym mislink ${raw} — use "[Walter Short](person:short-walter)" for the ` +
          'general, or remove the link if using the adjective "short"',
      });
      continue;
    }

    // 5. Any all-lowercase label linked to a `person:*` entity (e.g. `[short](person:short-walter)`,
    //    `[hull](person:hull-cordell)`, `[branch](person:branch-frederick)`).
    if (/\p{L}/u.test(label) && !/\p{Lu}/u.test(label)) {
      findings.push({
        kind: 'homonym-link',
        rule: 'homonym-lowercase-person',
        match: raw,
        message:
          `lowercase label in person link ${raw} — likely a common-word homonym mislink; ` +
          'capitalise the person name or remove the person link',
      });
    }
  }
  return findings;
}

/**
 * Inspect a single reader-facing prose string for developer meta-leakage,
 * raw unlinked entity ids, and obvious homonym person mislinks.
 */
export function proseHygieneFindings(
  text: string,
  options: ProseCheckOptions = {},
): ProseHygieneFinding[] {
  if (!text) return [];
  const findings: ProseHygieneFinding[] = [];
  const seen = new Set<string>();
  const push = (f: ProseHygieneFinding) => {
    const key = `${f.rule}|${f.match.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(f);
  };

  // 1. Internal developer / CI apparatus.
  const visible = visibleProse(text);
  for (const r of APPARATUS_RULES) {
    for (const m of visible.matchAll(r.pattern)) {
      const hit = m[0];
      if (r.exempt?.(hit)) continue;
      push({
        kind: 'meta-leakage',
        rule: r.rule,
        match: hit,
        message: r.describe(hit),
      });
    }
  }

  // 2. Raw unlinked entity ids visible to readers.
  const trimmed = text.trim();
  if (!(options.allowBareEntityId && EXACT_ENTITY_ID.test(trimmed))) {
    for (const m of visible.matchAll(RAW_ENTITY_ID)) {
      const hit = m[0];
      push({
        kind: 'raw-entity-id',
        rule: 'raw-entity-id',
        match: hit,
        message: `raw entity id "${hit}" exposed in reader-facing prose — write a Markdown link or plain prose`,
      });
    }
  }

  // 3. Homonym person mislinks (checked against original text with links intact).
  for (const f of checkHomonymLinks(text)) push(f);

  return findings;
}

// ------------------------------------------------------------ pack scanner

/**
 * Inspect every reader-facing prose field of a parsed pack, including
 * displayed citation `sources[].note` and causal-link `evidence[].note` fields
 * rendered via `Card.tsx`, `CausalView.tsx`, and `withFootnotes`.
 *
 * Explicitly excludes non-reader apparatus (`$comment`, route/track derivation
 * and internal notes, `pack.pace[].note`, `pack.pace[].sources`) and verbatim
 * primary-source `Document.excerpt` passages.
 */
export function packProseProblems(
  s: PackProseInput,
  files: Record<string, string> = {},
): PackProseProblem[] {
  const problems: PackProseProblem[] = [];
  const file = (name: string) => files[name] ?? `eras/${s.dir}/${name}`;
  const check = (
    path: string,
    id: string,
    field: string,
    text: string | undefined,
    options?: ProseCheckOptions,
  ) => {
    if (!text) return;
    for (const finding of proseHygieneFindings(text, options)) {
      problems.push({ path, id, field, finding });
    }
  };
  const checkCitations = (
    path: string,
    id: string,
    field: string,
    citations: readonly Citation[] | undefined,
  ) => {
    citations?.forEach((c, i) => check(path, id, `${field}[${i}].note`, c.note));
  };

  // pack.json
  const packPath = `eras/${s.dir}/pack.json`;
  const { pack } = s;
  check(packPath, pack.id, 'title', pack.title);
  check(packPath, pack.id, 'subtitle', pack.subtitle);
  check(packPath, pack.id, 'summary', pack.summary);
  checkCitations(packPath, pack.id, 'sources', pack.sources);
  if (pack.opening) {
    check(packPath, pack.id, 'opening.eyebrow', pack.opening.eyebrow);
    pack.opening.headline.forEach((line, i) =>
      check(packPath, pack.id, `opening.headline[${i}]`, line),
    );
    check(packPath, pack.id, 'opening.lede', pack.opening.lede);
    check(packPath, pack.id, 'opening.claim.label', pack.opening.claim?.label);
    check(packPath, pack.id, 'opening.chain.label', pack.opening.chain?.label);
    check(packPath, pack.id, 'opening.chain.hint', pack.opening.chain?.hint);
    checkCitations(packPath, pack.id, 'opening.sources', pack.opening.sources);
  }
  for (const b of pack.branches) {
    check(packPath, b.id, 'title', b.title);
    check(packPath, b.id, 'summary', b.summary);
    check(packPath, b.id, 'historiography', b.historiography);
    checkCitations(packPath, b.id, 'sources', b.sources);
    b.feasibility?.forEach((f, i) => {
      check(packPath, b.id, `feasibility[${i}].condition`, f.condition);
      check(packPath, b.id, `feasibility[${i}].note`, f.note);
      checkCitations(packPath, b.id, `feasibility[${i}].sources`, f.sources);
    });
  }
  for (const a of pack.annotations ?? []) {
    check(packPath, a.id, 'label', a.label);
    checkCitations(packPath, a.id, 'sources', a.sources);
  }

  // beats/*.md
  for (const b of s.beats) {
    check(b.file, b.id, 'title', b.title);
    check(b.file, b.id, 'dateLabel', b.dateLabel);
    check(b.file, b.id, 'body', b.body);
    check(b.file, b.id, 'pullQuote.text', b.pullQuote?.text);
    check(b.file, b.id, 'pullQuote.attribution', b.pullQuote?.attribution);
    check(b.file, b.id, 'diagram.caption', b.diagram?.caption);
    check(b.file, b.id, 'diagram.alt', b.diagram?.alt);
    checkCitations(b.file, b.id, 'sources', b.sources);
  }

  // decisions.json
  const decisionsPath = file('decisions.json');
  for (const d of s.decisions) {
    check(decisionsPath, d.id, 'title', d.title);
    check(decisionsPath, d.id, 'question', d.question);
    check(decisionsPath, d.id, 'reasoning', d.reasoning);
    check(decisionsPath, d.id, 'verdict', d.verdict);
    d.options.forEach((o, i) => {
      check(decisionsPath, d.id, `options[${i}].label`, o.label);
      check(decisionsPath, d.id, `options[${i}].summary`, o.summary);
    });
    checkCitations(decisionsPath, d.id, 'sources', d.sources);
  }

  // tech.json
  const techPath = file('tech.json');
  for (const c of s.tech) {
    check(techPath, c.id, 'title', c.title);
    check(techPath, c.id, 'introduced.label', c.introduced.label);
    check(techPath, c.id, 'summary', c.summary);
    check(techPath, c.id, 'body', c.body);
    c.specs?.forEach((sp, i) => {
      check(techPath, c.id, `specs[${i}].label`, sp.label);
      check(techPath, c.id, `specs[${i}].value`, sp.value);
    });
    if (c.plates) {
      check(techPath, c.id, 'plates.axis', c.plates.axis);
      c.plates.items.forEach((item, i) =>
        check(techPath, c.id, `plates.items[${i}].label`, item.label),
      );
    }
    checkCitations(techPath, c.id, 'sources', c.sources);
  }

  // science.json
  const sciencePath = file('science.json');
  for (const c of s.science) {
    check(sciencePath, c.id, 'title', c.title);
    check(sciencePath, c.id, 'summary', c.summary);
    check(sciencePath, c.id, 'body', c.body);
    c.connections?.forEach((conn, i) => {
      check(sciencePath, c.id, `connections[${i}].to`, conn.to, { allowBareEntityId: true });
      check(sciencePath, c.id, `connections[${i}].note`, conn.note);
    });
    checkCitations(sciencePath, c.id, 'sources', c.sources);
  }

  // vignettes.json
  const vignettesPath = file('vignettes.json');
  for (const v of s.vignettes) {
    check(vignettesPath, v.id, 'title', v.title);
    check(vignettesPath, v.id, 'voice', v.voice);
    check(vignettesPath, v.id, 'text', v.text);
    checkCitations(vignettesPath, v.id, 'sources', v.sources);
  }

  // cast.json
  const castPath = file('cast.json');
  for (const c of s.cast) {
    check(castPath, c.id, 'role', c.role);
    check(castPath, c.id, 'bio', c.bio);
    checkCitations(castPath, c.id, 'sources', c.sources);
  }

  // tours.json
  const toursPath = file('tours.json');
  for (const tr of s.tours) {
    check(toursPath, tr.id, 'title', tr.title);
    check(toursPath, tr.id, 'summary', tr.summary);
    tr.steps.forEach((step, i) => {
      check(toursPath, tr.id, `steps[${i}].title`, step.title);
      check(toursPath, tr.id, `steps[${i}].narration`, step.narration);
    });
    checkCitations(toursPath, tr.id, 'sources', tr.sources);
  }

  // events.json
  const eventsPath = file('events.json');
  for (const e of s.events) {
    check(eventsPath, e.id, 'title', e.title);
    check(eventsPath, e.id, 'summary', e.summary);
    checkCitations(eventsPath, e.id, 'sources', e.sources);
  }

  // historiography.json
  const histPath = file('historiography.json');
  for (const h of s.historiography) {
    check(histPath, h.id, 'title', h.title);
    check(histPath, h.id, 'question', h.question);
    h.positions.forEach((p, i) => {
      check(histPath, h.id, `positions[${i}].label`, p.label);
      check(histPath, h.id, `positions[${i}].who`, p.who);
      check(histPath, h.id, `positions[${i}].summary`, p.summary);
    });
    check(histPath, h.id, 'settled', h.settled);
    check(histPath, h.id, 'unread', h.unread);
    checkCitations(histPath, h.id, 'sources', h.sources);
  }

  // battles.json (including battle-scoped events and formations)
  const battlesPath = file('battles.json');
  for (const b of s.battles) {
    check(battlesPath, b.id, 'title', b.title);
    check(battlesPath, b.id, 'summary', b.summary);
    check(battlesPath, b.id, 'outcome', b.outcome);
    checkCitations(battlesPath, b.id, 'sources', b.sources);
    for (const ev of b.events ?? []) {
      check(battlesPath, ev.id, 'title', ev.title);
      check(battlesPath, ev.id, 'summary', ev.summary);
      checkCitations(battlesPath, ev.id, 'sources', ev.sources);
    }
    for (const f of b.formations ?? []) {
      check(battlesPath, f.id, 'summary', f.summary);
      check(battlesPath, f.id, 'concentration.area', f.concentration?.area);
      checkCitations(battlesPath, f.id, 'sources', f.sources);
      checkCitations(battlesPath, f.id, 'strength.sources', f.strength?.sources);
      checkCitations(battlesPath, f.id, 'concentration.sources', f.concentration?.sources);
    }
  }

  // formations.json
  const formationsPath = file('formations.json');
  for (const f of s.formations) {
    check(formationsPath, f.id, 'summary', f.summary);
    check(formationsPath, f.id, 'concentration.area', f.concentration?.area);
    if (f.plates) {
      check(formationsPath, f.id, 'plates.axis', f.plates.axis);
      f.plates.items.forEach((item, i) =>
        check(formationsPath, f.id, `plates.items[${i}].label`, item.label),
      );
    }
    checkCitations(formationsPath, f.id, 'sources', f.sources);
    checkCitations(formationsPath, f.id, 'strength.sources', f.strength?.sources);
    checkCitations(formationsPath, f.id, 'concentration.sources', f.concentration?.sources);
  }

  // links.json
  const linksPath = file('links.json');
  for (const l of s.links) {
    check(linksPath, l.id, 'fromLabel', l.fromLabel);
    check(linksPath, l.id, 'toLabel', l.toLabel);
    check(linksPath, l.id, 'claim', l.claim);
    check(linksPath, l.id, 'historiography', l.historiography);
    checkCitations(linksPath, l.id, 'evidence', l.evidence);
  }

  // clocks.json
  const clocksPath = file('clocks.json');
  for (const c of s.clocks) {
    check(clocksPath, c.id, 'title', c.title);
    check(clocksPath, c.id, 'subtitle', c.subtitle);
    check(clocksPath, c.id, 'assumption', c.assumption);
    c.milestones.forEach((m, i) => {
      check(clocksPath, c.id, `milestones[${i}].label`, m.label);
      check(clocksPath, c.id, `milestones[${i}].note`, m.note);
      checkCitations(clocksPath, c.id, `milestones[${i}].sources`, m.sources);
    });
    checkCitations(clocksPath, c.id, 'sources', c.sources);
  }

  // tallies.json
  const talliesPath = file('tallies.json');
  for (const c of s.tallies) {
    check(talliesPath, c.id, 'title', c.title);
    check(talliesPath, c.id, 'subtitle', c.subtitle);
    check(talliesPath, c.id, 'summary', c.summary);
    check(talliesPath, c.id, 'start.note', c.start.note);
    checkCitations(talliesPath, c.id, 'start.sources', c.start.sources);
    c.entries.forEach((e, i) => {
      check(talliesPath, c.id, `entries[${i}].label`, e.label);
      check(talliesPath, c.id, `entries[${i}].note`, e.note);
      checkCitations(talliesPath, c.id, `entries[${i}].sources`, e.sources);
    });
    c.comparisons?.forEach((cmp, i) => {
      check(talliesPath, c.id, `comparisons[${i}].label`, cmp.label);
      check(talliesPath, c.id, `comparisons[${i}].note`, cmp.note);
      checkCitations(talliesPath, c.id, `comparisons[${i}].sources`, cmp.sources);
    });
    checkCitations(talliesPath, c.id, 'sources', c.sources);
  }

  // supply.json
  const supplyPath = file('supply.json');
  for (const c of s.supply) {
    check(supplyPath, c.id, 'title', c.title);
    check(supplyPath, c.id, 'summary', c.summary);
    checkCitations(supplyPath, c.id, 'sources', c.sources);
  }

  // casualties.json
  const casualtiesPath = file('casualties.json');
  for (const c of s.casualties) {
    check(casualtiesPath, c.id, 'title', c.title);
    check(casualtiesPath, c.id, 'summary', c.summary);
    check(casualtiesPath, c.id, 'historiography', c.historiography);
    c.figures.forEach((fig, i) => {
      check(casualtiesPath, c.id, `figures[${i}].note`, fig.note);
      checkCitations(casualtiesPath, c.id, `figures[${i}].sources`, fig.sources);
    });
    checkCitations(casualtiesPath, c.id, 'sources', c.sources);
  }

  // documents.json (title, translation, and citation notes; verbatim excerpts are backed by receipts)
  const documentsPath = file('documents.json');
  for (const d of s.documents) {
    check(documentsPath, d.id, 'title', d.title);
    check(documentsPath, d.id, 'translation', d.translation);
    checkCitations(documentsPath, d.id, 'sources', d.sources);
  }

  return problems;
}

/**
 * Inspect reader-facing prose fields of shared people (`content/shared/people/*.json`):
 * `summary` (rendered through `<Prose>` in `PersonCardView.tsx`, both as the card
 * body and under "In brief" when a cast biography is present), `roles[].title`
 * (rendered in the card metadata line), and displayed `sources[].note`.
 */
export function sharedPeopleProseProblems(
  people: readonly Person[],
  pathFor: (id: string) => string = (id) => `shared/people/${registryFileName(id) ?? id}`,
): PackProseProblem[] {
  const problems: PackProseProblem[] = [];
  const check = (path: string, id: string, field: string, text: string | undefined) => {
    if (!text) return;
    for (const finding of proseHygieneFindings(text)) {
      problems.push({ path, id, field, finding });
    }
  };

  for (const person of people) {
    const path = pathFor(person.id);
    check(path, person.id, 'summary', person.summary);
    person.roles?.forEach((r, i) => check(path, person.id, `roles[${i}].title`, r.title));
    person.sources?.forEach((c, i) => check(path, person.id, `sources[${i}].note`, c.note));
  }

  return problems;
}

/**
 * Inspect reader-facing prose fields of a shared media manifest
 * (`content/shared/media/** /media.json`): `caption` (rendered via `MediaFigure`
 * and `MediaLightbox`) and `credit` (rendered via `MediaCredit`).
 *
 * Explicitly preserves internal apparatus exemptions (`$comment`, `notes`,
 * `review.notes`, `original.*`, `colorization.*`).
 */
export function mediaProseProblems(media: Media, path: string): PackProseProblem[] {
  const problems: PackProseProblem[] = [];
  const check = (field: string, text: string | undefined) => {
    if (!text) return;
    for (const finding of proseHygieneFindings(text)) {
      problems.push({ path, id: media.id, field, finding });
    }
  };
  check('caption', media.caption);
  check('credit', media.credit);
  return problems;
}

/**
 * Inspect reader-facing prose fields of a shared audio cue manifest
 * (`content/shared/audio/** /cue.json`): `title`, `credit`, and archival clip
 * titles and translations rendered via `NarrationPlayer`. Internal apparatus
 * (`$comment`, `provenance.*`, `notes`) and verbatim `archivalClips[].transcript`
 * passages are exempt.
 */
export function cueProseProblems(cue: Cue, path: string): PackProseProblem[] {
  const problems: PackProseProblem[] = [];
  const check = (field: string, text: string | undefined) => {
    if (!text) return;
    for (const finding of proseHygieneFindings(text)) {
      problems.push({ path, id: cue.id, field, finding });
    }
  };
  check('title', cue.title);
  check('credit', cue.credit);
  cue.archivalClips?.forEach((clip, i) => {
    check(`archivalClips[${i}].title`, clip.title);
    check(`archivalClips[${i}].translation`, clip.translation);
  });
  return problems;
}

/**
 * Inspect reader-facing prose fields of a cross-era thread
 * (`content/threads/*.json`): `title`, `summary`, `steps[].note`, and
 * `sources[].note`.
 */
export function threadProseProblems(thread: Thread, path: string): PackProseProblem[] {
  const problems: PackProseProblem[] = [];
  const check = (field: string, text: string | undefined) => {
    if (!text) return;
    for (const finding of proseHygieneFindings(text)) {
      problems.push({ path, id: thread.id, field, finding });
    }
  };
  check('title', thread.title);
  check('summary', thread.summary);
  thread.steps.forEach((step, i) => check(`steps[${i}].note`, step.note));
  thread.sources?.forEach((c, i) => check(`sources[${i}].note`, c.note));
  return problems;
}
