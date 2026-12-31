import { createContext } from 'react';

/**
 * How an entity link in prose behaves when rendered or clicked (`sand-y1s`).
 *
 * `Prose` lives in `src/ui/` and does not read the loaded pack, while an id's
 * spelling does not always say what family it belongs to (`1941-pearl-harbor:oahu`
 * is a battle, `1914:schlieffen-marne` is a pack, `1914:ypres-event-langemarck`
 * is a battle sub-event). The app supplies a resolver through this context.
 */
export type EntityRoute =
  /** Open a dossier card (`?card=<id>`). */
  | { kind: 'card' }
  /** Enter a battle zoom-in (`?focus=<id>`, closing any open card). */
  | { kind: 'battle' }
  /**
   * Jump to a historical event: seek the clock to `at` (and enter `battle`
   * when the event lives on a battle's sub-timeline), closing any open card.
   */
  | {
      kind: 'event';
      at: number;
      battle?: string | undefined;
      open?: (() => void) | undefined;
    }
  /** Locate a place on the map (frame + highlight) without writing `?card=`. */
  | { kind: 'place'; locate?: (() => void) | undefined }
  /** Navigate to another era pack (`?pack=<pack>`), loading that era's bundle. */
  | { kind: 'pack'; pack: string };

export type ResolveEntityRoute = (id: string) => EntityRoute;

/**
 * Fallback used when `Prose` renders outside the app shell (unit tests,
 * component gallery, static renders): recognise `place:` and `<era>:pack` by
 * spelling alone and treat everything else as a dossier card.
 */
export const defaultEntityRoute: ResolveEntityRoute = (id) => {
  if (id.endsWith(':pack')) return { kind: 'pack', pack: id.slice(0, -':pack'.length) };
  if (id.startsWith('place:')) return { kind: 'place' };
  return { kind: 'card' };
};

export const EntityLinkContext = createContext<ResolveEntityRoute>(defaultEntityRoute);
