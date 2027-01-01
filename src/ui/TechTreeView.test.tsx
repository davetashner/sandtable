import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { seed } from '../packs/seed.js';
import { colors, contrast } from '../styles/tokens.js';
import { TechTreeView } from './TechTreeView.js';

describe('<TechTreeView>', () => {
  it('renders the WWI innovation graph with unobstructed SVG paths and navigates into counter-innovation cards and CausalLinks', () => {
    const onOpenTech = vi.fn();
    const onOpenLink = vi.fn();
    const onBack = vi.fn();

    const { container } = render(
      <TechTreeView
        tech={seed.tech}
        links={seed.links}
        sources={seed.sources}
        onOpenTech={onOpenTech}
        onOpenLink={onOpenLink}
        onBack={onBack}
      />,
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Technology tree' })).toBeInTheDocument();

    // SVG connector layer renders one rounded orthogonal lane path per tech-to-tech CausalLink
    const paths = container.querySelectorAll('svg.tech-tree__edges path.tech-tree__edge-path');
    expect(paths.length).toBeGreaterThanOrEqual(15);
    for (const path of paths) {
      expect(path.getAttribute('d')).toMatch(/^M [\d.-]+ [\d.-]+ L /);
    }

    // Core WWI counter-innovation nodes render and navigate into their card details
    for (const id of [
      '1914:tech-tank-armour',
      '1914:tech-anti-tank-rifles',
      '1914:tech-gas-masks',
      '1914:tech-fighter-aircraft',
      '1914:tech-anti-aircraft-defence',
    ]) {
      const node = container.querySelector<HTMLButtonElement>(
        `button.tech-tree__node[data-node-id="${id}"]`,
      );
      expect(node, `expected node ${id}`).not.toBeNull();
      fireEvent.click(node!);
      expect(onOpenTech).toHaveBeenCalledWith(id);
    }

    // Hovering a node highlights its connected chain and marks unrelated nodes subdued
    const tankNode = container.querySelector<HTMLButtonElement>(
      'button.tech-tree__node[data-node-id="1914:tech-tank-armour"]',
    );
    const railNode = container.querySelector<HTMLButtonElement>(
      'button.tech-tree__node[data-node-id="1914:tech-railways-mobilization"]',
    );
    expect(railNode).not.toBeNull();
    fireEvent.mouseEnter(railNode!);
    expect(railNode).toHaveAttribute('data-active');
    expect(
      container.querySelector(
        'button.tech-tree__node[data-node-id="1914:tech-motor-transport-taxis"]',
      ),
    ).toHaveAttribute('data-related');
    expect(tankNode).toHaveAttribute('data-dimmed');
    fireEvent.mouseLeave(railNode!);
    expect(tankNode).not.toHaveAttribute('data-dimmed');

    // Clicking counter-innovation CausalLink claims opens CausalView
    const gasMasksClaim = screen.getByRole('button', {
      name: /The April 1915 chlorine release at Ypres triggered an immediate respirator race/,
    });
    fireEvent.click(gasMasksClaim);
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-tech-gas-to-masks');

    const antiTankClaim = screen.getByRole('button', {
      name: /Allied tanks—and the massed breakthrough at Cambrai/,
    });
    fireEvent.click(antiTankClaim);
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-tech-tank-to-anti-tank-rifles');

    const aaClaim = screen.getByRole('button', {
      name: /Armed fighters, airships and long-range bombers compelled belligerents/,
    });
    fireEvent.click(aaClaim);
    expect(onOpenLink).toHaveBeenCalledWith('1914:link-tech-fighters-to-aa');

    // Unlinked kit cards are tucked in a disclosure and remain navigable
    const disclosure = screen.getByText(/Other technology cards/);
    fireEvent.click(disclosure);
    const germanyKit = screen.getByRole('button', {
      name: /German Army kit \(1914\)/,
    });
    fireEvent.click(germanyKit);
    expect(onOpenTech).toHaveBeenCalledWith('1914:tech-kit-germany-1914');

    // Back button closes the tech tree card
    fireEvent.click(screen.getByRole('button', { name: /Back to the narrative/ }));
    expect(onBack).toHaveBeenCalled();
  });

  it('filters visible causal chains by technology field', () => {
    const { container } = render(
      <TechTreeView
        tech={seed.tech}
        links={seed.links}
        sources={seed.sources}
        onOpenTech={vi.fn()}
        onOpenLink={vi.fn()}
      />,
    );

    const allButton = screen.getByRole('button', { name: 'All' });
    expect(allButton).toHaveAttribute('aria-pressed', 'true');
    const totalLinks = container.querySelectorAll('.tech-tree__link-item').length;

    const railwaysFilter = screen.getByRole('button', { name: 'Railways' });
    fireEvent.click(railwaysFilter);
    expect(railwaysFilter).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('heading', { level: 3, name: 'Railways chains (1)' }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll('.tech-tree__link-item')).toHaveLength(1);

    // Clicking the active filter toggles back to All
    fireEvent.click(railwaysFilter);
    expect(allButton).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelectorAll('.tech-tree__link-item')).toHaveLength(totalLinks);
  });

  it('preserves WCAG AA contrast on subdued interactive nodes instead of dimming opacity', () => {
    const css = readFileSync('src/ui/tech-tree.css', 'utf8');
    // Subdued interactive node buttons must not reduce opacity below 1.
    const dimmedRule = /\.tech-tree__node\[data-dimmed\]\s*\{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(dimmedRule).not.toBe('');
    expect(dimmedRule).not.toMatch(/\bopacity\s*:/);

    // Subdued nodes use --muted text on --bg ground; verify >= 4.5:1 AA in both themes.
    for (const theme of ['light', 'dark'] as const) {
      expect(contrast(colors[theme].muted, colors[theme].bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors[theme].ink, colors[theme].panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors[theme].brass, colors[theme].panel)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('renders gracefully when an era has tech cards without links or no tech cards at all', () => {
    const onOpenTech = vi.fn();
    const { rerender } = render(
      <TechTreeView
        tech={[seed.tech[0]!]}
        links={[]}
        sources={seed.sources}
        onOpenTech={onOpenTech}
      />,
    );
    expect(screen.getByText(/No innovation-to-response links/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Railways and the mobilization timetable/ }),
    );
    expect(onOpenTech).toHaveBeenCalledWith(seed.tech[0]!.id);

    rerender(<TechTreeView tech={[]} links={[]} sources={seed.sources} onOpenTech={onOpenTech} />);
    expect(screen.getByText(/No technology cards are authored/)).toBeInTheDocument();
  });
});
