import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { NarrativeBeat } from '../packs/schema/index.js';
import { BeatStepper } from './BeatStepper.js';

const beat = (title: string) => ({ id: title, title }) as NarrativeBeat;
const [a, b, c] = [beat('Mobilization'), beat('Liège holds'), beat('The wheel')];

it('says where the reader is, and names where each way leads', () => {
  const onStep = vi.fn();
  render(
    <BeatStepper
      position={{ previous: a, beat: b, next: c, number: 2, total: 3 }}
      onStep={onStep}
    />,
  );
  expect(screen.getByRole('navigation', { name: 'Beats' })).toHaveTextContent('Beat 2 of 3');
  fireEvent.click(screen.getByRole('button', { name: 'Previous: Mobilization' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next: The wheel' }));
  expect(onStep.mock.calls).toEqual([[a], [c]]);
});

it('keeps the keyboard on Next at the last beat, where it does nothing', () => {
  const onStep = vi.fn();
  render(
    <BeatStepper
      position={{ previous: b, beat: c, next: undefined, number: 3, total: 3 }}
      onStep={onStep}
    />,
  );
  const next = screen.getByRole('button', { name: 'Next' });
  expect(next).toHaveAttribute('aria-disabled', 'true');
  next.focus();
  expect(next).toHaveFocus();
  fireEvent.click(next);
  expect(onStep).not.toHaveBeenCalled();
});

it('offers both ways out of a gap, and is absent where there is nowhere to go', () => {
  const { container, rerender } = render(
    <BeatStepper
      position={{ previous: a, beat: undefined, next: b, number: 0, total: 3 }}
      onStep={() => {}}
    />,
  );
  expect(container).toHaveTextContent('Between beats');
  rerender(
    <BeatStepper
      position={{ previous: undefined, beat: a, next: undefined, number: 1, total: 1 }}
      onStep={() => {}}
    />,
  );
  expect(container).toBeEmptyDOMElement();
});
