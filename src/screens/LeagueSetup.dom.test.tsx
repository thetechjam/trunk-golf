// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LeagueSetup } from './LeagueSetup';
import type { Round, SavedCourse } from '../types';
import { refuseStorageKey } from '../testQuota';
import { resetFindCourses } from '../courses/findCourses';
import { resetSnapshot, SNAPSHOT_URL } from '../courses/snapshot';
import { listCourses } from '../storage';

/**
 * League handicaps on the League Setup screen.
 *
 * League handicaps are the league's own stroke counts — 90% of a player's
 * recent average over par, kept by the league director — not a Handicap Index
 * to be converted against the course. The screen used to offer the Index route
 * once a slope and rating were known, which turned every league handicap into
 * the wrong number; it now asks for a stroke count, always.
 */

const holes = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5].map((par, i) => ({
  number: i + 1,
  par,
  strokeIndex: [7, 3, 15, 1, 9, 17, 5, 11, 13, 8, 18, 2, 4, 10, 16, 6, 12, 14][i],
}));

/** An eighteen-hole course with eighteen-hole figures — what league nights use. */
const course: SavedCourse = {
  id: 'c1',
  name: 'Thursday Night Muni',
  holes,
  slope: 113,
  rating: 72,
};

const show = (saved: SavedCourse[] = [course]) => {
  localStorage.setItem('press.courses.v1', JSON.stringify(saved));
  const started: Round[] = [];
  render(<LeagueSetup onCancel={() => {}} onStart={(r) => started.push(r)} />);
  return started;
};

const loadCourse = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(document.querySelector('.saved-course-load')!);

const hcpFields = () => screen.getAllByPlaceholderText('HCP');
const nameFields = () => document.querySelectorAll<HTMLInputElement>('.player-name');

async function fillFour(user: ReturnType<typeof userEvent.setup>, values: number[]) {
  const names = ['Al', 'Bo', 'Cy', 'Di'];
  for (const [i, field] of [...nameFields()].entries()) await user.type(field, names[i]);
  for (const [i, field] of hcpFields().entries()) await user.type(field, String(values[i]));
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('league handicaps', () => {
  it('asks for a stroke count, not an Index, even on a rated course', async () => {
    const user = userEvent.setup();
    show();
    await loadCourse(user);
    expect(hcpFields()).toHaveLength(4);
    expect(screen.queryByPlaceholderText('Index')).toBeNull();
    expect(screen.queryByText('Slope')).toBeNull();
  });

  it('starts off the stroke counts and carries no rating to convert them', async () => {
    const user = userEvent.setup();
    const started = show();
    await loadCourse(user);
    await fillFour(user, [4, 9, 6, 12]);
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(started).toHaveLength(1);
    const [round] = started;
    expect(round.players.map((p) => p.handicap)).toEqual([4, 9, 6, 12]);
    expect(round.slope).toBeUndefined();
    expect(round.rating).toBeUndefined();
  });

  it('puts the lower handicap of each team in the A match, and says so first', async () => {
    const user = userEvent.setup();
    const started = show();
    // Team 1 typed the wrong way round: Bo (3) in B, Al (9) in A.
    await fillFour(user, [9, 3, 6, 12]);
    expect(screen.getByText(/Bo has the lower handicap, so plays A/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    const [round] = started;
    const name = (id: string) => round.players.find((p) => p.id === id)!.name;
    const [t1, t2] = round.options.league!.teams;
    expect([name(t1.aId), name(t1.bId)]).toEqual(['Bo', 'Al']);
    expect([name(t2.aId), name(t2.bId)]).toEqual(['Cy', 'Di']);
    // And the card lists them in their new slots.
    expect(round.players.map((p) => p.name)).toEqual(['Bo', 'Al', 'Cy', 'Di']);
  });

  it('asks for a handicap when one is blank', async () => {
    const user = userEvent.setup();
    const started = show([{ id: 'c2', name: 'Unrated Muni', holes }]);
    await loadCourse(user);
    for (const [i, field] of [...nameFields()].entries())
      await user.type(field, ['Al', 'Bo', 'Cy', 'Di'][i]);
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(
      screen.getByText('Enter a handicap for every player — league scoring needs it.')
    ).toBeTruthy();
    expect(started).toHaveLength(0);
  });
});

describe('a team one player short', () => {
  it('starts with the absent slot empty and only the players who are there', async () => {
    const user = userEvent.setup();
    const started = show();
    await user.click(screen.getAllByRole('button', { name: 'Playing a player short?' })[0]);
    await user.click(screen.getByRole('button', { name: 'B absent' }));
    // Al (A), the missing Bo (named but no handicap), Cy and Di.
    const names = [...nameFields()];
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await user.type(names[2], 'Cy');
    await user.type(names[3], 'Di');
    const hcps = hcpFields(); // three: the absent slot has none
    expect(hcps).toHaveLength(3);
    await user.type(hcps[0], '6');
    await user.type(hcps[1], '2');
    await user.type(hcps[2], '8');
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(started).toHaveLength(1);
    const [round] = started;
    expect(round.players.map((p) => p.name)).toEqual(['Al', 'Cy', 'Di']);
    const t1 = round.options.league!.teams[0];
    expect(t1.bId).toBe('');
    expect(t1.absent).toBe('b');
    expect(t1.absentName).toBe('Bo');
  });
});

describe('working out a handicap', () => {
  it('applies 70% for a player with fewer than three matches, and fills it in on request', async () => {
    const user = userEvent.setup();
    show();
    await user.type(nameFields()[0], 'Sub');
    await user.click(screen.getByRole('button', { name: /Work out handicap/ }));
    await user.type(screen.getByLabelText('Average over par for Sub'), '6');
    // 0 matches is the default: 6 × 70% = 4.2 → 4.
    await user.click(screen.getByRole('button', { name: /Use 4/ }));
    expect((hcpFields()[0] as HTMLInputElement).value).toBe('4');
  });

  it('applies 90% once they have three or more', async () => {
    const user = userEvent.setup();
    show();
    await user.type(nameFields()[0], 'Sub');
    await user.click(screen.getByRole('button', { name: /Work out handicap/ }));
    await user.type(screen.getByLabelText('Average over par for Sub'), '6');
    await user.click(screen.getByRole('button', { name: '3+' }));
    expect(screen.getByRole('button', { name: /Use 5/ })).toBeTruthy(); // 5.4 → 5
  });

  it("hints at a regular's number from league nights on this phone, without filling it in", async () => {
    const hs = holes.slice(0, 9);
    const night = (id: string, date: string): Round => ({
      id,
      date,
      createdAt: 0,
      updatedAt: 0,
      players: [
        { id: 'x1', name: 'Al', handicap: 5 },
        { id: 'x2', name: 'Bo', handicap: 5 },
        { id: 'x3', name: 'Cy', handicap: 5 },
        { id: 'x4', name: 'Di', handicap: 5 },
      ],
      holes: hs,
      games: [],
      options: {
        useNet: false,
        stakes: {},
        league: {
          pointsPerMatch: 1,
          teams: [
            { aId: 'x1', bId: 'x2' },
            { aId: 'x3', bId: 'x4' },
          ],
        },
      } as Round['options'],
      // Al is 6 over par each night: one over on six holes.
      scores: Object.fromEntries(
        hs.map((h, i) => [h.number, { x1: h.par + (i < 6 ? 1 : 0), x2: h.par, x3: h.par, x4: h.par }])
      ),
      wolf: {},
      status: 'finished',
    });
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify(['2026-05-01', '2026-05-08', '2026-05-15'].map((d, i) => night(`r${i}`, d)))
    );
    const user = userEvent.setup();
    show();
    await user.type(nameFields()[0], 'Al');
    // Three nights, so 90% of +6 = 5.4 → 5.
    expect(screen.getByText(/Last 3 league nights here/).textContent).toContain('plays off 5');
    expect((hcpFields()[0] as HTMLInputElement).value).toBe('');
  });
});

describe("a brand-new player's first night", () => {
  it('starts with no handicap for them, to be set from tonight', async () => {
    const user = userEvent.setup();
    const started = show();
    await fillFour(user, [4, 9, 6, 12]);
    // Clear Di's number, then mark it as set from tonight.
    await user.clear(hcpFields()[3]);
    await user.click(screen.getAllByRole('button', { name: /Work out handicap/ })[0]);
    await user.click(screen.getByRole('button', { name: /Set it from tonight/ }));
    expect(screen.getByRole('button', { name: /set from tonight's score/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(started).toHaveLength(1);
    const [round] = started;
    const di = round.players.find((p) => p.name === 'Di')!;
    expect(di.handicap).toBeUndefined();
    expect(round.options.league!.firstNight).toEqual([di.id]);
  });
});

/** The same pinned bar as Setup, for the same reason — see `Setup.dom.test.tsx`. */
describe('the pinned Start bar', () => {
  it('keeps the button and any refusal in it, announced', async () => {
    const user = userEvent.setup();
    const started = show();
    const cta = screen.getByRole('button', { name: /Start League Round/ });
    expect(cta.closest('.screen-foot')).not.toBeNull();

    await user.click(cta);
    expect(started).toHaveLength(0);
    const error = document.querySelector('.screen-foot .error')!;
    expect(error).not.toBeNull();
    expect(error.getAttribute('role')).toBe('alert');
  });
});

describe('saving a league course the phone cannot store', () => {
  it('says so and does not claim the course was saved', async () => {
    const user = userEvent.setup();
    show([]);
    await user.type(document.querySelector('.course-search input')!, 'Thursday');
    await user.click(screen.getByRole('button', { name: /Pars & Stroke Index/ }));
    const restore = refuseStorageKey('press.courses.v1');
    try {
      await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));
      expect(screen.getByRole('alert').textContent).toMatch(/wasn’t kept/);
      expect(screen.queryByText(/Saved "Thursday"/)).toBeNull();
      // Seeded empty before the refusal. The save must not have added the course.
      expect(JSON.parse(localStorage.getItem('press.courses.v1') ?? 'null')).toEqual([]);
    } finally {
      restore();
    }
  });
});

describe('deleting a saved course the phone refuses', () => {
  it('says so instead of throwing, and keeps the course', async () => {
    const user = userEvent.setup();
    show();
    const restore = refuseStorageKey('press.courses.v1');
    try {
      await user.click(screen.getByRole('button', { name: `Delete saved course ${course.name}` }));
      await user.click(
        screen.getByRole('button', { name: `Tap again to delete saved course ${course.name}` })
      );
      expect(screen.getByRole('alert').textContent).toMatch(/wasn’t deleted/);
    } finally {
      restore();
    }
    expect(JSON.parse(localStorage.getItem('press.courses.v1')!)).toHaveLength(1);
  });
});

describe('saving a course loaded to play one nine', () => {
  const storedCourses = (): SavedCourse[] => JSON.parse(localStorage.getItem('press.courses.v1')!);

  it('keeps the whole eighteen and its rating, with the par corrected on screen', async () => {
    const user = userEvent.setup();
    show();
    await loadCourse(user);
    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    await user.click(screen.getByRole('button', { name: /Pars & Stroke Index/ }));
    // Hole 12 is a par 3 on the card; one tap moves it on.
    await user.click(screen.getByRole('button', { name: /^Par for hole 12: / }));
    await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));

    const [kept] = storedCourses();
    expect(kept.id).toBe('c1');
    expect(kept.holes.map((h) => h.number)).toEqual(holes.map((h) => h.number));
    // The eighteen's own stroke indexes, not the nine's 1–9.
    expect(kept.holes.map((h) => h.strokeIndex)).toEqual(holes.map((h) => h.strokeIndex));
    expect(kept.holes[11].par).not.toBe(holes[11].par);
    expect(kept.holes.filter((_, i) => i !== 11).map((h) => h.par)).toEqual(
      holes.filter((_, i) => i !== 11).map((h) => h.par)
    );
    expect(kept.rating).toBe(72);
    expect(kept.slope).toBe(113);
    expect(screen.getByText('Saved "Thursday Night Muni" — all 18 holes')).toBeTruthy();
  });

  it('carries a re-ranked stroke index into the eighteen’s numbers', async () => {
    const user = userEvent.setup();
    show();
    await loadCourse(user);
    await user.click(screen.getByRole('button', { name: /Pars & Stroke Index/ }));
    // Front nine SIs 7,3,15,1,9,17,5,11,13 rank 4,2,8,1,5,9,3,6,7. Swap holes
    // 1 and 2 (ranks 4 and 2).
    const si = (n: number) => screen.getByLabelText(`Stroke index for hole ${n}`);
    await user.clear(si(1));
    await user.type(si(1), '2');
    await user.clear(si(2));
    await user.type(si(2), '4');
    await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));

    const [kept] = storedCourses();
    expect(kept.holes.map((h) => h.strokeIndex)).toEqual([
      3, 7, ...holes.slice(2).map((h) => h.strokeIndex),
    ]);
  });

  it('will not put a different nine over a saved eighteen of the same name', async () => {
    const user = userEvent.setup();
    show();
    await user.type(document.querySelector('.course-search input')!, 'thursday night muni');
    await user.click(screen.getByRole('button', { name: /Pars & Stroke Index/ }));
    await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));

    expect(screen.getByRole('alert').textContent).toMatch(
      /already saved with 18 holes.*different name/
    );
    expect(storedCourses()).toEqual([course]);
  });
});

describe('two players under one name', () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>, names: string[]) => {
    for (const [i, field] of [...nameFields()].entries()) await user.type(field, names[i]);
    for (const [i, field] of hcpFields().entries()) await user.type(field, String([4, 9, 6, 12][i]));
  };

  it('are stopped at Start, since the season standings would add them up as one', async () => {
    const user = userEvent.setup();
    const started = show();
    await fill(user, ['Mike', 'Bo', 'Cy', ' mike ']);
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(started).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(
      /Two players are called Mike — add an initial to one of them/
    );
  });

  it('counts a name merged into another as that name', async () => {
    localStorage.setItem('press.aliases.v1', JSON.stringify({ mikey: 'Mike' }));
    const user = userEvent.setup();
    const started = show();
    await fill(user, ['Mike', 'Bo', 'Cy', 'Mikey']);
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(started).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/Two players are called Mike/);
  });
});

describe('league setup polish & presets', () => {
  it('remembers the last league course and offers a 1-tap Last week team chip', async () => {
    const hs = holes.slice(0, 9);
    const past: Round = {
      id: 'past-lg',
      course: 'Thursday Night Muni',
      date: '2026-06-04',
      createdAt: 0,
      updatedAt: 0,
      players: [
        { id: 'x1', name: 'Jesse', handicap: 5 },
        { id: 'x2', name: 'Sam', handicap: 9 },
        { id: 'x3', name: 'Cy', handicap: 6 },
        { id: 'x4', name: 'Di', handicap: 11 },
      ],
      holes: hs,
      games: [],
      options: {
        useNet: false,
        stablefordMode: 'standard',
        loneWolfMultiplier: 2,
        blindWolfMultiplier: 3,
        stakes: {},
        league: {
          pointsPerMatch: 1,
          teams: [
            { aId: 'x1', bId: 'x2' },
            { aId: 'x3', bId: 'x4' },
          ],
        },
      },
      scores: {},
      wolf: {},
      status: 'finished',
    };
    localStorage.setItem('press.rounds.v1', JSON.stringify([past]));
    const user = userEvent.setup();
    show();

    // Course picker starts collapsed onto the remembered league course, with a
    // Change button to open search / saved courses whenever needed.
    expect(screen.getByRole('heading', { name: 'Thursday Night Muni' })).toBeTruthy();
    expect(document.querySelector('.course-search input')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect((document.querySelector('.course-search input') as HTMLInputElement).value).toBe(
      'Thursday Night Muni'
    );
    expect(screen.getByText(/Same course as last league night/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Last week.*Jesse & Sam/ }));
    expect(nameFields()[0].value).toBe('Jesse');
    expect(nameFields()[1].value).toBe('Sam');
  });

  it('auto-loads a saved league preset collapsed onto its course on future visits', async () => {
    localStorage.setItem(
      'press.league.presets.v1',
      JSON.stringify([
        {
          id: 'lp-deerfield',
          name: 'Deerfield Thursday',
          course: { name: 'Deerfield', holes },
          rules: { teamFormat: 'combined' },
          updatedAt: 10,
        },
      ])
    );
    const user = userEvent.setup();
    show([]);

    expect(screen.getByRole('heading', { name: 'Deerfield Thursday' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Deerfield' })).toBeTruthy();
    expect(document.querySelector('.course-search input')).toBeNull();
    expect(screen.getByText(/Combined net/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect((document.querySelector('.course-search input') as HTMLInputElement).value).toBe(
      'Deerfield'
    );
  });

  it('lets users customize league rules and skip auto A/B ordering', async () => {
    const user = userEvent.setup();
    const started = show();
    await user.click(screen.getByRole('button', { name: /League rules/ }));
    await user.click(screen.getByRole('button', { name: 'Per match' }));
    await user.click(screen.getByRole('button', { name: 'Combined net' }));
    await user.click(screen.getByRole('button', { name: 'No cap' }));
    await user.click(screen.getByRole('button', { name: 'As entered' }));

    // Al (9) in A, Bo (3) in B — should NOT swap when "As entered" is selected.
    await fillFour(user, [9, 3, 6, 12]);
    expect(screen.queryByText(/has the lower handicap, so plays A/)).toBeNull();
    await user.click(screen.getByRole('button', { name: /Start League Round/ }));

    expect(started).toHaveLength(1);
    const [round] = started;
    expect(round.players.map((p) => p.name)).toEqual(['Al', 'Bo', 'Cy', 'Di']);
    expect(round.options.league?.rules).toEqual({
      strokeBaseline: 'match',
      teamFormat: 'combined',
      maxStrokes: null,
      maxScore: null,
      autoOrderAB: false,
    });
  });

  it('saves, loads, and deletes a reusable league preset', async () => {
    const user = userEvent.setup();
    show();
    await loadCourse(user);
    await user.click(screen.getByRole('button', { name: /League rules/ }));
    await user.click(screen.getByRole('button', { name: 'Combined net' }));
    await user.click(screen.getByRole('button', { name: /Save \/ Share QR/ }));
    const input = screen.getByLabelText('League preset name');
    await user.clear(input);
    await user.type(input, 'Deerfield Thursday');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('button', { name: 'Load league preset Deerfield Thursday' })).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem('press.league.presets.v1')!);
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Deerfield Thursday');
    expect(saved[0].course.name).toBe('Thursday Night Muni');
    expect(saved[0].rules).toEqual({ teamFormat: 'combined' });

    await user.click(screen.getByRole('button', { name: 'Delete league preset Deerfield Thursday' }));
    expect(screen.getByRole('button', { name: 'Load league preset Deerfield Thursday' })).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Tap again to delete league preset Deerfield Thursday' })
    );
    expect(screen.queryByRole('button', { name: 'Load league preset Deerfield Thursday' })).toBeNull();
  });

  it('auto-switches to Front 9 with a notice when course search returns only 9 holes on Back 9', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = String(url).includes('/search')
          ? { courses: [{ id: 'c9', name: 'Nine Only GC', city: 'Bend', state: 'OR', par: 36 }] }
          : {
              id: 'c9',
              name: 'Nine Only GC',
              holes_data: holes.slice(0, 9).map((h) => ({
                number: h.number,
                par: h.par,
                handicap_index: h.strokeIndex,
              })),
            };
        return { ok: true, json: async () => body } as Response;
      })
    );

    const user = userEvent.setup();
    show([]);
    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    const search = document.querySelector<HTMLInputElement>('.course-search input')!;
    await user.type(search, 'Nine Only');
    const hit = await screen.findByText('Nine Only GC', {}, { timeout: 3000 });
    await user.click(hit);

    await waitFor(() =>
      expect(screen.getByText(/switched to Front 9/i)).toBeTruthy()
    );
    expect(screen.getByText('Front 9 (holes 1–9)')).toBeTruthy();
  });

  it('guards Back only after manual edits in LeagueSetup', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<LeagueSetup onCancel={onCancel} onStart={() => {}} />);

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.type(nameFields()[0], 'Al');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain('Discard your changes');

    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText(/Discard your changes/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back' }));

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Discard & leave' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});

describe('a searched card whose stroke index was left out', () => {
  // Pars adding up to 87 against a listed 72, the way a neighbouring
  // course's card gets filed under the wrong one; its stroke index ranks
  // somebody else's holes. League matches are scored net, so the night
  // must not quietly run on "par only".
  const wrongPars = [5, 5, 4, 6, 5, 5, 4, 5, 6, 5, 5, 4, 6, 5, 5, 4, 4, 4];
  const stubWrongCard = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = String(url).includes('/search')
          ? { courses: [{ id: 'd1', name: 'Delcastle GC', city: 'Wilmington', state: 'DE', par: 72 }] }
          : {
              id: 'd1',
              name: 'Delcastle GC',
              par: 72,
              holes: 18,
              holes_data: holes.map((h, i) => ({ number: h.number, par: wrongPars[i], handicap_index: h.strokeIndex })),
            };
        return { ok: true, json: async () => body } as Response;
      })
    );
  const reason = () => screen.queryByText(/stroke index has been left out because its pars don’t check out/);
  const pick = async (user: ReturnType<typeof userEvent.setup>, saved: SavedCourse[] = []) => {
    stubWrongCard();
    show(saved);
    await user.type(document.querySelector<HTMLInputElement>('.course-search input')!, 'Delcastle');
    await user.click(await screen.findByText('Delcastle GC', {}, { timeout: 3000 }));
    await waitFor(() => expect(screen.getByText(/Loaded front 9 of "Delcastle GC"/)).toBeTruthy());
  };
  const siField = (hole: number) => screen.getByLabelText(`Stroke index for hole ${hole}`) as HTMLInputElement;

  it('says why, opens the holes, and ranks nothing by the card’s index', async () => {
    const user = userEvent.setup();
    await pick(user);

    expect(screen.getByText('Loaded front 9 of "Delcastle GC" — par only (stroke index left out)')).toBeTruthy();
    expect(reason()).toBeTruthy();
    // Visible without opening anything, and the holes it is about are open.
    expect(reason()!.closest('[hidden]')).toBeNull();
    const head = [...document.querySelectorAll('.setup-row-head')].find((el) =>
      el.textContent?.includes('Pars & Stroke Index')
    );
    expect(head?.getAttribute('aria-expanded')).toBe('true');
    expect(siField(4).value).toBe('');
  });

  it('goes once the golfer has typed in a whole stroke index', async () => {
    const user = userEvent.setup();
    await pick(user);
    const mine = [3, 7, 1, 9, 5, 2, 8, 4, 6];
    for (const [i, si] of mine.entries()) {
      await user.type(siField(i + 1), String(si));
      // Still owed until the last hole has one.
      if (i < 8) expect(reason()).toBeTruthy();
    }
    await waitFor(() => expect(reason()).toBeNull());
  });

  it('stays while the stroke index typed in is still hole order, or is not a ranking', async () => {
    const user = userEvent.setup();
    await pick(user);
    // Every box has a number, but 1..9 down the card ranks nothing.
    for (let i = 1; i <= 9; i++) await user.type(siField(i), String(i));
    expect(reason()).toBeTruthy();
    // A real-looking ranking with a 3 twice is still no ranking.
    await user.clear(siField(1));
    await user.type(siField(1), '3');
    expect(reason()).toBeTruthy();
    await user.clear(siField(3));
    await user.type(siField(3), '1');
    await waitFor(() => expect(reason()).toBeNull());
  });

  it('goes once the course is saved as the golfer’s own', async () => {
    const user = userEvent.setup();
    await pick(user);
    await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));
    await waitFor(() => expect(screen.getByText(/Saved "Delcastle GC"/)).toBeTruthy());
    expect(reason()).toBeNull();
  });

  it('goes when another course is loaded', async () => {
    const user = userEvent.setup();
    await pick(user, [course]);
    expect(reason()).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(document.querySelector('.saved-course-load')!);
    await waitFor(() => expect(screen.getByText(/Loaded "Thursday Night Muni"/)).toBeTruthy());
    expect(reason()).toBeNull();
  });
});

describe('an offline card whose stroke index did not look like a ranking', () => {
  // 1..18 straight down the card: what a generator writes, left out of the
  // offline list with note S.
  const LIST = {
    format: 1,
    courses: [['Back Creek GC', 'Middletown', 'DE', 72, holes.map((h) => h.par).join(''), null, 'S']],
  };
  afterEach(() => {
    resetSnapshot();
    resetFindCourses();
  });

  it('says why, from the offline list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === SNAPSHOT_URL
          ? ({ ok: true, json: async () => LIST } as Response)
          : ({ ok: false, status: 522, json: async () => ({}) } as Response)
      )
    );
    const user = userEvent.setup();
    show([]);
    await user.type(document.querySelector<HTMLInputElement>('.course-search input')!, 'Back Creek');
    await user.click(await screen.findByText('Back Creek GC', {}, { timeout: 3000 }));
    await waitFor(() =>
      expect(screen.getByText('Loaded front 9 of "Back Creek GC" — par only (stroke index left out)')).toBeTruthy()
    );
    expect(screen.getByText(/left out of the offline course list because it didn’t look like a real ranking/)).toBeTruthy();
    expect((screen.getByLabelText('Stroke index for hole 1') as HTMLInputElement).value).toBe('');
  });
});

describe('a searched card with sorted pars', () => {
  const desc18 = [5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3]; // par 71

  it('shows the sorted-par warning, opens details, keeps the stroke index intact, and clears once corrected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = String(url).includes('/search')
          ? { courses: [{ id: 'sp1', name: 'Sorted Hills GC', city: 'Bend', state: 'OR', par: 71 }] }
          : {
              id: 'sp1',
              name: 'Sorted Hills GC',
              par: 71,
              holes: 18,
              holes_data: holes.map((h, i) => ({
                number: h.number,
                par: desc18[i],
                handicap_index: h.strokeIndex,
              })),
            };
        return { ok: true, json: async () => body } as Response;
      })
    );

    const user = userEvent.setup();
    show([]);
    await user.type(document.querySelector<HTMLInputElement>('.course-search input')!, 'Sorted Hills');
    await user.click(await screen.findByText('Sorted Hills GC', {}, { timeout: 3000 }));

    await waitFor(() =>
      expect(screen.getByText('Loaded front 9 of "Sorted Hills GC" — par + stroke index')).toBeTruthy()
    );
    const warn = () =>
      screen.queryByText(
        'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.'
      );
    expect(warn()).toBeTruthy();

    // Course details open automatically so the pars are in view.
    const head = [...document.querySelectorAll('.setup-row-head')].find((el) =>
      el.textContent?.includes('Pars & Stroke Index')
    );
    expect(head?.getAttribute('aria-expanded')).toBe('true');

    // Valid stroke index is preserved (front nine SIs 7,3,15,1,9,17,5,11,13 re-rank to 4,2,8,1,5,9,3,6,7).
    expect((screen.getByLabelText('Stroke index for hole 4') as HTMLInputElement).value).toBe('1');
    expect((screen.getByLabelText('Stroke index for hole 2') as HTMLInputElement).value).toBe('2');

    // Correcting hole 2 breaks monotonicity (5 -> 6 -> 5) and clears the warning across nines.
    await user.click(screen.getByRole('button', { name: /^Par for hole 2: / }));
    await waitFor(() => expect(warn()).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    expect(warn()).toBeNull();
  });

  it('edits only the displayed slice position when a live 18-hole card has duplicate hole numbers', async () => {
    const rawPars = [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 5, 3, 4, 4, 4, 3, 5, 4];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = String(url).includes('/search')
          ? { courses: [{ id: 'dup1', name: 'Duplicate Nine GC', city: 'Bend', state: 'OR', par: 72 }] }
          : {
              id: 'dup1',
              name: 'Duplicate Nine GC',
              par: 72,
              holes: 18,
              holes_data: rawPars.map((par, i) => ({
                // Malformed numbering: 1..9, 9, 11..18
                number: i === 9 ? 9 : i + 1,
                par,
              })),
            };
        return { ok: true, json: async () => body } as Response;
      })
    );

    const user = userEvent.setup();
    show([]);
    await user.type(document.querySelector<HTMLInputElement>('.course-search input')!, 'Duplicate Nine');
    await user.click(await screen.findByText('Duplicate Nine GC', {}, { timeout: 3000 }));
    await waitFor(() =>
      expect(screen.getByText('Loaded front 9 of "Duplicate Nine GC" — par only')).toBeTruthy()
    );

    // Open Pars & Stroke Index and bump hole 9 from par 4 to par 5.
    const head = [...document.querySelectorAll('.setup-row-head')].find((el) =>
      el.textContent?.includes('Pars & Stroke Index')
    ) as HTMLButtonElement;
    await user.click(head);
    await user.click(screen.getByRole('button', { name: /^Par for hole 9: 4/ }));
    expect(screen.getByRole('button', { name: /^Par for hole 9: 5/ })).toBeTruthy();

    // Switching to Back 9 must NOT have altered hole 10 (whose raw number was also 9).
    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    expect(screen.getByRole('button', { name: /^Par for hole 10: 4/ })).toBeTruthy();

    // Saving preserves the edit on hole 9 and keeps hole 10 unchanged.
    await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));
    const saved = listCourses().find((c) => c.name === 'Duplicate Nine GC');
    expect(saved?.holes).toHaveLength(18);
    expect(saved?.holes[8].par).toBe(5);
    expect(saved?.holes[9].par).toBe(4);
  });

  it('tracks standalone 9-hole estimated pars by position across Front 9 / Back 9 switches', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/courses/opengolfapi-us.json')) {
          return {
            ok: true,
            json: async () => ({
              format: 1,
              courses: [['Nine Gap GC', 'Bend', 'OR', 28, '33333333.']],
            }),
          } as Response;
        }
        return { ok: false, status: 500 } as Response;
      })
    );

    const user = userEvent.setup();
    show([]);
    await user.type(document.querySelector<HTMLInputElement>('.course-search input')!, 'Nine Gap');
    await user.click(await screen.findByText('Nine Gap GC', {}, { timeout: 3000 }));
    await waitFor(() =>
      expect(screen.getByText(/Loaded front 9 of "Nine Gap GC"/)).toBeTruthy()
    );

    const warn = () => screen.queryByText(/The hole pars are listed in order from/);
    // Front 9: hole 9 is estimated (par 4), so sorted-par warning stays suppressed.
    expect(warn()).toBeNull();

    // Switching a standalone 9 to Back 9 renumbers holes to 10–18; warning must stay suppressed.
    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    expect(warn()).toBeNull();

    // Editing hole 18 (position 8, the estimated hole) clears the estimate; [3..3, 5] now warns.
    const head = [...document.querySelectorAll('.setup-row-head')].find((el) =>
      el.textContent?.includes('Pars & Stroke Index')
    ) as HTMLButtonElement;
    await user.click(head);
    await user.click(screen.getByRole('button', { name: /^Par for hole 18: 4/ }));
    expect(warn()).toBeTruthy();

    // Switching back to Front 9 keeps the estimate cleared (no stale hole-9 estimate left behind).
    await user.click(screen.getByRole('button', { name: 'Front 9' }));
    expect(warn()).toBeTruthy();
  });
});
