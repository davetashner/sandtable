import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import { parseViewState } from '../../engine/url-state.js';
import { packIndex, seed } from '../../packs/seed.js';
import { OpeningSequence } from '../../ui/OpeningSequence.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useTour } from '../tour/tour-context.js';
import { OpeningCtx, type OpeningValue } from './opening-context.js';
import { openingSeen, rememberOpening } from './opening-seen.js';

/** Where "Begin the campaign" goes: `seed.beats` is in time order. */
const FIRST_BEAT = seed.beats.find(
  (b) => !b.focus && (!b.branch || b.branch === seed.pack.defaultBranch),
);

export function OpeningProvider({ children }: { children: ReactNode }) {
  const opening = seed.pack.opening;
  const controls = useViewStateControls();
  const tour = useTour();
  const clock = useClockControls();
  const { frameBeat } = useFramingActions();
  // Read the URL once, at mount: any slot means the viewer asked for something
  // specific, so the premise stands aside.
  const deepLinked = useRef<boolean | null>(null);
  if (deepLinked.current === null) {
    const v = parseViewState(typeof window === 'undefined' ? '' : window.location.search);
    deepLinked.current = Boolean(
      v.t !== undefined || v.card || v.focus || v.tour || v.pick || v.branch || v.layers?.length,
    );
  }
  const [dismissed, setDismissed] = useState(() => openingSeen());
  const showing = Boolean(opening) && !dismissed && !deepLinked.current;

  const dismiss = useCallback(() => {
    rememberOpening();
    setDismissed(true);
  }, []);

  const value = useMemo<OpeningValue>(
    () => ({ showing, camera: showing ? opening?.camera : undefined }),
    [showing, opening],
  );

  // The backstory the pack declares, if it has one. Falling back to the first
  // causal link is a guess — in this pack it lands on the wheel to the Marne,
  // which is the end of the story rather than its beginning — so `opening.chain`
  // names the chapter and the link to open (sand-1l0.32).
  const chain = opening?.chain;
  const chainCard = chain?.card ?? seed.links[0]?.id;
  const chainFocus = chain?.focus;
  return (
    <OpeningCtx.Provider value={value}>
      {children}
      {showing && opening && (
        <OpeningSequence
          opening={opening}
          sources={seed.sources}
          tourMinutes={tour.minutes}
          onPlay={
            seed.tours[0]
              ? () => {
                  dismiss();
                  tour.start();
                }
              : undefined
          }
          onBegin={() => {
            dismiss();
            if (!FIRST_BEAT) return;
            clock.seek(packIndex.spans.beats.get(FIRST_BEAT.id)!.from);
            frameBeat(FIRST_BEAT);
          }}
          onExplore={dismiss}
          {...(chain?.label ? { chainLabel: chain.label } : {})}
          {...(chain?.hint ? { chainHint: chain.hint } : {})}
          onChain={
            (chainCard || chainFocus) && controls
              ? () => {
                  dismiss();
                  // Focus first: the map flies to where the chain begins, then
                  // the card opens over it.
                  if (chainFocus) controls.setFocus(chainFocus);
                  if (chainCard) controls.setCard(chainCard);
                }
              : undefined
          }
          onClaim={
            opening.claim && controls
              ? () => {
                  dismiss();
                  controls.setCard(opening.claim!.card);
                }
              : undefined
          }
        />
      )}
    </OpeningCtx.Provider>
  );
}
