/** What the score and the narration both ask of an `<audio>` (ADR 0008). */
import { sourcesFor, type AudioIndexEntry } from '../packs/audio-index.js';

/**
 * The first source this browser says it can decode; they are listed best first.
 * When it will not vouch for any of them the first is still tried, because
 * `canPlayType` answers "maybe" at best and a wrong "no" should not mean silence.
 */
export function playableSrc(el: HTMLAudioElement, entry: AudioIndexEntry): string {
  const srcs = sourcesFor(entry);
  return (srcs.find((s) => el.canPlayType(s.type) !== '') ?? srcs[0])?.src ?? '';
}

export function play(el: HTMLAudioElement) {
  // Rejections are normal — an autoplay block, or a source not yet ready.
  // Nothing here is worth breaking the page over.
  try {
    const p: unknown = el.play();
    if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
  } catch {
    /* jsdom, and browsers that refuse: leave it silent */
  }
}
