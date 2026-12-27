import { seed } from '../../packs/seed.js';

/**
 * The opening sequence (sand-1l0.26). It plays on a cold arrival only: a deep
 * link is someone coming for a particular moment, and putting a cinematic in
 * front of that would be rude. Skipping is remembered for the session, so a
 * reload during a reading session does not replay it — for this campaign only:
 * each era has a premise of its own, and having read one is not having read the
 * next.
 */
const OPENING_KEY = `sandtable:opening-seen:${seed.id}`;

export function openingSeen(): boolean {
  try {
    return window.sessionStorage.getItem(OPENING_KEY) === '1';
  } catch {
    return false; // private mode: show it, never crash
  }
}

export function rememberOpening() {
  try {
    window.sessionStorage.setItem(OPENING_KEY, '1');
  } catch {
    /* storage unavailable — the choice just does not survive a reload */
  }
}
