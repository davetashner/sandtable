import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ClockProvider } from '../engine/ClockContext.js';
import { DAY } from '../engine/clock.js';
import { EntityLinkContext, type ResolveEntityRoute } from './entity-link-context.js';
import { Prose } from './Prose.js';

const range = { start: Date.UTC(1914, 7, 2), end: Date.UTC(1914, 7, 2) + 40 * DAY };

const renderProse = (md: string, resolve?: ResolveEntityRoute) =>
  render(
    <ClockProvider range={range} pack="1914-schlieffen-marne">
      {resolve ? (
        <EntityLinkContext.Provider value={resolve}>
          <Prose>{md}</Prose>
        </EntityLinkContext.Provider>
      ) : (
        <Prose>{md}</Prose>
      )}
    </ClockProvider>,
  );

describe('Prose', () => {
  it('turns an entity link into a card link with a working href', () => {
    window.history.replaceState(null, '', '/');
    renderProse('On 17 August [Lanrezac](person:lanrezac-charles) met the British.');
    const link = screen.getByRole('link', { name: 'Lanrezac' });
    expect(link.getAttribute('href')).toContain('card=person:lanrezac-charles');
    expect(link).toHaveClass('entity-link');
    expect(link.getAttribute('data-kind')).toBe('person');
  });

  it('opens the card on a plain click instead of navigating', () => {
    window.history.replaceState(null, '', '/');
    renderProse('[Joffre](person:joffre-joseph) sends the armies forward.');
    fireEvent.click(screen.getByRole('link', { name: 'Joffre' }), { button: 0 });
    expect(window.location.search).toContain('card=person:joffre-joseph');
  });

  it('routes battle links to focus and drops any open card', () => {
    window.history.replaceState(null, '', '/?card=1914:army-de-1');
    renderProse('Into the [Marne](1914:marne).', (id) =>
      id === '1914:marne' ? { kind: 'battle' } : { kind: 'card' },
    );
    const link = screen.getByRole('link', { name: 'Marne' });
    expect(link.getAttribute('data-kind')).toBe('battle');
    expect(link.getAttribute('href')).toContain('focus=1914:marne');
    expect(link.getAttribute('href')).not.toContain('card=');

    fireEvent.click(link, { button: 0 });
    const params = new URLSearchParams(window.location.search);
    expect(params.get('focus')).toBe('1914:marne');
    expect(params.has('card')).toBe(false);
  });

  it('routes event links to their timestamp and optional battle focus without setting card', () => {
    window.history.replaceState(null, '', '/?card=1914:historiography-langemarck-myth');
    const openCampaign = vi.fn();
    const openBattle = vi.fn();
    const atCampaign = Date.UTC(1914, 8, 3, 17);
    const atBattle = Date.UTC(1914, 9, 21, 0);
    renderProse(
      'See [removal](1914:event-lanrezac-relieved) and [Langemarck](1914:ypres-event-langemarck).',
      (id) => {
        if (id === '1914:event-lanrezac-relieved')
          return { kind: 'event', at: atCampaign, open: openCampaign };
        if (id === '1914:ypres-event-langemarck')
          return { kind: 'event', at: atBattle, battle: '1914:ypres', open: openBattle };
        return { kind: 'card' };
      },
    );

    const campaignLink = screen.getByRole('link', { name: 'removal' });
    expect(campaignLink.getAttribute('data-kind')).toBe('event');
    const campaignHref = new URLSearchParams(campaignLink.getAttribute('href')!);
    expect(campaignHref.get('t')).toBe('1914-09-03T17:00:00Z');
    expect(campaignHref.has('focus')).toBe(false);
    expect(campaignHref.has('card')).toBe(false);

    const battleLink = screen.getByRole('link', { name: 'Langemarck' });
    expect(battleLink.getAttribute('data-kind')).toBe('event');
    const battleHref = new URLSearchParams(battleLink.getAttribute('href')!);
    expect(battleHref.get('t')).toBe('1914-10-21T00:00:00Z');
    expect(battleHref.get('focus')).toBe('1914:ypres');
    expect(battleHref.has('card')).toBe(false);

    // Modified click lets the browser follow href instead of intercepting.
    fireEvent.click(campaignLink, { button: 0, ctrlKey: true });
    expect(openCampaign).not.toHaveBeenCalled();

    fireEvent.click(campaignLink, { button: 0 });
    expect(openCampaign).toHaveBeenCalledTimes(1);
    fireEvent.click(battleLink, { button: 0 });
    expect(openBattle).toHaveBeenCalledTimes(1);
  });

  it('routes place links to map location without writing card= into the URL', () => {
    window.history.replaceState(null, '', '/');
    const locate = vi.fn();
    renderProse('At [Pearl Harbor](place:pearl-harbor) the fleet lay moored.', (id) =>
      id === 'place:pearl-harbor' ? { kind: 'place', locate } : { kind: 'card' },
    );
    const link = screen.getByRole('link', { name: 'Pearl Harbor' });
    expect(link.getAttribute('data-kind')).toBe('place');
    expect(link.getAttribute('href')).toMatch(/#map$/);
    expect(link.getAttribute('href')).not.toContain('card=');

    // Modified click does not call locate.
    fireEvent.click(link, { button: 0, metaKey: true });
    expect(locate).not.toHaveBeenCalled();

    fireEvent.click(link, { button: 0 });
    expect(locate).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(window.location.search).has('card')).toBe(false);
  });

  it('routes pack links to ?pack=<slug> and leaves click navigation unintercepted', () => {
    window.history.replaceState(null, '', '/');
    renderProse(
      'Earlier in the [1917 pack](1917-russian-revolution:pack) and [1915](1915:pack).',
      (id) => {
        if (id === '1917-russian-revolution:pack')
          return { kind: 'pack', pack: '1917-russian-revolution' };
        if (id === '1915:pack') return { kind: 'pack', pack: '1915-attrition' };
        return { kind: 'card' };
      },
    );

    const link1917 = screen.getByRole('link', { name: '1917 pack' });
    expect(link1917.getAttribute('data-kind')).toBe('pack');
    expect(link1917.getAttribute('href')).toBe('?pack=1917-russian-revolution');
    const link1915 = screen.getByRole('link', { name: '1915' });
    expect(link1915.getAttribute('data-kind')).toBe('pack');
    expect(link1915.getAttribute('href')).toBe('?pack=1915-attrition');

    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link1917.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(new URLSearchParams(window.location.search).has('card')).toBe(false);
  });

  it('recognises place and :pack links even without an app provider', () => {
    render(<Prose>From [Liège](place:liege) to [1917](1917-russian-revolution:pack).</Prose>);
    const place = screen.getByRole('link', { name: 'Liège' });
    expect(place.getAttribute('data-kind')).toBe('place');
    expect(place.getAttribute('href')).toBe('#map');

    const pack = screen.getByRole('link', { name: '1917' });
    expect(pack.getAttribute('data-kind')).toBe('pack');
    expect(pack.getAttribute('href')).toBe('?pack=1917-russian-revolution');
  });

  it('leaves ordinary links alone and opens external ones in a new tab', () => {
    renderProse('See [the archive](https://example.org/item).');
    const link = screen.getByRole('link', { name: 'the archive' });
    expect(link).not.toHaveClass('entity-link');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('renders nothing for empty prose', () => {
    const { container } = renderProse('');
    expect(container).toBeEmptyDOMElement();
  });
});
