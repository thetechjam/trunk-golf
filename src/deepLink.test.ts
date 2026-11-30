import { describe, it, expect } from 'vitest';
import { gameFromSearch, withoutGame } from './deepLink';

describe('the ?game= link', () => {
  it('reads an app game id, or the scramble', () => {
    expect(gameFromSearch('?game=wolf')).toBe('wolf');
    expect(gameFromSearch('?game=bbb')).toBe('bbb');
    expect(gameFromSearch('?game=strokePlay')).toBe('strokePlay');
    expect(gameFromSearch('?utm_source=x&game=scramble')).toBe('scramble');
  });

  it('ignores what the app does not know: slugs, other words, nothing', () => {
    for (const s of ['', '?', '?game=', '?game=bingo-bango-bongo', '?game=Wolf', '?game=league', '?games=wolf']) {
      expect(gameFromSearch(s), s).toBeNull();
    }
  });

  it('comes out of the search, leaving the rest', () => {
    expect(withoutGame('?game=wolf')).toBe('');
    expect(withoutGame('?utm_source=rules&game=wolf')).toBe('?utm_source=rules');
    expect(withoutGame('?game=nonsense&x=1')).toBe('?x=1');
    expect(withoutGame('?x=1')).toBe('?x=1');
    expect(withoutGame('')).toBe('');
  });
});
