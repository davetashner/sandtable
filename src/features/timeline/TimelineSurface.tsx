import { useMemo } from 'react';
import { useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import { spanOf } from '../../engine/spans.js';
import { packIndex, seed } from '../../packs/seed.js';
import { InstrumentsStrip } from '../../ui/InstrumentsStrip.js';
import { MeanwhileFilter } from '../../ui/MeanwhileFilter.js';
import { Timeline, type TimelineMarker, type TimelinePhase } from '../../ui/Timeline.js';
import { useGoToBeat } from '../focus/useGoToBeat.js';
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
  const goToBeat = useGoToBeat();
  const markers = useMemo<TimelineMarker[]>(() => {
    const events: TimelineMarker[] = (focus ? (focus.events ?? []) : seed.events)
      .filter((e) => e.significance === 'major' && (!e.branch || e.branch === branch.id))
      .map((e) => {
        const when = e.at ?? e.timeRange!.start;
        return {
          id: e.id,
          title: e.title,
          // A battle's own events are not in the campaign's index.
          at: spanOf(packIndex.spans.events, e.id, when).from,
          when,
          kind: 'event' as const,
        };
      });
    const tech: TimelineMarker[] = focus
      ? []
      : seed.tech
          .filter((t) => t.introduced.at)
          .map((t) => ({
            id: t.id,
            title: t.title,
            at: packIndex.spans.tech.get(t.id)!.from,
            when: t.introduced.at!,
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
        when: c.at,
        kind: 'science' as const,
      }));
    const documents: TimelineMarker[] = focus
      ? []
      : seed.documents.map((d) => ({
          id: d.id,
          title: d.title,
          at: packIndex.spans.documents.get(d.id)!.from,
          when: d.date,
          kind: 'document' as const,
        }));
    const decisions: TimelineMarker[] = focus
      ? []
      : seed.decisions.map((d) => ({
          id: d.id,
          title: d.title,
          at: packIndex.spans.decisions.get(d.id)!.from,
          when: d.at,
          kind: 'decision' as const,
        }));
    return [...events, ...decisions, ...tech, ...science, ...documents];
  }, [branch, focus, meanwhile.active]);

  const supply = useMemo(
    () => ({
      lines: seed.supply,
      routes: seed.routes,
      label: (id: string) => packIndex.formations.get(id)?.short,
    }),
    [],
  );
  const casualties = useMemo(
    () => ({
      records: seed.casualties,
      spans: packIndex.spans.casualties,
      sides: seed.pack.sides,
    }),
    [],
  );

  return (
    <footer className="surface surface--timeline" aria-label="Timeline">
      <Timeline
        title={focus ? focus.title : seed.pack.title}
        phases={phases}
        markers={markers}
        filter={
          <MeanwhileFilter
            available={meanwhile.available}
            active={meanwhile.active}
            onToggle={meanwhile.toggle}
          />
        }
        onSelectPhase={(p) => goToBeat(p.id)}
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
        <InstrumentsStrip
          clocks={seed.clocks}
          tallies={seed.tallies}
          supply={supply}
          casualties={casualties}
          selected={viewCard}
          onSelect={(id) => controls?.setCard(viewCard === id ? undefined : id)}
        />
      )}
    </footer>
  );
}
