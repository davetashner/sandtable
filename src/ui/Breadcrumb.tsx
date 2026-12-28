/**
 * Focus breadcrumb: campaign title (or "Campaign › Battle" with exit ✕ when
 * inside a zoom-in) paired with the floating chapter index popover. Sits
 * inline in the single compact header bar (sand-vys.6).
 */
import { useEffect, useRef } from 'react';
import type { Battle } from '../packs/schema/index.js';
import { ChapterIndex, kindLabel, type ChapterBeat } from './ChapterIndex.js';
import './breadcrumb.css';

export interface BreadcrumbProps {
  campaignTitle: string;
  battles: Battle[];
  focus: Battle | undefined;
  onEnter: (battleId: string) => void;
  onExit: () => void;
  /** Main campaign beats for the active branch, shown in the chapter popover. */
  beats?: ChapterBeat[] | undefined;
  /** Active beat id for highlighting inside the popover. */
  activeBeatId?: string | undefined;
  /** Jump to a main campaign beat from the popover. */
  onSelectBeat?: ((beatId: string) => void) | undefined;
}

export function Breadcrumb({
  campaignTitle,
  battles,
  focus,
  onEnter,
  onExit,
  beats,
  activeBeatId,
  onSelectBeat,
}: BreadcrumbProps) {
  const level = useRef<HTMLSpanElement>(null);
  const fromIndex = useRef(false);
  useEffect(() => {
    if (!focus || !fromIndex.current) return;
    fromIndex.current = false;
    level.current?.focus();
  }, [focus]);

  return (
    <nav className="crumbs" aria-label="Focus">
      <ol className="crumbs__trail">
        <li>
          {focus ? (
            <button type="button" className="crumbs__link" onClick={onExit}>
              {campaignTitle}
            </button>
          ) : (
            <span className="crumbs__current" aria-current="page">
              {campaignTitle}
            </span>
          )}
        </li>
        {focus && (
          <li>
            <span className="crumbs__sep" aria-hidden="true">
              ›
            </span>
            {/* `tabIndex={-1}`: a destination for focus, never a tab stop. */}
            <span className="crumbs__current" aria-current="page" ref={level} tabIndex={-1}>
              {focus.title}
            </span>
            <span className="crumbs__kind">{kindLabel(focus)}</span>
            <button
              type="button"
              className="crumbs__exit"
              onClick={onExit}
              aria-label="Back to the campaign"
              title="Back to the campaign (restores the campaign clock)"
            >
              ✕
            </button>
          </li>
        )}
      </ol>
      {!focus && (
        <ChapterIndex
          battles={battles}
          beats={beats}
          activeBeatId={activeBeatId}
          onSelectBeat={onSelectBeat}
          onEnter={(id) => {
            fromIndex.current = true;
            onEnter(id);
          }}
        />
      )}
    </nav>
  );
}
