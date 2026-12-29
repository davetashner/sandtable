/**
 * A made-up historical recording, for tests. Nobody said this, and example.org
 * is nobody's archive.
 */
import type { ArchivalClip } from '../schema/index.js';

export const archivalClip = (over: Partial<ArchivalClip> = {}): ArchivalClip => ({
  id: 'test-speech',
  startSec: 12.5,
  endSec: 24,
  title: 'A test speech',
  speaker: 'A. Speaker',
  date: '1914-08-06',
  source: 'Example Sound Archive',
  archiveUrl: 'https://archive.example.org/test-speech',
  licence: 'Public domain: copyright expired',
  transcript: 'Dies ist eine Probe.',
  language: 'de',
  translation: 'This is a test.',
  ...over,
});
