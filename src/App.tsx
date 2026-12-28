/**
 * Application shell.
 *
 * Three surfaces — one map, one dossier, one timeline (sand-neh.5) — driven by
 * one clock (sand-a55.8), topped by a single compact header bar (~52px) so the
 * whole workspace fits cleanly inside 100dvh on desktop (sand-vys.6).
 *
 * Nothing here subscribes to the ticking clock, and nothing here should: this
 * is the root, so a component in this file that reads `now` re-renders the
 * whole app on every animation frame (sand-vys.3).
 */
import { useEffect, useState } from 'react';
import { ClockProvider } from './engine/ClockContext.js';
import { NarrationContext, createNarrationChannel } from './engine/narration-context.js';
import { DecisionPauser } from './features/decisions/DecisionPauser.js';
import { DossierSurface } from './features/dossier/DossierSurface.js';
import { FocusBar } from './features/focus/FocusBar.js';
import { FocusController } from './features/focus/FocusController.js';
import { FramingProvider } from './features/framing/FramingProvider.js';
import { HighlightProvider } from './features/highlight/HighlightProvider.js';
import { CommandersProvider } from './features/map/CommandersProvider.js';
import { CommanderSwitch } from './features/map/CommanderSwitch.js';
import { MapSection } from './features/map/MapSection.js';
import { useOpening } from './features/opening/opening-context.js';
import { OpeningProvider } from './features/opening/OpeningProvider.js';
import { ScoreHost } from './features/score/ScoreHost.js';
import { MeanwhileProvider } from './features/timeline/MeanwhileProvider.js';
import { TimelineSurface } from './features/timeline/TimelineSurface.js';
import { TourProvider } from './features/tour/TourProvider.js';
import { TourStart } from './features/tour/TourStart.js';
import { RANGE, useFocus } from './features/view/view.js';
import type { Battle } from './packs/schema/index.js';
import { packIndex, seed } from './packs/seed.js';
import { BranchToggle } from './ui/BranchToggle.js';
import { CopyLink } from './ui/CopyLink.js';
import { ThemeToggle } from './ui/ThemeToggle.js';
import { IsBattleContext } from './ui/battle-context.js';

/** The tab, the history entry and the bookmark name the campaign, and the zoom-in. */
function useDocumentTitle(focus: Battle | undefined) {
  const title = [focus?.title, seed.pack.title, 'Sandtable'].filter(Boolean).join(' · ');
  useEffect(() => {
    document.title = title;
  }, [title]);
}

function AppShell() {
  // While the premise is up, the app behind it is inert: nothing under the
  // dialog takes focus or a click (sand-1l0.26).
  const { showing } = useOpening();
  // A zoom-in widens the reading rail (sand-neh.27); the shell is where both
  // columns are, so it is the element that carries the state.
  const zoomedIn = useFocus();
  useDocumentTitle(zoomedIn);
  return (
    <div className="app" inert={showing || undefined}>
      <header className="app__header">
        <div className="app__header-lead">
          <div className="app__brand-group">
            <h1 className="brand">
              {/* The name is on the link, not on whichever lockup the theme
                  happens to be showing: the light image carried the `alt`, and
                  in dark mode CSS takes it out of the accessibility tree, so the
                  first tab stop on the page — and the document's only h1 — had
                  no name at all (sand-pmz.4). Both images are decoration now. */}
              <a className="brand__link" href="/">
                <span className="visually-hidden">Sandtable</span>
                <img
                  className="brand__wordmark brand__wordmark--light"
                  src="/brand/wordmark-light.webp"
                  alt=""
                  aria-hidden="true"
                  width="872"
                  height="122"
                  decoding="async"
                />
                <img
                  className="brand__wordmark brand__wordmark--dark"
                  src="/brand/wordmark-dark.webp"
                  alt=""
                  aria-hidden="true"
                  width="859"
                  height="122"
                  decoding="async"
                />
              </a>
            </h1>
            <a className="app__atlas-link" href="/">
              All eras
            </a>
          </div>
          <span className="app__header-sep" aria-hidden="true" />
          <FocusBar />
        </div>
        <div className="app__header-controls">
          <BranchToggle branches={seed.pack.branches} defaultBranch={seed.pack.defaultBranch} />
          <TourStart />
          <div className="app__utility" role="group" aria-label="Workspace tools">
            <ScoreHost />
            <CommanderSwitch />
            <CopyLink />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <FocusController />

      <main className="app__main" data-focus={zoomedIn ? '' : undefined}>
        <MapSection />
        <DossierSurface />
        <DecisionPauser />
      </main>

      <TimelineSurface />
    </div>
  );
}

const isBattle = (id: string) => packIndex.battles.has(id);

export function App() {
  const [narration] = useState(createNarrationChannel);
  return (
    <ClockProvider range={RANGE} pack={seed.id}>
      <NarrationContext.Provider value={narration}>
        <TourProvider>
          <MeanwhileProvider>
            <CommandersProvider>
              <FramingProvider>
                <HighlightProvider>
                  <OpeningProvider>
                    <IsBattleContext.Provider value={isBattle}>
                      <AppShell />
                    </IsBattleContext.Provider>
                  </OpeningProvider>
                </HighlightProvider>
              </FramingProvider>
            </CommandersProvider>
          </MeanwhileProvider>
        </TourProvider>
      </NarrationContext.Provider>
    </ClockProvider>
  );
}
