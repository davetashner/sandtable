import type { MediaIndexEntry } from '../../packs/media-index.js';
import type { PackIndex } from '../../packs/pack-index.js';
import type { Battle } from '../../packs/schema/index.js';
import type { SeedPack } from '../../packs/seed.js';

type MediaCarrier = {
  media?: string | readonly string[] | undefined;
  plates?: { items: readonly { media: string }[] } | undefined;
  links?: { media?: readonly string[] | undefined } | undefined;
};

function addMedia(item: MediaCarrier | undefined, out: Set<string>): void {
  if (!item) return;
  if (typeof item.media === 'string') out.add(item.media);
  else if (item.media) for (const id of item.media) out.add(id);
  if (item.plates) for (const p of item.plates.items) out.add(p.media);
  if (item.links?.media) for (const id of item.links.media) out.add(id);
}

/** Every media id referenced anywhere in the active era pack. */
export function packMediaIds(pack: SeedPack): Set<string> {
  const out = new Set<string>();
  const groups: readonly (readonly MediaCarrier[])[] = [
    pack.beats,
    pack.battles,
    pack.events,
    pack.formations,
    pack.tech,
    pack.science,
    pack.documents,
    pack.historiography,
    pack.decisions,
    pack.vignettes,
    pack.casualties,
  ];
  for (const list of groups) for (const item of list) addMedia(item, out);
  for (const b of pack.battles) {
    for (const e of b.events ?? []) addMedia(e, out);
    for (const f of b.formations ?? []) addMedia(f, out);
  }
  return out;
}

/** Every media id linked to a specific battle zoom-in. */
export function battleMediaIds(pack: SeedPack, index: PackIndex, battle: Battle): Set<string> {
  const out = new Set<string>();
  addMedia(battle, out);
  for (const e of battle.events ?? []) addMedia(e, out);
  for (const f of battle.formations ?? []) addMedia(f, out);
  for (const b of pack.beats) if (b.focus === battle.id) addMedia(b, out);
  const links = battle.links;
  if (links) {
    for (const id of links.events ?? []) addMedia(index.events.get(id), out);
    for (const id of links.formations ?? []) addMedia(index.formations.get(id), out);
    for (const id of links.tech ?? []) addMedia(index.tech.get(id), out);
    for (const id of links.science ?? []) addMedia(index.science.get(id), out);
    for (const id of links.documents ?? []) addMedia(index.documents.get(id), out);
    for (const id of links.historiography ?? []) addMedia(index.historiography.get(id), out);
    for (const id of links.casualties ?? []) addMedia(index.casualties.get(id), out);
  }
  return out;
}

/**
 * Filter the shared media index to photographs linked to the active historical
 * context: the open battle zoom-in when focused, or the active era pack in
 * campaign view (`sand-4ft.8`).
 */
export function mediaForContext(
  pack: SeedPack,
  index: PackIndex,
  focus: Battle | undefined,
  entries: readonly MediaIndexEntry[],
  packIds: ReadonlySet<string> = packMediaIds(pack),
): MediaIndexEntry[] {
  const allowed = focus ? battleMediaIds(pack, index, focus) : packIds;
  return entries.filter((e) => allowed.has(e.id));
}
