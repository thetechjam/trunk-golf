// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderSite } from './render';
import { mountSideCalc } from './sideCalcPage';

const site = renderSite();
const bodyOf = (path: string) => /<body>([\s\S]*)<\/body>/.exec(site.get(path)!)![1];

const nassauBody = bodyOf('/games/nassau/');
const wolfBody = bodyOf('/games/wolf/');

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Nassau side-game calculator DOM', () => {
  beforeEach(() => {
    document.body.innerHTML = nassauBody;
  });

  it('starts hidden with a visible loading fallback and noscript link before mount, then removes fallback on mount', () => {
    const form = document.getElementById('side-calc') as HTMLFormElement;
    const fallback = document.getElementById('side-calc-fallback') as HTMLElement | null;
    expect(form.hidden).toBe(true);
    expect(form.dataset.game).toBe('nassau');
    expect(fallback).toBeTruthy();
    expect(fallback!.hidden).toBe(false);
    expect(fallback!.textContent).toMatch(/Loading calculator/);
    expect(nassauBody).toMatch(/<noscript>[\s\S]*href="\/\?game=nassau"[\s\S]*<\/noscript>/);

    mountSideCalc();
    expect(form.hidden).toBe(false);
    expect(document.getElementById('side-calc-fallback')).toBeNull();
  });

  it('starts with Front/Back/Overall unselected and refuses to calculate until all three are picked', async () => {
    const user = userEvent.setup();
    mountSideCalc();

    const form = document.getElementById('side-calc') as HTMLFormElement;
    expect(form.hidden).toBe(false);

    const out = document.getElementById('side-calc-out')!;
    expect(out.getAttribute('aria-live')).toBe('polite');
    expect(form.querySelectorAll('input[name^="nassau-"][type="radio"]:checked')).toHaveLength(1); // only mode=1v1

    await user.click(screen.getByRole('button', { name: 'Calculate' }));
    expect(out.textContent).toMatch(/Pick a result for Front 9, Back 9 and Overall 18/);
    expect((document.getElementById('side-calc-copy') as HTMLButtonElement).hidden).toBe(true);
  });

  it('calculates 1v1 Nassau with presses, clears stale output on input change, and copies summary', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const writeText = vi.fn(async () => {});

    mountSideCalc();

    const stake = screen.getByLabelText('Stake per bet ($)') as HTMLInputElement;
    await user.clear(stake);
    await user.type(stake, '5');

    const frontFs = screen.getByRole('group', { name: 'Front 9' });
    const backFs = screen.getByRole('group', { name: 'Back 9' });
    const overallFs = screen.getByRole('group', { name: 'Overall 18' });

    await user.click(within(frontFs).getByLabelText('Side A'));
    await user.click(within(backFs).getByLabelText('Halved'));
    await user.click(within(overallFs).getByLabelText('Side A'));

    const pressesA = screen.getByLabelText('Side A presses won') as HTMLInputElement;
    await user.clear(pressesA);
    await user.type(pressesA, '1');

    await user.click(screen.getByRole('button', { name: 'Calculate' }));

    const out = document.getElementById('side-calc-out')!;
    expect(out.textContent).toContain('+$15');
    expect(out.textContent).toContain('−$15');
    expect(out.textContent).toContain('Bo pays Al $15');

    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const copyBtn = screen.getByRole('button', { name: 'Copy summary' }) as HTMLButtonElement;
    expect(copyBtn.hidden).toBe(false);
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Bo pays Al $15'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied.'));

    // Changing any input clears stale output and hides Copy.
    await user.click(within(backFs).getByLabelText('Side B'));
    expect(out.textContent).toBe('');
    expect(copyBtn.hidden).toBe(true);

    // Zero storage / zero fetch.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('supports 2v2 mode and shows copy failure message when clipboard rejects', async () => {
    const user = userEvent.setup();
    mountSideCalc();

    await user.click(screen.getByLabelText('2v2'));
    expect(screen.getByLabelText('Side A player 1')).toBeTruthy();
    expect(screen.getByLabelText('Side B player 2')).toBeTruthy();

    await user.click(within(screen.getByRole('group', { name: 'Front 9' })).getByLabelText('Side A'));
    await user.click(within(screen.getByRole('group', { name: 'Back 9' })).getByLabelText('Side A'));
    await user.click(within(screen.getByRole('group', { name: 'Overall 18' })).getByLabelText('Side A'));

    await user.click(screen.getByRole('button', { name: 'Calculate' }));
    const out = document.getElementById('side-calc-out')!;
    // $5 * 3 bets = +$15 each for Al and Bo, -$15 each for Cy and Di.
    expect(out.textContent).toContain('+$15');
    expect(out.textContent).toContain('−$15');
    expect(out.textContent).toContain('2 payments settle it:');

    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      configurable: true,
    });
    await user.click(screen.getByRole('button', { name: 'Copy summary' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toMatch(/Couldn’t copy/)
    );
  });

  it('ignores stale clipboard resolution after an input edit clears the output', async () => {
    const user = userEvent.setup();
    let resolveCopy!: () => void;
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        })
    );
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    mountSideCalc();

    await user.click(within(screen.getByRole('group', { name: 'Front 9' })).getByLabelText('Side A'));
    await user.click(within(screen.getByRole('group', { name: 'Back 9' })).getByLabelText('Halved'));
    await user.click(within(screen.getByRole('group', { name: 'Overall 18' })).getByLabelText('Side A'));
    await user.click(screen.getByRole('button', { name: 'Calculate' }));

    await user.click(screen.getByRole('button', { name: 'Copy summary' }));
    expect(writeText).toHaveBeenCalledTimes(1);

    // Edit input before the clipboard promise resolves.
    await user.click(within(screen.getByRole('group', { name: 'Back 9' })).getByLabelText('Side B'));
    expect(screen.getByRole('status').textContent).toBe('');

    resolveCopy();
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('Wolf side-game calculator DOM', () => {
  beforeEach(() => {
    document.body.innerHTML = wolfBody;
  });

  it('starts hidden with a visible loading fallback and noscript link before mount, then removes fallback on mount', () => {
    const form = document.getElementById('side-calc') as HTMLFormElement;
    const fallback = document.getElementById('side-calc-fallback') as HTMLElement | null;
    expect(form.hidden).toBe(true);
    expect(form.dataset.game).toBe('wolf');
    expect(fallback).toBeTruthy();
    expect(fallback!.hidden).toBe(false);
    expect(fallback!.textContent).toMatch(/Loading calculator/);
    expect(wolfBody).toMatch(/<noscript>[\s\S]*href="\/\?game=wolf"[\s\S]*<\/noscript>/);

    mountSideCalc();
    expect(form.hidden).toBe(false);
    expect(document.getElementById('side-calc-fallback')).toBeNull();
  });

  it('shows and enables the partner selector immediately on initial mount so the first hole can pick Cy with zero prior clicks', async () => {
    const user = userEvent.setup();
    mountSideCalc();

    const partnerSelect = document.getElementById('wolf-partner') as HTMLSelectElement;
    const partnerField = partnerSelect.closest('.side-field') as HTMLElement;
    expect(partnerSelect.disabled).toBe(false);
    expect(partnerField.hidden).toBe(false);

    // Select Cy (index 2) immediately with zero prior radio clicks and add the hole.
    await user.selectOptions(partnerSelect, '2');
    expect(partnerSelect.value).toBe('2');
    await user.click(screen.getByRole('button', { name: 'Add hole' }));

    expect((screen.getByLabelText('Player 1 points') as HTMLInputElement).value).toBe('1');
    expect((screen.getByLabelText('Player 2 points') as HTMLInputElement).value).toBe('0');
    expect((screen.getByLabelText('Player 3 points') as HTMLInputElement).value).toBe('1');
    expect((screen.getByLabelText('Player 4 points') as HTMLInputElement).value).toBe('0');
  });

  it('logs holes with rotation, supports Undo, disables Undo on manual edit and 3/4-player switch, and settles accurately', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const writeText = vi.fn(async () => {});

    mountSideCalc();

    const p1Pts = () => screen.getByLabelText('Player 1 points') as HTMLInputElement;
    const p2Pts = () => screen.getByLabelText('Player 2 points') as HTMLInputElement;
    const p3Pts = () => screen.getByLabelText('Player 3 points') as HTMLInputElement;
    const p4Pts = () => screen.getByLabelText('Player 4 points') as HTMLInputElement;
    const wolfSelect = () => screen.getByLabelText('Current Wolf') as HTMLSelectElement;
    const addHole = () => screen.getByRole('button', { name: 'Add hole' }) as HTMLButtonElement;
    const undoHole = () => screen.getByRole('button', { name: 'Undo last hole' }) as HTMLButtonElement;
    const undoNote = () => document.getElementById('wolf-undo-note')!;

    expect(undoHole().disabled).toBe(true);
    expect(wolfSelect().value).toBe('0');

    // Hole 1: Al (0) picks partner Bo (1), Wolf won -> Al +1, Bo +1; Wolf advances to Bo (1).
    await user.click(addHole());
    expect(p1Pts().value).toBe('1');
    expect(p2Pts().value).toBe('1');
    expect(p3Pts().value).toBe('0');
    expect(p4Pts().value).toBe('0');
    expect(wolfSelect().value).toBe('1');
    expect(undoHole().disabled).toBe(false);

    // Hole 2: Bo (1) goes Lone Wolf (2 pts), Wolf won -> Bo +2 (total 3); Wolf advances to Cy (2).
    await user.click(screen.getByLabelText('Lone Wolf (2 pts)'));
    expect((screen.getByLabelText('Wolf’s partner') as HTMLSelectElement).disabled).toBe(true);
    await user.click(addHole());
    expect(p2Pts().value).toBe('3');
    expect(wolfSelect().value).toBe('2');

    // Undo Hole 2 -> Bo back to 1, Wolf back to Bo (1).
    await user.click(undoHole());
    expect(p2Pts().value).toBe('1');
    expect(wolfSelect().value).toBe('1');
    expect(undoHole().disabled).toBe(false);

    // Manual edit disables Undo with a clear visible note.
    await user.clear(p1Pts());
    await user.type(p1Pts(), '4');
    expect(undoHole().disabled).toBe(true);
    expect(undoNote().textContent).toMatch(/undo is disabled/i);

    // Log another hole as Blind Wolf (3 pts) so Undo becomes enabled again, then switch to 3 players.
    await user.click(screen.getByLabelText('Blind Wolf (3 pts)'));
    await user.click(addHole()); // Wolf was Bo (1) -> Bo +3 (4), activeWolf becomes Cy (2)
    await user.click(addHole()); // Wolf was Cy (2) -> Cy +3 (3), activeWolf becomes Di (3)
    expect(wolfSelect().value).toBe('3');
    expect(undoHole().disabled).toBe(false);

    // Switching 4 -> 3 players resets Undo stack and wraps activeWolf (3 % 3 = 0).
    await user.click(screen.getByLabelText('3 players'));
    expect(undoHole().disabled).toBe(true);
    expect(undoNote().textContent).toMatch(/undo history reset/i);
    expect(wolfSelect().value).toBe('0');
    expect(screen.queryByLabelText('Player 4 points')).toBeNull();

    // Settle 3-player round: Al=4, Bo=4, Cy=3 at $2/pt -> total=11 ->
    // Al: 2*(12-11)=+$2, Bo: +$2, Cy: 2*(9-11)=-$4 -> Cy pays Al $2, Cy pays Bo $2.
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    const out = document.getElementById('side-calc-out')!;
    expect(out.textContent).toContain('+$2');
    expect(out.textContent).toContain('−$4');
    expect(out.textContent).toContain('Cy pays Al $2');
    expect(out.textContent).toContain('Cy pays Bo $2');

    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await user.click(screen.getByRole('button', { name: 'Copy summary' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Wolf ($2/pt)'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied.'));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
