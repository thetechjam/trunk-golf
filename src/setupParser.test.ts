import { describe, it, expect } from 'vitest';
import { hasParsedContent, parseQuickSetup } from './setupParser';

describe('parseQuickSetup natural-language round parser', () => {
  it('parses players, course, games, and cash stakes from a classic 1st-tee prompt', () => {
    const res = parseQuickSetup('Me, Alex, Ben, Dan at Pebble Beach, $5 skins, $10 nassau');
    expect(res.players).toEqual(['Me', 'Alex', 'Ben', 'Dan']);
    expect(res.course).toBe('Pebble Beach');
    expect(res.games).toEqual(['skins', 'nassau']);
    expect(res.stakes).toEqual({ skins: 5, nassau: 10 });
    expect(res.stakeMode).toBe('cash');
    expect(hasParsedContent(res)).toBe(true);
  });

  it('parses 9-hole / back-9 rounds with Wolf, Junk, and suffix stakes', () => {
    const res = parseQuickSetup('Jesse, Sam, Al and Bo — back 9 Wolf $2 and Junk net');
    expect(res.players).toEqual(['Jesse', 'Sam', 'Al', 'Bo']);
    expect(res.holeCount).toBe(9);
    expect(res.nine).toBe('back');
    expect(res.games).toEqual(['wolf', 'junk']);
    expect(res.stakes).toEqual({ wolf: 2 });
    expect(res.useNet).toBe(true);
  });

  it('parses Sixes, Bingo Bango Bongo, and drinks / points stake modes', () => {
    const drinks = parseQuickSetup('Alex, Ben, Chris, Dan playing 6-6-6 and Bingo Bango Bongo for drinks');
    expect(drinks.players).toEqual(['Alex', 'Ben', 'Chris', 'Dan']);
    expect(drinks.games).toEqual(['bbb', 'sixes']);
    expect(drinks.stakeMode).toBe('drinks');

    const points = parseQuickSetup('Sarah & Mike at Torrey Pines, 18 holes 2 pts stableford');
    expect(points.players).toEqual(['Sarah', 'Mike']);
    expect(points.course).toBe('Torrey Pines');
    expect(points.holeCount).toBe(18);
    expect(points.games).toEqual(['stableford']);
    expect(points.stakes).toEqual({ stableford: 2 });
    expect(points.stakeMode).toBe('points');
  });

  it('handles spoken voice dictation without commas and with number words', () => {
    const res = parseQuickSetup(
      'Me Alex Ben and Dan at Pebble Beach nine holes five dollar skins ten dollar Nassau'
    );
    expect(res.players).toEqual(['Me', 'Alex', 'Ben', 'Dan']);
    expect(res.course).toBe('Pebble Beach');
    expect(res.holeCount).toBe(9);
    expect(res.games).toEqual(['skins', 'nassau']);
    expect(res.stakes).toEqual({ skins: 5, nassau: 10 });
    expect(res.stakeMode).toBe('cash');
  });

  it('returns empty when given blank input', () => {
    const res = parseQuickSetup('   ');
    expect(hasParsedContent(res)).toBe(false);
  });
});
