// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settlement } from './Settlement';
import { TripScreen } from '../screens/TripScreen';
import { makeRound, player, holes, scoresFrom } from '../games/testFixtures';
import { listRounds } from '../storage';
import type { Round } from '../types';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function moneyRound(id = 'r1', over: Partial<Round> = {}): Round {
  const hs = holes(2);
  return {
    ...makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: 5 } },
      scores: scoresFrom(hs, { p1: [3, 3], p2: [4, 4], p3: [4, 4] }),
    }),
    id,
    course: 'Torrey Pines',
    status: 'finished',
    ...over,
  };
}

describe('Settlement payment actions', () => {
  it('toggles Paid on a round, collapses Venmo/Copy once settled, and shows All settled', async () => {
    const user = userEvent.setup();
    let current = moneyRound();
    const onChange = vi.fn((next: Round) => {
      current = next;
    });

    const { rerender } = render(<Settlement round={current} onChange={onChange} />);

    // Two transfers: Bo -> Al $10, Cy -> Al $10.
    const venmoLinks = screen.getAllByRole('link', { name: /Open Venmo/i });
    expect(venmoLinks).toHaveLength(2);
    expect(venmoLinks[0].getAttribute('href')).toContain('https://account.venmo.com/pay?txn=pay&amount=10');
    expect(venmoLinks[0].getAttribute('href')).toContain('Trunk%20-%20Torrey%20Pines');
    expect(venmoLinks[0].getAttribute('href')).not.toContain('+');
    expect(screen.queryByText('All settled')).toBeNull();

    // Mark first payment paid.
    const markBtns = screen.getAllByRole('button', { name: /Mark .* as paid/i });
    await user.click(markBtns[0]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(current.paid).toHaveLength(1);

    rerender(<Settlement round={current} onChange={onChange} />);
    expect(screen.getAllByRole('link', { name: /Open Venmo/i })).toHaveLength(1);
    expect(screen.queryByText('All settled')).toBeNull();

    // Mark second payment paid -> All settled appears, no Venmo links remain.
    await user.click(screen.getByRole('button', { name: /Mark .* as paid/i }));
    rerender(<Settlement round={current} onChange={onChange} />);
    expect(screen.getByRole('status').textContent).toBe('All settled');
    expect(screen.queryAllByRole('link', { name: /Open Venmo/i })).toHaveLength(0);

    // Unmark both -> round.paid is pruned back to undefined.
    const paidBtns = screen.getAllByRole('button', { name: /— paid$/i });
    await user.click(paidBtns[0]);
    rerender(<Settlement round={current} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /— paid$/i }));
    expect(current.paid).toBeUndefined();
  });

  it('copies one formatted payment line to the clipboard on the Zelle rail', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const round = moneyRound();
    render(<Settlement round={round} onChange={() => {}} />);

    await user.click(screen.getByRole('radio', { name: 'Zelle' }));
    const copyBtn = screen.getByRole('button', { name: /Copy Bo pays Al \$10/i });
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('Bo pays Al $10 (Torrey Pines)');
    expect(copyBtn.textContent).toBe('Copied ✓');
  });
});

describe('TripScreen payment actions', () => {
  it('persists Paid marks across reloads and preserves them when renaming the trip', async () => {
    const user = userEvent.setup();
    const trip = { id: 't1', name: 'Bandon' };
    const r1 = moneyRound('a', { trip, date: '2026-10-01', updatedAt: 1000 });
    localStorage.setItem('press.rounds.v1', JSON.stringify([r1]));

    const { unmount } = render(<TripScreen tripId="t1" onBack={() => {}} onOpenRound={() => {}} />);

    const venmo = screen.getAllByRole('link', { name: /Open Venmo/i })[0];
    expect(venmo.getAttribute('href')).toContain('Bandon');

    await user.click(screen.getByRole('button', { name: /Mark Bo pays Al \$10 as paid/i }));
    expect(listRounds()[0].trip?.paid).toEqual(['bo>al:1000']);

    // Rename the trip and verify the paid mark survives.
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByLabelText('Trip name');
    await user.clear(input);
    await user.type(input, 'Bandon Dunes');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(listRounds()[0].trip).toEqual({
      id: 't1',
      name: 'Bandon Dunes',
      paid: ['bo>al:1000'],
    });

    // Re-mount from localStorage: paid state is restored.
    unmount();
    render(<TripScreen tripId="t1" onBack={() => {}} onOpenRound={() => {}} />);
    expect(screen.getByRole('button', { name: /Bo pays Al \$10 — paid/i })).toBeTruthy();
  });

  it('saves a recipient Venmo handle locally and pre-fills recipients= in the Venmo link', async () => {
    const user = userEvent.setup();
    const round = moneyRound();
    render(<Settlement round={round} onChange={() => {}} />);

    await user.click(screen.getByRole('button', { name: /Venmo handles/i }));
    const input = screen.getByLabelText('Venmo handle for Al');
    await user.type(input, '@al-golf');
    await user.tab();

    const links = screen.getAllByRole('link', { name: /Open Venmo/i });
    expect(links).toHaveLength(2);
    expect(links[0].textContent).toBe('Venmo ›');
    expect(links[0].getAttribute('href')).toContain('recipients=al-golf');
    expect(screen.getAllByText('@al-golf')).toHaveLength(2);

    // Switch to Cash App rail: shows Cash App handles as a clean subtitle and pre-fills cash.app/$tag/amount.
    await user.click(screen.getByRole('radio', { name: 'Cash App' }));
    await user.click(screen.getByRole('button', { name: /Cash App \$cashtags/i }));
    const cashInput = screen.getByLabelText('Cash App tag for Al');
    await user.type(cashInput, '$algolf');
    await user.tab();

    const cashLinks = screen.getAllByRole('link', { name: /Open Cash App/i });
    expect(cashLinks).toHaveLength(2);
    expect(cashLinks[0].textContent).toBe('Cash App ›');
    expect(cashLinks[0].getAttribute('href')).toBe('https://cash.app/$algolf/10');
    expect(screen.getAllByText('$algolf')).toHaveLength(2);
  });

  it('splits a Bar Tab using round winnings and shows free-tab coverage', async () => {
    const user = userEvent.setup();
    const round = moneyRound();
    render(<Settlement round={round} onChange={() => {}} />);

    // Al +20, Bo -10, Cy -10. On a $60 tab ($20 each): Al pays $0 (covered), Bo & Cy pay $30 each.
    await user.click(screen.getByRole('tab', { name: 'Bar Tab' }));
    const tabInput = screen.getByLabelText('Total bar tab in dollars');
    await user.type(tabInput, '60');

    expect(screen.getByText('$0 · tab covered')).toBeTruthy();
    expect(screen.getAllByText('$30 to tab')).toHaveLength(2);
    expect(screen.getByText(/Tab covers all bets/)).toBeTruthy();
  });

  it('supports keyboard navigation on tabs and payment rail radiogroup, and shows clipboard errors', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });

    const round = moneyRound();
    render(<Settlement round={round} onChange={() => {}} />);

    const directTab = screen.getByRole('tab', { name: 'Direct Pay' });
    const barTab = screen.getByRole('tab', { name: 'Bar Tab' });
    expect(directTab.getAttribute('aria-controls')).toBe(
      screen.getByRole('tabpanel').getAttribute('id')
    );

    const venmoRadio = screen.getByRole('radio', { name: 'Venmo' });
    const zelleRadio = screen.getByRole('radio', { name: 'Zelle' });
    venmoRadio.focus();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(zelleRadio);
    expect(zelleRadio.getAttribute('aria-checked')).toBe('true');

    await user.click(screen.getByRole('button', { name: /Copy Bo pays Al \$10/i }));
    expect(screen.getByRole('alert').textContent).toMatch(/Couldn’t copy to clipboard/);

    directTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(barTab);
    expect(barTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(barTab.id);
  });
});
