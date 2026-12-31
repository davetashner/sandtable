/**
 * Prose — the single place a Markdown string becomes DOM (sand-1l0.29).
 *
 * Every narrative surface renders through this so one rule holds everywhere:
 * a link whose target is an entity id routes according to what that entity is
 * (`EntityLinkContext`, `sand-y1s`):
 * - cards (people, formations, tech, science, documents, historiography,
 *   decisions, causal links, sources, …) open in the dossier via `?card=<id>`;
 * - battles enter their zoom-in via `?focus=<id>`, closing any open card;
 * - events seek the clock to their timestamp (and enter/leave focus as needed),
 *   closing any open card and highlighting the event on the map;
 * - places frame and ring the location on the map without polluting `?card=`;
 * - packs navigate to `?pack=<era>` so the browser loads that era's bundle.
 *
 * Every link is a real anchor with a working `href`, so a reader can copy it,
 * open it in a new tab, or middle-click it; plain clicks on in-pack targets are
 * intercepted in place so the clock, branch and zoom-in stay coherent.
 *
 * Raw HTML is never enabled (react-markdown escapes it) — the entity link is
 * ordinary Markdown link syntax, so authors need no HTML and the escaping
 * behaviour is unchanged.
 */
import { memo, useContext, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useViewState, useViewStateControls } from '../engine/ClockContext.js';
import { entityKind, isEntityHref } from '../engine/entity-links.js';
import { formatViewState } from '../engine/url-state.js';
import { EntityLinkContext } from './entity-link-context.js';
import './prose.css';

export interface EntityLinkProps {
  /** The entity id to open: card, battle zoom-in, event moment, map place, or era pack. */
  id: string;
  /** Accessible name, when the children are not text (a portrait). */
  label?: string | undefined;
  className?: string | undefined;
  children?: ReactNode;
}

/**
 * A link to an entity routed by kind through `EntityLinkContext`. Falls back
 * to plain navigation when no provider or URL binding is present (a static
 * render or a test without a provider).
 */
export function EntityLink({ id, label, className, children }: EntityLinkProps) {
  const controls = useViewStateControls();
  const slots = useViewState();
  const route = useContext(EntityLinkContext)(id);
  // Entering a battle or jumping to an event closes any open card, which would otherwise cover it.
  const { card: _card, pick: _pick, ...uncarded } = slots;

  let href: string;
  let dataKind: string;
  switch (route.kind) {
    case 'battle':
      dataKind = 'battle';
      href = formatViewState({ ...uncarded, focus: id });
      break;
    case 'event': {
      dataKind = 'event';
      const { focus: _focus, ...campaign } = uncarded;
      href = formatViewState(
        route.battle
          ? { ...campaign, t: route.at, focus: route.battle }
          : { ...campaign, t: route.at },
      );
      break;
    }
    case 'place':
      dataKind = 'place';
      href = `${formatViewState(slots)}#map`;
      break;
    case 'pack':
      dataKind = 'pack';
      href = formatViewState({ pack: route.pack });
      break;
    case 'card':
      dataKind = entityKind(id);
      href = formatViewState({ ...slots, card: id });
      break;
  }

  return (
    <a
      className={className ? `entity-link ${className}` : 'entity-link'}
      data-kind={dataKind}
      data-entity={id}
      href={href}
      {...(label ? { 'aria-label': label } : {})}
      onClick={(e) => {
        // Switching packs is a full page navigation so the target era bundle loads.
        if (route.kind === 'pack') return;
        // Let the browser handle new-tab, download and modified clicks.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        if (route.kind === 'place') {
          if (!route.locate) return;
          e.preventDefault();
          route.locate();
          return;
        }
        if (route.kind === 'event') {
          if (!route.open) return;
          e.preventDefault();
          route.open();
          return;
        }
        if (!controls) return;
        e.preventDefault();
        if (route.kind === 'battle') {
          controls.setCard(undefined);
          controls.setFocus(id);
        } else {
          controls.setCard(id);
        }
      }}
    >
      {children}
    </a>
  );
}

const ProseAnchor: Components['a'] = ({ node, href, children, ...rest }) => {
  void node;
  if (isEntityHref(href)) {
    return <EntityLink id={href!}>{children}</EntityLink>;
  }
  const external = href?.startsWith('http');
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      {...rest}
    >
      {children}
    </a>
  );
};

const COMPONENTS: Components = { a: ProseAnchor };

/**
 * react-markdown sanitises link targets and drops protocols it does not know,
 * which would silently delete every `person:…` href. Entity ids are ours and
 * never navigate on their own; everything else keeps the default sanitiser.
 */
const urlTransform = (url: string) => (isEntityHref(url) ? url : defaultUrlTransform(url));

/**
 * Render a Markdown string with entity links live.
 *
 * Memoised on the string, because parsing it is the most expensive thing the
 * dossier does. The links inside still follow the view: each `EntityLink`
 * subscribes to the URL slots for itself.
 */
export const Prose = memo(function Prose({ children }: { children: string | null | undefined }) {
  if (!children) return null;
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS} urlTransform={urlTransform}>
      {children}
    </Markdown>
  );
});
