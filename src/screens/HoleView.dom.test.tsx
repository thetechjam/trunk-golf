// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HoleView } from './HoleView';
import { makeRound, player, holes18 } from '../games/testFixtures';

/**
 * Fixing a wrong par on the hole. A course-search par off by one changes
 * every net score for the rest of the round, and the only fix used to be a
 * new round.
 */

const round = makeRound({ players: [player('p1', 'Al'), player('p2', 'Bo')], holes: holes18() });
const show = (onPar?: (holeNumber: number, par: number) => void) =>
  render(
    <HoleView
      round={round}
      hole={round.holes[2]}
      idx={2}
      dir="next"
      highlightId={null}
      holeComplete={round.holes.map(() => false)}
      onGo={() => {}}
      onScore={() => {}}
      onPickup={() => {}}
      onWolf={() => {}}
      onPresses={() => {}}
      onJunk={() => {}}
      onPar={onPar}
    />
  );

afterEach(cleanup);

describe('the hole’s par', () => {
  it('opens a picker rather than stepping on a tap, and writes the pick', () => {
    const calls: [number, number][] = [];
    show((h, p) => calls.push([h, p]));
    const par = screen.getByRole('button', { name: /^Par 4\. Change/ });
    fireEvent.click(par);
    expect(calls).toEqual([]);
    expect(par.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Par 5' }));
    expect(calls).toEqual([[3, 5]]);
    expect(screen.queryByRole('group', { name: 'Par for hole 3' })).toBeNull();
  });

  it('is plain text when the card cannot be edited', () => {
    show();
    expect(screen.queryByRole('button', { name: /Change this hole/ })).toBeNull();
    const par = document.querySelector('.hole-par');
    expect(par?.textContent).toContain('Par 4');
    expect(par?.querySelector('.hole-par-cue')).toBeNull();
    expect(par?.textContent).not.toContain('▾');
  });
});

describe('live Hole tab strips', () => {
  it('shows Match Play status and Skins carryover above the score rows', () => {
    const hs = holes18();
    const r = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['matchPlay', 'skins'],
      scores: {
        1: { p1: 4, p2: 4 }, // tied -> 1 carried into hole 2
        2: { p1: 4, p2: 4 }, // tied -> 2 carried into hole 3 (3 skins on the line)
      },
    });
    render(
      <HoleView
        round={r}
        hole={r.holes[2]}
        idx={2}
        dir="next"
        highlightId={null}
        holeComplete={r.holes.map((_, i) => i < 2)}
        onGo={() => {}}
        onScore={() => {}}
        onPickup={() => {}}
        onWolf={() => {}}
        onPresses={() => {}}
        onJunk={() => {}}
      />
    );
    expect(document.querySelector('.match-strip')?.textContent).toContain('Match Play');
    expect(document.querySelector('.skins-strip')?.textContent).toContain('3 skins on the line');
    expect(document.querySelector('.skins-strip')?.textContent).toContain('2 carried');
  });
});

describe('on-course HoleView ergonomics and ScoreChips ARIA', () => {
  it('shows a subtle edit cue on .hole-par-btn', () => {
    show(() => {});
    const par = screen.getByRole('button', { name: /^Par 4\. Change/ });
    expect(par.textContent).toContain('▾');
  });

  it('places JunkControls and BbbControls below .steppers', () => {
    const hs = holes18();
    const r = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['junk', 'bbb'],
    });
    const { container } = render(
      <HoleView
        round={r}
        hole={hs[0]}
        idx={0}
        dir="next"
        highlightId={null}
        holeComplete={hs.map(() => false)}
        onGo={() => {}}
        onScore={() => {}}
        onPickup={() => {}}
        onWolf={() => {}}
        onPresses={() => {}}
        onJunk={() => {}}
        onBbb={() => {}}
      />
    );
    const steppers = container.querySelector('.steppers')!;
    const junk = container.querySelector('.junk')!;
    const bbb = container.querySelector('.bbb')!;
    expect(steppers.compareDocumentPosition(junk) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(steppers.compareDocumentPosition(bbb) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('closes one player overflow drawer when another player opens theirs', () => {
    show();
    const alMore = screen.getByRole('button', { name: 'More scores for Al' });
    const boMore = screen.getByRole('button', { name: 'More scores for Bo' });
    expect(alMore.getAttribute('aria-controls')).toBeNull();

    fireEvent.click(alMore);
    expect(alMore.getAttribute('aria-expanded')).toBe('true');
    expect(alMore.getAttribute('aria-controls')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'All scores for Al' })).toBeTruthy();

    fireEvent.click(boMore);
    expect(alMore.getAttribute('aria-expanded')).toBe('false');
    expect(alMore.getAttribute('aria-controls')).toBeNull();
    expect(screen.queryByRole('group', { name: 'All scores for Al' })).toBeNull();
    expect(screen.getByRole('group', { name: 'All scores for Bo' })).toBeTruthy();
  });

  it('supports ArrowLeft/ArrowRight roving tabIndex in ScoreChips radiogroup', async () => {
    const user = userEvent.setup();
    show();
    const group = screen.getByRole('radiogroup', { name: "Al's score, par 4" });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1', '-1']);
    radios[0].focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1].getAttribute('tabindex')).toBe('0');
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(radios[0]);
  });

  it('ignores horizontal swipes starting within 24px of viewport edges and routes next via onNext', () => {
    const onGo = vi.fn();
    const onNext = vi.fn();
    const { container } = render(
      <HoleView
        round={round}
        hole={round.holes[2]}
        idx={2}
        dir="next"
        highlightId={null}
        holeComplete={round.holes.map(() => false)}
        onGo={onGo}
        onNext={onNext}
        onScore={() => {}}
        onPickup={() => {}}
        onWolf={() => {}}
        onPresses={() => {}}
        onJunk={() => {}}
      />
    );
    const hv = container.querySelector('.hole-view')!;
    // Edge swipe from left 10px -> ignored.
    fireEvent.touchStart(hv, { changedTouches: [{ clientX: 10, clientY: 200 }] });
    fireEvent.touchEnd(hv, { changedTouches: [{ clientX: 180, clientY: 200 }] });
    expect(onGo).not.toHaveBeenCalled();

    // Edge swipe from right edge -> ignored.
    const vw = window.innerWidth;
    fireEvent.touchStart(hv, { changedTouches: [{ clientX: vw - 10, clientY: 200 }] });
    fireEvent.touchEnd(hv, { changedTouches: [{ clientX: vw - 180, clientY: 200 }] });
    expect(onNext).not.toHaveBeenCalled();

    // Mid-screen swipe left -> calls onNext.
    fireEvent.touchStart(hv, { changedTouches: [{ clientX: 250, clientY: 200 }] });
    fireEvent.touchEnd(hv, { changedTouches: [{ clientX: 100, clientY: 200 }] });
    expect(onNext).toHaveBeenCalledTimes(1);

    // › button -> calls onNext.
    fireEvent.click(screen.getByRole('button', { name: 'Next hole' }));
    expect(onNext).toHaveBeenCalledTimes(2);
  });
});
