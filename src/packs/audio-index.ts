/**
 * The score manifest the app plays from — content/shared/audio/index.json,
 * written by `npm run audio` (scripts/audio-pipeline.ts). It arrives in the
 * same fetched bundle as the pack (ADR 0018), exactly as media-index.ts does.
 *
 * Every entry is already normalised to its role's loudness — music to one
 * level, voices 4 dB above it — so a player sets one volume and never has
 * to ride the level between cues.
 */
import type { ArchivalClip } from './schema/index.js';
import { contentBundle } from './pack-loader.js';

export interface AudioSource {
  src: string;
  type: string;
  bitrateKbps?: number;
  bytes?: number;
}

export interface AudioIndexEntry {
  id: string;
  dir?: string;
  title: string;
  letter?: string;
  role: 'cue' | 'bed' | 'narration' | 'archival';
  duration: number;
  loop: boolean;
  mixDb: number;
  sources: AudioSource[];
  credit: string;
  licence?: string;
  /** The historical recordings heard in it, and when. */
  archivalClips?: ArchivalClip[];
  key?: string;
  bpm?: number;
  loudness?: { inputLufs: number; outputLufs: number; targetLufs: number };
  present: boolean;
}

export interface AudioIndex {
  generatedAt: string;
  base: string;
  entries: AudioIndexEntry[];
}

export const audioIndex = contentBundle.shared.audio as AudioIndex;

const byId = new Map(audioIndex.entries.map((e) => [e.id, e]));

export const cueById = (id: string): AudioIndexEntry | undefined => byId.get(id);

/**
 * Absolute URLs for a cue, best first. The browser takes the first source it
 * can play, so Opus leads and AAC catches the rest.
 */
export function sourcesFor(
  entry: AudioIndexEntry,
  base = audioIndex.base,
): { src: string; type: string }[] {
  return entry.sources.map((s) => ({ src: `${base}${s.src}`, type: s.type }));
}
