# src/packs

Scenario-pack schema and validation:

- `schema/` — the Zod definitions (single source of truth): primitives,
  entities, and the file layout. TypeScript types are inferred from them;
  `npm run schema` generates `schema/*.schema.json` at the repo root.
- `validate/` — the pure validator (`validateContent(raw) → Report`), the
  front-matter helpers and `pace.ts`, which holds every route and track leg to
  the speed of its mode. No filesystem: `scripts/validate-content.ts` reads
  `content/` into a `RawContent` tree and calls it; a browser loader
  (`sand-shn.1`) will do the same from fetched files.
- `seed.ts` / `pack-index.ts` — the loaded era, parsed: `seed` is the content in
  file order, for listing; `packIndex` is the same content as one `Map` per
  family plus every label and every time as epoch ms, for looking up. Use the
  index rather than `seed.<family>.find(...)`.

Rules and entity intent: `docs/content-model.md`. Content itself lives under
`content/`, never here.
