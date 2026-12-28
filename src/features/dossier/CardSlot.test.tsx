import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenCard } from '../view/useCard.js';

const setCard = vi.fn();
vi.mock('../../engine/ClockContext.js', () => ({ useViewStateControls: () => ({ setCard }) }));

const card = { kind: 'clock', card: { id: 'x:clock' } } as unknown as OpenCard;

async function mount() {
  const { CardSlot } = await import('./CardSlot.js');
  const { useCardViews } = await import('./dossier-card-loader.js');
  function Harness() {
    return <CardSlot card={card} views={useCardViews(true)} />;
  }
  return render(<Harness />);
}

beforeEach(() => {
  vi.resetModules();
  setCard.mockClear();
});
afterEach(() => {
  cleanup();
  vi.doUnmock('./DossierCard.js');
});

it('holds the place, with a way back, until the views arrive', async () => {
  vi.doMock('./DossierCard.js', () => ({ DossierCard: () => <p>the card</p> }));
  await mount();
  expect(screen.getByRole('status')).toHaveTextContent('Loading the card');
  fireEvent.click(screen.getByRole('button', { name: /Back to the narrative/ }));
  expect(setCard).toHaveBeenCalledWith(undefined);
  expect(await screen.findByText('the card')).toBeInTheDocument();
  expect(screen.queryByRole('status')).toBeNull();
});

it('says so when they do not, keeps the way back, and tries again when asked', async () => {
  vi.doMock('./DossierCard.js', () => {
    throw new Error('offline');
  });
  await mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  expect(screen.getByRole('button', { name: /Back to the narrative/ })).toBeInTheDocument();
  vi.doMock('./DossierCard.js', () => ({ DossierCard: () => <p>the card</p> }));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('the card')).toBeInTheDocument();
});
