// @vitest-environment node
/**
 * Unit tests for `watchForLeaks` and `watchFontHealth` in
 * `scripts/lib/visual-scenes.mjs` (`sand-za6`).
 *
 * Uses a lightweight EventEmitter in place of a Playwright Page so request
 * lifecycle and failure diagnostics are exercised deterministically without
 * launching Chromium.
 */
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { watchFontHealth, watchForLeaks } from './lib/visual-scenes.mjs';

const ORIGIN = 'http://localhost:4179';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeRequest(url, { status = 200, headers = {}, serverAddr = null, failure = null } = {}) {
  return {
    url: () => url,
    failure: () => failure,
    response: async () =>
      status === null
        ? null
        : {
            status: () => status,
            headers: () => headers,
            serverAddr: async () => serverAddr,
          },
  };
}

describe('watchForLeaks', () => {
  it('ignores same-origin sprite fetches (including aborts), data:, and blob:, while catching port-prefix mismatches', async () => {
    const page = new EventEmitter();
    const leaks = new Map();
    const details = new Map();
    watchForLeaks(page, ORIGIN, leaks, { details });

    // Self-hosted sprites (`sand-4ft.1`) stay on the app's own origin even when
    // aborted by navigation or context close.
    page.emit(
      'requestfinished',
      fakeRequest(`${ORIGIN}/map/sprites/light.json`, {
        serverAddr: { ipAddress: '127.0.0.1', port: 4179 },
      }),
    );
    page.emit(
      'requestfailed',
      fakeRequest(`${ORIGIN}/map/sprites/dark.json`, {
        failure: { errorText: 'net::ERR_ABORTED' },
      }),
    );
    page.emit('requestfailed', fakeRequest('data:image/png;base64,abc'));
    page.emit('requestfailed', fakeRequest(`blob:${ORIGIN}/1234`));
    // Prefix-matching port must not be treated as same-origin.
    page.emit(
      'requestfailed',
      fakeRequest('http://localhost:41790/other.js', {
        failure: { errorText: 'net::ERR_CONNECTION_REFUSED' },
      }),
    );
    await flush();

    expect([...leaks.entries()]).toEqual([['http://localhost:41790', 1]]);
    expect([...details.get('http://localhost:41790').entries()]).toEqual([
      ['requestfailed (net::ERR_CONNECTION_REFUSED) http://localhost:41790/other.js', 1],
    ]);
  });

  it('counts finished foreign requests only when serverAddr() proves network contact', async () => {
    const page = new EventEmitter();
    const leaks = new Map();
    const details = new Map();
    watchForLeaks(page, ORIGIN, leaks, { details });

    // Fulfilled locally without network contact: serverAddr() is null.
    page.emit(
      'requestfinished',
      fakeRequest('https://protomaps.github.io/basemaps-assets/sprites/v4/light.json', {
        serverAddr: null,
      }),
    );
    // Contacted a real server: must be counted with status, IP, and URL.
    page.emit(
      'requestfinished',
      fakeRequest('https://example.org/data.json', {
        status: 200,
        serverAddr: { ipAddress: '93.184.216.34', port: 443 },
      }),
    );
    await flush();

    expect([...leaks.entries()]).toEqual([['https://example.org', 1]]);
    expect([...details.get('https://example.org').entries()]).toEqual([
      ['requestfinished (HTTP 200, 93.184.216.34) https://example.org/data.json', 1],
    ]);
  });

  it('counts all failed external requests (including aborts) and logs req.failure()', () => {
    const page = new EventEmitter();
    const leaks = new Map();
    const details = new Map();
    watchForLeaks(page, ORIGIN, leaks, { details });

    page.emit(
      'requestfailed',
      fakeRequest('https://protomaps.github.io/basemaps-assets/sprites/v4/light.json', {
        failure: { errorText: 'net::ERR_ABORTED' },
      }),
    );
    page.emit(
      'requestfailed',
      fakeRequest('https://protomaps.github.io/basemaps-assets/sprites/v4/light.png', {
        failure: { errorText: 'net::ERR_NAME_NOT_RESOLVED' },
      }),
    );
    page.emit(
      'requestfailed',
      fakeRequest('https://protomaps.github.io/basemaps-assets/sprites/v4/dark.png', {
        failure: null,
      }),
    );

    expect([...leaks.entries()]).toEqual([['https://protomaps.github.io', 3]]);
    expect([...details.get('https://protomaps.github.io').entries()]).toEqual([
      [
        'requestfailed (net::ERR_ABORTED) https://protomaps.github.io/basemaps-assets/sprites/v4/light.json',
        1,
      ],
      [
        'requestfailed (net::ERR_NAME_NOT_RESOLVED) https://protomaps.github.io/basemaps-assets/sprites/v4/light.png',
        1,
      ],
      [
        'requestfailed (unknown) https://protomaps.github.io/basemaps-assets/sprites/v4/dark.png',
        1,
      ],
    ]);
  });

  it('works without an explicit details map', () => {
    const page = new EventEmitter();
    const leaks = new Map();
    watchForLeaks(page, ORIGIN, leaks);

    page.emit(
      'requestfailed',
      fakeRequest('https://example.org/leak.js', {
        failure: { errorText: 'net::ERR_FAILED' },
      }),
    );

    expect([...leaks.entries()]).toEqual([['https://example.org', 1]]);
  });
});

describe('watchFontHealth', () => {
  it('tracks healthy self-hosted css and woff2 responses and ignores non-font or foreign paths', async () => {
    const page = new EventEmitter();
    const health = new Map();
    const failures = new Map();
    watchFontHealth(page, ORIGIN, health, { details: failures });

    page.emit(
      'requestfinished',
      fakeRequest(`${ORIGIN}/fonts/fonts.css`, {
        status: 200,
        headers: { 'content-length': '11441' },
      }),
    );
    page.emit(
      'requestfinished',
      fakeRequest(`${ORIGIN}/fonts/ibm-plex-sans-normal-var-latin.woff2`, {
        status: 200,
        headers: { 'content-length': '40240' },
      }),
    );
    // Non-font and foreign paths should be ignored.
    page.emit('requestfailed', fakeRequest(`${ORIGIN}/app/main.js`));
    page.emit('requestfailed', fakeRequest('https://fonts.gstatic.com/fonts/x.woff2'));
    await flush();

    expect(Object.fromEntries(health)).toEqual({ ok: 2, css: 1, woff2: 1 });
    expect(failures.size).toBe(0);
  });

  it('counts all failed font requests (including aborts), HTTP errors, and empty responses as bad with details', async () => {
    const page = new EventEmitter();
    const health = new Map();
    const failures = new Map();
    watchFontHealth(page, ORIGIN, health, { details: failures });

    page.emit(
      'requestfailed',
      fakeRequest(`${ORIGIN}/fonts/ibm-plex-sans-normal-var-cyrillic.woff2`, {
        failure: { errorText: 'net::ERR_ABORTED' },
      }),
    );
    page.emit(
      'requestfailed',
      fakeRequest(`${ORIGIN}/fonts/fonts.css`, {
        failure: { errorText: 'net::ERR_CONNECTION_REFUSED' },
      }),
    );
    page.emit(
      'requestfinished',
      fakeRequest(`${ORIGIN}/fonts/missing.woff2`, {
        status: 404,
        headers: { 'content-length': '9' },
      }),
    );
    page.emit(
      'requestfinished',
      fakeRequest(`${ORIGIN}/fonts/empty.woff2`, {
        status: 200,
        headers: { 'content-length': '0' },
      }),
    );
    await flush();

    expect(health.get('bad')).toBe(4);
    expect(Object.fromEntries(failures)).toEqual({
      'requestfailed (net::ERR_ABORTED) /fonts/ibm-plex-sans-normal-var-cyrillic.woff2': 1,
      'requestfailed (net::ERR_CONNECTION_REFUSED) /fonts/fonts.css': 1,
      'requestfinished (HTTP 404, 9B) /fonts/missing.woff2': 1,
      'requestfinished (HTTP 200, 0B) /fonts/empty.woff2': 1,
    });
  });

  it('works without an explicit details map', () => {
    const page = new EventEmitter();
    const health = new Map();
    watchFontHealth(page, ORIGIN, health);

    page.emit(
      'requestfailed',
      fakeRequest(`${ORIGIN}/fonts/missing.woff2`, {
        failure: { errorText: 'net::ERR_ABORTED' },
      }),
    );

    expect(Object.fromEntries(health)).toEqual({ bad: 1 });
  });
});
