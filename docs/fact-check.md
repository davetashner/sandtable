# Fact-check workflow — reviewing content PRs

Every content PR (anything under `content/`) gets two reviews: **form** (the
validator and CI) and **fact** (a human or agent reviewer with the sources).
This is the fact reviewer's checklist and the author's pre-flight. Story:
`sand-23b.2`. Standards it applies: [`docs/sources.md`](sources.md) (citation),
[`docs/historiography-1914.md`](historiography-1914.md) (contested points),
[ADR 0007](decisions/0007-imagery.md) (images), [`docs/content-model.md`](content-model.md)
(confidence on positions).

## Author pre-flight (before opening the PR)

- `npm run validate:content` is clean; `npm test -- --run` passes.
- Every new `Document` has a verification receipt in `content/receipts/`, and
  `npm run receipts -- --fetch` agrees for the ones it can reach
  ([ADR 0021](decisions/0021-quotation-receipts.md)).
- The PR description says which lesson question each beat/card serves
  (`docs/lesson-1914.md`) — or why it exists if none.
- Every new source is in the registry with a `tier` and with `notes` (use and
  bias). Both are reader-facing: the tier is the group it appears under in the
  bibliography and the notes are the line printed beneath it (`sand-shn.5`).
- Every new or revised `media.json` manifest records its image-review
  `confidence` (`high`, `medium`, `low`, or `contested`) and structured `review`
  block (`reviewedOn`, `frameChecked`, per-check ratings, and `notes` for any
  caveat) after visually inspecting the image itself (`sand-y0u.7`).

## Reviewer checklist

Tick each in the PR; a failed item blocks the merge.

### Claims and citations

- [ ] Every **date, number, strength, position, time of day, quotation and
      attribution of motive** cites a `Source`; pages are given where the
      claim is contestable.
- [ ] The cited work actually supports the claim (spot-check at least three
      citations against the book/annex; all of them for documents and numbers).
- [ ] Numbers and positions come from the **official histories or
      archive-based studies**, not from popular narratives (hierarchy in
      `docs/sources.md`); Wikipedia appears only on uncontested biographical
      dates.
- [ ] Quotations are **verbatim**, in the original language where we have it,
      with a translation, cited to the edition/annex that prints them; nothing
      is paraphrased and presented as a quotation.
- [ ] Every quotation was **seen in the source by whoever wrote it down**, and
      every `Document.excerpt` shows it: a receipt in `content/receipts/`
      whose `context` is retrieved text with the passage inside it, not a
      summary of the page. Read the context — that is the check the validator
      cannot do for you. A work that could not be opened is cited without pages
      and **without quotation marks** (`docs/sources.md`).
- [ ] No receipt carries both `repeat: "differed"` and a page number, and no
      page number anywhere came off a retrieval that would not repeat itself.

### Contested points

- [ ] Anything on the contested-points list (`docs/historiography-1914.md`) is
      written as a **debate** — historians named, positions stated, each
      cited — and the text does not resolve it for the learner.
- [ ] `confidence: contested` is set on causal links and routes where the
      evidence or the meaning is disputed.
- [ ] "Miracle", "blunder", "genius" and similar verdict words are either
      quoted from a named historian or absent.

### Hypotheticals

- [ ] Counterfactual content carries `branch: <counterfactual id>`, says
      **Hypothetical** in `dateLabel`, and says so in its first sentence.
- [ ] Feasibility claims point at the branch's checklist; the checklist's
      `met` values are cited.

### Geodata

- [ ] Routes carry `confidence` and a `derivation` note; positions upgraded
      from `low` have a source for the upgrade.
- [ ] Waypoint times and places are plausible against the sources (march
      rates: infantry ~25–30 km/day sustained, more in forced marches;
      cavalry more; nothing teleports).
- [ ] Battle regions and cameras frame the ground the sources describe.

### Images

Image verification (`sand-y0u.7`) is mandatory for every `media.json` manifest
added or modified in a PR. Many famous First World War photographs are
misdated, re-captioned by the illustrated press, or staged behind the lines and
sold as combat; the review must inspect the pixels as well as the catalogue.

- [ ] **Manifest completeness & provenance:** archive, photographer (or explicit
      "not identified"), date, licence, credit, caption and `content_policy`
      are present; Bundesarchiv deposits carry the mandatory
      `Bundesarchiv, Bild <number> / CC-BY-SA 3.0` credit string; no
      `BLOCKED`/`UNVERIFIED`/`UNKNOWN`/`HOLD` flags remain. Read the full
      archive page (or Wikimedia Commons wikitext and negative borders) for
      missing ARKs and negative numbers rather than relying on summary metadata
      alone. Distinguish primary negatives and institutional collections from
      secondary reprints (postcards, book plates, illustrated weeklies, Flickr
      or blog uploads).
- [ ] **Frame inspection (`frameChecked: true`):** open and look at the image
      itself — never approve a caption or `content_policy` from a catalogue
      title alone. Confirm the medium (photograph vs wash drawing, engraving,
      or museum mannequin) and verify every object, garment, weapon or
      inscription named in the caption against what is actually in the frame
      (see `sand-y0u.7.1` on the Spaarnestad clothing plate and `sand-y0u.7` on
      the Liège roadblock drawing).
- [ ] **Caption accuracy, date and unit/equipment identification:** distinguish
      **exposure date** from **publication, catalogue or upload date** (a 1916
      Bain copy of a pre-war studio print is not a 1916 sitting; a November
      1914 periodical issue is not a November exposure). Check uniform and
      decoration _termini post quem_ (1914 Iron Cross, 1915 French horizon
      blue, 1915 Belgian khaki and Adrian helmet, 1916 German Stahlhelm). Cross-check
      named units and brigades against the official orders of battle rather
      than trusting archive captions blindly. Confirm equipment models from the
      carriage or silhouette, and compare photographed inscriptions word for
      word against `documents.json`.
- [ ] **Misattributed stock photos & staged scenes:** treat dramatic "combat"
      photographs from illustrated weeklies (_Le Miroir_, _Velikaya voyna_),
      post-war histories (_Der Krieg 1914-19_) or unarchived websites as
      suspect until verified. Watch for peacetime manoeuvres, post-war
      commemorations, training-ground range fixtures, full parade medals worn
      on tunics, or tight prone lines along open road verges in full packs.
      State any staging or date caveat plainly in the caption and notes.
- [ ] **Colorization plausibility & fidelity:** every colorized image sets
      `colorized: true`, labels itself `colorized (AI-assisted)` in the
      caption, links the archive record (or pairs `original.file` for in-place
      toggle), and follows [ADR 0007](decisions/0007-imagery.md)'s colour-only
      rule (nothing added, removed, or extended). Check documented colours
      against period dress regulations — field-grey (_feldgrau_) must not drift
      to bright blue, and plumes, sashes and medal ribbons (e.g. Austrian
      general's green plume, orange Order of the Black Eagle sash, yellow-and-green
      Médaille militaire ribbon) must either match reference or be flagged as
      colorizer readings/defects. Autochromes and modern colour photographs
      must never be colorized; colorizations of CC BY-SA originals inherit
      share-alike.
- [ ] **Content policy:** no dead or mutilated bodies, executions, or atrocity
      imagery ([ADR 0007](decisions/0007-imagery.md)). Shelled fortifications
      and war-grave sites must be visually confirmed clear of human remains
      before publication.
- [ ] **Confidence & review record:** record top-level `confidence` and a
      `review` object (`reviewedOn`, `frameChecked`, `checks` for `caption`,
      `date`, `identification`, `provenance` and `colorization`, plus `notes`)
      in `media.json`:
  - `high` — primary archive record and frame verified; caption, date,
    identification and (if colorized) colour fidelity are consistent. Cannot be
    assigned if any individual check is `low` or `contested`.
  - `medium` — genuine period image with a minor caveat (partial or secondary
    provenance, approximate/undated sitting, catalogue-vs-OOB discrepancy, or
    interpretive/imperfect secondary colorization details) that the caption and
    notes state honestly.
  - `low` — weak provenance (no holding archive traced, Flickr/blog/book plate
    only), unverified location/date, or non-photographic medium; requires
    `review.notes` or `notes` explaining the caveat and should be traced or
    replaced.
  - `contested` — staging vs combat status, date, or unit attribution is
    actively disputed in archive or historical literature; requires
    `review.notes` or `notes` and an explicit caveat in the caption.

### People and places

- [ ] Period names used in the narrative with modern names in the registry;
      ranks and posts correct for the date; nationality is the 1914 state.

## Marking the outcome

- Approve with the checklist ticked; or request changes quoting the failing
  item and the source that contradicts it.
- Open follow-up beads for claims that are right but under-sourced
  (`bd create … --type=task --priority=2 --parent=sand-23b`).
- Corrections to already-merged content go through the same workflow.
