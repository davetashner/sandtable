import { useMemo } from 'react';
import { useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import { spanOf } from '../../engine/spans.js';
import { packIndex, seed } from '../../packs/seed.js';
import { ClockGauges } from '../../ui/ClockGauges.js';
import { HumanCostLine } from '../../ui/HumanCostLine.js';
import { SupplyGauges } from '../../ui/SupplyGauges.js';
import { TallyGauges } from '../../ui/TallyGauges.js';
import { Timeline, type TimelineMarker, type TimelinePhase } from '../../ui/Timeline.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useTour } from '../tour/tour-context.js';
import { stripRange, useBranch, useFocus } from '../view/view.js';
import { onTheStrip, useMeanwhileContext } from './meanwhile.js';

export function TimelineSurface() {
  const branch = useBranch();
  const focus = useFocus();
  const meanwhile = useMeanwhileContext();
  const focusId = focus?.id;
  const phases = useMemo<TimelinePhase[]>(
    () =>
      seed.beats
        .filter((b) => (!b.branch || b.branch === branch.id) && (b.focus ?? undefined) === focusId)
        .map((b) => ({
          id: b.id,
          title: b.title,
          dateLabel: b.dateLabel,
          ...packIndex.spans.beats.get(b.id)!,
          ...(branch.kind === 'counterfactual' && b.branch === branch.id
            ? { hypothetical: true }
            : {}),
        })),
    [branch, focusId],
  );
  const controls = useViewStateControls();
  const { card: viewCard } = useViewState();
  const { frameBeat } = useFramingActions();
  const tour = useTour();
  const markers = useMemo<TimelineMarker[]>(() => {
    const events: TimelineMarker[] = (focus ? (focus.events ?? []) : seed.events)
      .filter((e) => e.significance === 'major' && (!e.branch || e.branch === branch.id))
      .map((e) => ({
        id: e.id,
        title: e.title,
        // A battle's own events are not in the campaign's index.
        at: spanOf(packIndex.spans.events, e.id, e.at ?? e.timeRange!.start).from,
        kind: 'event' as const,
      }));
    const tech: TimelineMarker[] = focus
      ? []
      : seed.tech
          .filter((t) => t.introduced.at)
          .map((t) => ({
            id: t.id,
            title: t.title,
            at: packIndex.spans.tech.get(t.id)!.from,
            kind: 'tech' as const,
          }));
    // The one marker family that is not suppressed inside a focus. The others
    // are the campaign's own furniture; "Meanwhile" is a layer that runs
    // alongside whatever window is on the strip, and the epilogue chapter is a
    // window drawn for it (ADR 0015).
    const science: TimelineMarker[] = seed.science
      .filter((c) => onTheStrip(c, stripRange(focus)) && meanwhile.active.has(c.field))
      .map((c) => ({
        id: c.id,
        title: c.title,
        at: packIndex.spans.science.get(c.id)!.from,
        kind: 'science' as const,
      }));
    const documents: TimelineMarker[] = focus
      ? []
      : seed.documents.map((d) => ({
          id: d.id,
          title: d.title,
          at: packIndex.spans.documents.get(d.id)!.from,
          kind: 'document' as const,
        }));
    const decisions: TimelineMarker[] = focus
      ? []
      : seed.decisions.map((d) => ({
          id: d.id,
          title: d.title,
          at: packIndex.spans.decisions.get(d.id)!.from,
          kind: 'decision' as const,
        }));
    return [...events, ...decisions, ...tech, ...science, ...documents];
  }, [branch, focus, meanwhile.active]);
  return (
    <footer className="surface surface--timeline" aria-label="Timeline">
      <Timeline
        title={focus ? focus.title : seed.pack.title}
        phases={phases}
        markers={markers}
        // The chapter opens in the dossier, so a card in front of it goes, and
        // so does a tour, which would otherwise be there in the chapter's place.
        onSelectPhase={(p) => {
          if (tour.pos) tour.exit();
          controls?.setCard(undefined);
          const beat = packIndex.beats.get(p.id);
          if (beat) frameBeat(beat);
        }}
        onSelectMarker={(m) => {
          if (
            m.kind === 'tech' ||
            m.kind === 'science' ||
            m.kind === 'document' ||
            m.kind === 'decision'
          )
            controls?.setCard(m.id);
        }}
      />
      {!focus && (
        <>
          <ClockGauges
            clocks={seed.clocks}
            selected={viewCard}
            onSelect={(id) => controls?.setCard(viewCard === id ? undefined : id)}
          />
          <TallyGauges
            tallies={seed.tallies}
            selected={viewCard}
            onSelect={(id) => controls?.setCard(viewCard === id ? undefined : id)}
          />
          <SupplyGauges
            lines={seed.supply}
            routes={seed.routes}
            label={(id) => packIndex.formations.get(id)?.short}
            selected={viewCard}
            onSelect={(id) => controls?.setCard(viewCard === id ? undefined : id)}
          />
          <HumanCostLine
            records={seed.casualties}
            spans={packIndex.spans.casualties}
            sides={seed.pack.sides}
            selected={viewCard}
            onSelect={(id) => controls?.setCard(viewCard === id ? undefined : id)}
          />
        </>
      )}
    </footer>
  );
}
