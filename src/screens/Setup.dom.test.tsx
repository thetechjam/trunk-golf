// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Setup } from './Setup';
import type { Round, SavedCourse } from '../types';
import { realCard18 } from '../games/testFixtures';
import { refuseStorageKey } from '../testQuota';

/**
 * The scorecard a round is about to be played on, and how much the screen
 * trusts it.
 *
 * Course search is open community data. A par out by one is invisible on the
 * Hole tab and silently wrong in every net score, Stableford point and Quota
 * target for the rest of the round, so the screen has to say where the numbers
 * came from and put them in front of the user rather than filling them in
 * behind a collapsed section.
 */

const COURSE = {
  id: 'c1',
  name: 'Bramble Ridge GC',
  holes_data: Array.from({ length: 18 }, (_, i) => ({
    number: i + 1,
    par: [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4][i],
    // Odd across the front nine, even across the back, the way a course
    // allocates them. It used to be ((i * 7) % 18) + 1 — a valid 1..18
    // ranking that splits 5/4, which `scorecardIssues` now reads (correctly)
    // as generated rather than measured.
    handicap_index: [5, 1, 15, 7, 11, 3, 17, 9, 13, 6, 2, 16, 8, 12, 4, 18, 10, 14][i],
  })),
};

/** Answers the two OpenGolfAPI calls the search makes, and nothing else. */
function stubCourseApi(course: unknown = COURSE) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = String(url).includes('/search')
        ? { courses: [{ id: 'c1', name: COURSE.name, city: 'Leeds', state: 'UK', par: 72 }] }
        : course;
      return { ok: true, json: async () => body } as Response;
    })
  );
}

const openRow = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
  const head = document
    .querySelectorAll<HTMLElement>('.setup-row-head')
    .values()
    .find((el) => el.textContent?.includes(label));
  if (head && head.getAttribute('aria-expanded') !== 'true') await user.click(head);
};

/** Unfolds the handicap options under the game tiles, if they are folded. */
const openHandicapOptions = async (user: ReturnType<typeof userEvent.setup>) => {
  const head = await screen.findByRole('button', { name: /Handicap options/ });
  if (head.getAttribute('aria-expanded') !== 'true') await user.click(head);
};

const rowOpen = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('.setup-row-head')]
    .find((el) => el.textContent?.includes(label))
    ?.getAttribute('aria-expanded') === 'true';

/**
 * The caveat, specifically — not the confirmation that replaces it.
 *
 * Both are `.check-note`, deliberately: the answer takes the question's slot
 * so the row does not jump. `:not(.saved)` is what keeps "the caveat is gone"
 * from being satisfied by the caveat still being there.
 */
const callOut = () => document.querySelector('.check-note:not(.saved)');
const keptNote = () => document.querySelector('.check-note.saved');
/** A hole's par tile, found by the name a screen reader gives it. */
const parTile = (hole: number) =>
  screen.getByRole('button', { name: new RegExp(`^Par for hole ${hole}: `) });

/** Picks the first course search result, from typing to loaded scorecard. */
async function pickFromSearch(user: ReturnType<typeof userEvent.setup>) {
  await openRow(user, 'Course');
  const input = document.querySelector<HTMLInputElement>('.course-search input')!;
  await user.type(input, 'Bramble');
  const hit = await screen.findByText('Bramble Ridge GC', {}, { timeout: 3000 });
  await user.click(hit);
  await waitFor(() => expect(callOut()).not.toBeNull(), { timeout: 3000 });
}

beforeEach(() => {
  localStorage.clear();
  stubCourseApi();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a scorecard loaded from course search', () => {
  it('opens the holes row rather than filling it in out of sight', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);

    // Start with it shut, which is how the screen opens.
    expect(rowOpen('Holes & pars')).toBe(false);
    await pickFromSearch(user);
    expect(rowOpen('Holes & pars')).toBe(true);
  });

  it('says to check the numbers, and why it matters', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    expect(callOut()?.textContent).toMatch(/check these against the card/i);
    expect(callOut()?.textContent).toMatch(/sometimes wrong/i);
  });

  it('loads the pars it was given', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    expect(parTile(2).textContent).toBe('Par for hole 2: 5');
  });

  it('stops warning once the user overwrites the pars themselves', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    await user.click(screen.getByRole('button', { name: /All par 4/i }));
    // These are the user's own pars now; there is nothing left to check them
    // against.
    await waitFor(() => expect(callOut()).toBeNull());
  });
});

describe('a scorecard the user saved themselves', () => {
  const saved: SavedCourse = {
    id: 's1',
    name: 'Home Muni',
    holes: Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
  };

  it('is shown, but not second-guessed', async () => {
    localStorage.setItem('press.courses.v1', JSON.stringify([saved]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);

    await openRow(user, 'Course');
    await user.click(await screen.findByText('Home Muni'));

    // Shown, because it rewrote every par on the card either way...
    await waitFor(() => expect(rowOpen('Holes & pars')).toBe(true));
    expect(parTile(1)).toBeTruthy();
    // ...but this is the user's own saved scorecard, not a database guess.
    expect(callOut()).toBeNull();
  });
});

describe('the par and stroke index fields', () => {
  it('each say which hole and which number they are', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Holes & pars');

    // Par alone needs no caption — there is only one box under the hole number.
    expect(parTile(7)).toBeTruthy();
    expect(document.querySelectorAll('.par-cap')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: /Set hole difficulty/i }));

    // With two boxes stacked, each gets a visible caption as well as a name —
    // and the default stroke indexes repeat the hole numbers, so an unlabelled
    // pair reads as the same value twice.
    await waitFor(() => expect(screen.getByLabelText('Stroke index for hole 7')).toBeTruthy());
    const cells = document.querySelectorAll('.par-cell');
    const first = within(cells[0] as HTMLElement);
    expect(first.getByText('Par')).toBeTruthy();
    expect(first.getByText('SI')).toBeTruthy();
  });

  it('puts each control in its own label, not two in one', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    // The cells have to be on screen, with both boxes showing, or this checks
    // labels that aren't there and passes for the wrong reason.
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: /Set hole difficulty/i }));
    await waitFor(() => expect(screen.getByLabelText('Stroke index for hole 1')).toBeTruthy());
    expect(document.querySelectorAll('.par-cell').length).toBeGreaterThan(0);

    // A <label> may name a single control; a cell holding a par select and a
    // stroke index input inside one label leaves both ambiguously named.
    for (const label of document.querySelectorAll('label')) {
      expect(label.querySelectorAll('input, select, textarea').length).toBeLessThan(2);
    }
  });
});

describe('a scorecard that arrives damaged', () => {
  it('names what looks wrong instead of importing it quietly', async () => {
    // Hole 3 comes back as a par 12, and stroke index 1 is used twice.
    stubCourseApi({
      id: 'c1',
      name: COURSE.name,
      holes_data: COURSE.holes_data.map((h, i) => ({
        ...h,
        par: i === 2 ? 12 : h.par,
        handicap_index: i === 5 ? 1 : h.handicap_index,
      })),
    });
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    const text = callOut()!.textContent!;
    expect(text).toMatch(/looks off/i);
    expect(text).toMatch(/Hole 3 came back as par 12/);
    expect(text).toMatch(/used more than once/);
  });

  it('lets the impossible par be seen and corrected', async () => {
    stubCourseApi({
      id: 'c1',
      name: COURSE.name,
      holes_data: COURSE.holes_data.map((h, i) => ({ ...h, par: i === 2 ? 12 : h.par })),
    });
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    // The tile shows the par the round is actually using, however odd, and
    // one tap makes it a real one.
    expect(parTile(3).textContent).toBe('Par for hole 3: 12');
    await user.click(parTile(3));
    expect(parTile(3).textContent).toBe('Par for hole 3: 3');
  });

  it('says nothing extra when the scorecard is clean', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    expect(callOut()!.textContent).not.toMatch(/looks off/i);
  });
});

describe('a scorecard whose pars do not add up to the course’s listed par', () => {
  // Every par 5 or 6 where the real card has a 4: 87 against a listed 72, the
  // way a neighbouring course's card gets filed under the wrong one. Its
  // stroke index is a perfectly good ranking — of somebody else's holes.
  const wrongCard = {
    id: 'c1',
    name: COURSE.name,
    par: 72,
    holes_data: COURSE.holes_data.map((h, i) => ({
      ...h,
      par: [5, 5, 4, 6, 5, 5, 4, 5, 6, 5, 5, 4, 6, 5, 5, 4, 4, 4][i],
    })),
  };

  it('says the stroke index was left out, and the total that gave it away', async () => {
    stubCourseApi(wrongCard);
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    const text = callOut()!.textContent!;
    expect(text).toMatch(/adds up to par 87; the course is listed as par 72/);
    expect(text).toMatch(/stroke index has been left out because its pars don’t check out/);
  });

  it('ranks the holes in order rather than by the card’s index', async () => {
    stubCourseApi(wrongCard);
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    await user.click(screen.getByRole('button', { name: /Set hole difficulty/i }));
    // The card said hole 2 was stroke index 1 and hole 1 was 5.
    const si = (hole: number) =>
      (screen.getByLabelText(`Stroke index for hole ${hole}`) as HTMLInputElement).value;
    await waitFor(() => expect(si(2)).toBe('2'));
    expect(si(1)).toBe('1');
  });

  it('keeps the index of a card that does add up', async () => {
    stubCourseApi({ ...COURSE, par: 72 });
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    expect(callOut()!.textContent).not.toMatch(/left out/);
    // A card with its own index opens with the boxes already showing.
    await waitFor(() =>
      expect((screen.getByLabelText('Stroke index for hole 2') as HTMLInputElement).value).toBe('1')
    );
  });
});

describe('stroke indexes typed in by hand', () => {
  it('are called out when they cannot rank the holes', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: /Set hole difficulty/i }));

    const hole2 = await screen.findByLabelText('Stroke index for hole 2');
    await user.clear(hole2);
    await user.type(hole2, '1'); // hole 1 already has index 1

    await waitFor(() =>
      expect(document.querySelector('.check-note.bad')?.textContent).toMatch(
        /used more than once/
      )
    );
  });

  it('say nothing while the ranking is sound', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: /Set hole difficulty/i }));
    await screen.findByLabelText('Stroke index for hole 2');

    expect(document.querySelector('.check-note.bad')).toBeNull();
  });
});

describe('keeping a course you have checked', () => {
  const saveButton = () => screen.getByRole('button', { name: /save this course/i });

  it('is the only save button on the card while it is showing', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    // Two buttons doing the same thing raises the question of which is real.
    expect(screen.getAllByRole('button', { name: /save this course/i })).toHaveLength(1);
  });

  it('hands back to the general save button once the course is kept', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    await user.click(saveButton());
    await waitFor(() => expect(callOut()).toBeNull());
    expect(screen.getByRole('button', { name: /save this course for next time/i })).toBeTruthy();
  });

  it('is offered right where the checking happens', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    // Inside the call-out, not only at the foot of the card.
    expect(callOut()!.querySelector('.check-save')).not.toBeNull();
    expect(saveButton().textContent).toMatch(/looks right/i);
  });

  it('turns the imported course into the copy that loads next time', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    await user.click(saveButton());

    const saved = JSON.parse(localStorage.getItem('press.courses.v1') ?? '[]');
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Bramble Ridge GC');
    expect(saved[0].holes).toHaveLength(18);
    // Par came through, so what is stored is the scorecard as checked.
    expect(saved[0].holes[1].par).toBe(5);
  });

  it('drops the caveat once the course is kept — it has been vouched for', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    await user.click(saveButton());

    await waitFor(() => expect(callOut()).toBeNull());
  });

  /**
   * Where the confirmation lands, which is the whole of this.
   *
   * The save button is inside the call-out at the top of Holes & pars; the
   * row's other note slot is below the eighteen-cell par grid, a screenful
   * down. Answering there means the caveat vanishes under the user's finger
   * and nothing appears in its place — the press reads as having done
   * nothing, or worse, as having dismissed a warning.
   */
  it('answers where the button was, not below the par grid', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    const before = callOut()!;
    const parent = before.parentElement!;
    const slot = [...parent.children].indexOf(before);

    await user.click(saveButton());
    await waitFor(() => expect(keptNote()).not.toBeNull());

    expect(keptNote()!.textContent).toMatch(/Saved "Bramble Ridge GC"/);
    // Same parent, same position in it: the answer is in the question's slot.
    expect(keptNote()!.parentElement).toBe(parent);
    expect([...parent.children].indexOf(keptNote()!)).toBe(slot);
  });

  it('puts it above the par grid, not after it', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    await user.click(saveButton());
    await waitFor(() => expect(keptNote()).not.toBeNull());

    const grid = document.querySelector('.par-grid')!;
    // DOCUMENT_POSITION_FOLLOWING: the grid comes after the note.
    expect(keptNote()!.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('still answers at the foot when that is the button that was pressed', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    // Retire the caveat first, which is what reveals the foot button.
    await user.click(saveButton());
    await waitFor(() => expect(callOut()).toBeNull());

    await user.click(screen.getByRole('button', { name: /save this course for next time/i }));
    // The foot note, not the one in the call-out's old slot.
    await waitFor(() =>
      expect(
        [...document.querySelectorAll('.hint-inline')].some((el) =>
          /Saved "Bramble Ridge GC"/.test(el.textContent ?? '')
        )
      ).toBe(true)
    );
  });

  it('does not pretend a damaged card looks right', async () => {
    stubCourseApi({
      id: 'c1',
      name: COURSE.name,
      holes_data: COURSE.holes_data.map((h, i) => ({ ...h, par: i === 2 ? 12 : h.par })),
    });
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);

    // Still savable — the user is holding the real card and may know better
    // than the check — but not under a label claiming it looks fine.
    expect(saveButton().textContent).toMatch(/anyway/i);
  });

  it('clears a reported problem as soon as it is fixed', async () => {
    stubCourseApi({
      id: 'c1',
      name: COURSE.name,
      holes_data: COURSE.holes_data.map((h, i) => ({ ...h, par: i === 2 ? 12 : h.par })),
    });
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await pickFromSearch(user);
    expect(callOut()!.textContent).toMatch(/par 12/);

    await user.click(parTile(3));

    // The report is re-read from the holes as they stand, not left as it was
    // at import.
    await waitFor(() => expect(callOut()!.textContent).not.toMatch(/par 12/));
    expect(saveButton().textContent).toMatch(/looks right/i);
  });
});

describe('starting from last time', () => {
  const weekly = () =>
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          ...JSON.parse(JSON.stringify({ id: 'r1', course: 'Muni', date: '2026-09-01', createdAt: 1, updatedAt: 1 })),
          players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
          holes: realCard18(),
          games: ['nassau', 'skins'],
          options: {
            useNet: false,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: { nassau: 5, skins: 2 },
            autoPress: true,
          },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );

  it('offers last week’s games and stakes in the row summaries', () => {
    weekly();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const summaries = [...document.querySelectorAll('.setup-row-summary')].map((el) => el.textContent);
    expect(summaries).toContain('Nassau, Skins · $5 / $2');
  });

  it('starts the round with them, auto-press included', async () => {
    weekly();
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await user.click(screen.getByRole('button', { name: /Same crew/ }));
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].games).toEqual(['nassau', 'skins']);
    expect(started[0].options.stakes).toEqual({ nassau: 5, skins: 2 });
    expect(started[0].options.autoPress).toBe(true);
  });

  it('still starts a first round on skins alone', () => {
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const summaries = [...document.querySelectorAll('.setup-row-summary')].map((el) => el.textContent);
    expect(summaries).toContain('Skins');
    // Nothing staked: the names alone, never "No stakes" on a closed row.
    expect(summaries.some((s) => /No stakes/.test(s ?? ''))).toBe(false);
  });
});

describe('nine holes off a loaded eighteen', () => {
  const saved: SavedCourse = { id: 's18', name: 'Bramble Ridge GC', holes: realCard18() };
  const load = async (user: ReturnType<typeof userEvent.setup>) => {
    localStorage.setItem('press.courses.v1', JSON.stringify([saved]));
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.click(await screen.findByText('Bramble Ridge GC'));
    await waitFor(() => expect(rowOpen('Holes & pars')).toBe(true));
  };
  const siCells = () =>
    [...document.querySelectorAll<HTMLInputElement>('input[aria-label^="Stroke index for hole"]')].map(
      (el) => Number(el.value)
    );

  it('re-ranks the stroke indexes for the nine rather than keeping the eighteen’s', async () => {
    const user = userEvent.setup();
    await load(user);
    await user.click(screen.getByRole('button', { name: '9 holes' }));
    // Front-nine SIs 5,1,15,7,11,3,17,9,13 rank as 3,1,8,4,6,2,9,5,7.
    expect(siCells()).toEqual([3, 1, 8, 4, 6, 2, 9, 5, 7]);
  });

  it('can be the back nine, and the whole card comes back at eighteen', async () => {
    const user = userEvent.setup();
    await load(user);
    await user.click(screen.getByRole('button', { name: '9 holes' }));
    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    expect(parTile(10)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Par for hole 1: / })).toBeNull();
    // The back nine's pars, in order.
    // The tile's text ends with the par; its screen-reader prefix names the hole.
    const pars = [10, 11, 12, 13, 14, 15, 16, 17, 18].map((h) => parTile(h).textContent?.trim().slice(-1));
    expect(pars).toEqual(['4', '4', '3', '5', '4', '4', '3', '4', '5']);
    await user.click(screen.getByRole('button', { name: '18 holes' }));
    expect(parTile(18).textContent).toContain('5');
    expect(parTile(1).textContent).toContain('4');
  });

  it('keeps a corrected par across the switch', async () => {
    const user = userEvent.setup();
    await load(user);
    await user.click(parTile(2)); // 4 → 5
    await user.click(screen.getByRole('button', { name: '9 holes' }));
    expect(parTile(2).textContent).toContain('5');
  });
});

describe('saving a course while playing nine of it', () => {
  const rated: SavedCourse = {
    id: 's18',
    name: 'Bramble Ridge GC',
    holes: realCard18(),
    slope: 128,
    rating: 72.4,
  };
  const stored = (): SavedCourse[] => JSON.parse(localStorage.getItem('press.courses.v1')!);
  const saveButton = () => screen.getByRole('button', { name: /Save this course for next time/ });

  it('keeps the saved eighteen, its rating, and a par corrected on the nine', async () => {
    localStorage.setItem('press.courses.v1', JSON.stringify([rated]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.click(await screen.findByText('Bramble Ridge GC'));
    await user.click(screen.getByRole('button', { name: '9 holes' }));
    await user.click(screen.getByRole('button', { name: 'Back 9' }));
    await user.click(parTile(12)); // 3 → 4
    await user.click(saveButton());

    const [kept] = stored();
    expect(kept.id).toBe('s18');
    expect(kept.holes.map((h) => h.number)).toEqual(realCard18().map((h) => h.number));
    expect(kept.holes.map((h) => h.strokeIndex)).toEqual(realCard18().map((h) => h.strokeIndex));
    expect(kept.holes.map((h) => h.par)).toEqual(
      realCard18().map((h) => (h.number === 12 ? 4 : h.par))
    );
    expect(kept.rating).toBe(72.4);
    expect(kept.slope).toBe(128);
    expect(screen.getByText('Saved "Bramble Ridge GC" — all 18 holes')).toBeTruthy();
  });

  it('will not put a nine typed in by hand over a saved eighteen of that name', async () => {
    localStorage.setItem('press.courses.v1', JSON.stringify([rated]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.type(document.querySelector('.course-search input')!, 'bramble ridge gc');
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: '9 holes' }));
    await user.click(saveButton());

    expect(screen.getByRole('alert').textContent).toMatch(
      /already saved with 18 holes.*different name/
    );
    expect(stored()).toEqual([rated]);
  });

  it('still saves a nine under a name of its own', async () => {
    localStorage.setItem('press.courses.v1', JSON.stringify([rated]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.type(document.querySelector('.course-search input')!, 'Pitch and Putt');
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: '9 holes' }));
    await user.click(saveButton());

    expect(stored().map((c) => [c.name, c.holes.length])).toEqual([
      ['Bramble Ridge GC', 18],
      ['Pitch and Putt', 9],
    ]);
  });
});

describe('a remembered stroke count on a rated course', () => {
  it('is shown as what the player plays off, and can be cleared', async () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'r0',
          date: '2026-09-01',
          createdAt: 1,
          updatedAt: 1,
          players: [{ id: 'p1', name: 'Bob', handicap: 14 }, { id: 'p2', name: 'Al' }],
          holes: realCard18(),
          games: ['skins'],
          options: { useNet: true, stablefordMode: 'standard', loneWolfMultiplier: 2, blindWolfMultiplier: 3, stakes: {} },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Add Bob' }));
    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '131');
    await user.type(screen.getByLabelText(/^Rating$/i), '74.2');
    const recalled = await screen.findByRole('button', { name: /Bob plays off 14 from a remembered stroke count/ });
    expect(recalled.textContent).toContain('14');
    await user.click(recalled);
    expect(screen.queryByRole('button', { name: /Bob plays off 14/ })).toBeNull();
  });
});

describe('the game cards', () => {
  it('are a pick button beside a rules button, not one inside the other', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Games');
    const skins = screen.getByRole('button', { name: 'Skins' });
    expect(skins.getAttribute('aria-pressed')).toBe('true');
    expect(skins.closest('[role="button"]:not(.game-card-btn)')).toBeNull();
    const rules = screen.getByRole('button', { name: 'Wolf rules' });
    expect(rules.closest('button')).toBe(rules);
    expect(rules.parentElement?.closest('button')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Wolf' }));
    expect(screen.getByRole('button', { name: 'Wolf' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(rules);
    expect(rules.getAttribute('aria-expanded')).toBe('true');
    // Opening the rules did not change the pick.
    expect(screen.getByRole('button', { name: 'Wolf' }).getAttribute('aria-pressed')).toBe('true');
  });
});

/**
 * The stake on the tile it belongs to.
 *
 * Money used to live in its own collapsed row, below the games, and a first
 * round defaulted to $0 without anything saying so. A picked game now carries
 * its stake under its name, and the closed Games row shows it after the names.
 */
describe('stakes on the game tiles', () => {
  const twoNamed = async (user: ReturnType<typeof userEvent.setup>) => {
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(inputs[1], 'Bo');
  };
  const tileStake = (label: string, unit: string) =>
    screen.queryByLabelText<HTMLInputElement>(`${label} stake, $ per ${unit}`);
  /** The Games row's summary: the game names, then the stakes. */
  const moneySummary = () =>
    [...document.querySelectorAll<HTMLElement>('.setup-row-head')]
      .find((el) => el.querySelector('.setup-row-label')?.textContent === 'Games')!
      .querySelector('.setup-row-summary')!.textContent;
  const prompt = () => document.querySelector('.stakes-prompt')?.textContent ?? null;

  it('shows a field on a picked tile only, named for its game and unit', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Games');
    expect(tileStake('Skins', 'skin')).not.toBeNull();
    expect(tileStake('Wolf', 'point')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Wolf' }));
    expect(tileStake('Wolf', 'point')).not.toBeNull();
  });

  it('keeps the field out of the pick button', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Games');
    expect(tileStake('Skins', 'skin')!.closest('button')).toBeNull();
  });

  it('shows the stake on the Games row, and starts the round with it', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await twoNamed(user);
    await openRow(user, 'Games');
    await user.type(tileStake('Skins', 'skin')!, '5');
    expect(moneySummary()).toBe('Skins · $5');
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].options.stakes.skins).toBe(5);
  });

  it('keeps a stake through deselecting and reselecting the game', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Games');
    await user.type(tileStake('Skins', 'skin')!, '5');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Skins' }));
    expect(tileStake('Skins', 'skin')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Skins' }));
    expect(tileStake('Skins', 'skin')!.value).toBe('5');
  });

  it('prefills last time’s stakes on the tiles', async () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'r1',
          course: 'Muni',
          date: '2026-09-01',
          createdAt: 1,
          updatedAt: 1,
          players: [{ id: 'p1', name: 'Alex' }, { id: 'p2', name: 'Sam' }],
          holes: realCard18(),
          games: ['nassau', 'skins'],
          options: {
            useNet: false,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: { nassau: 5, skins: 2 },
          },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Games');
    const nassau = tileStake('Nassau', 'bet')!;
    expect(nassau.value).toBe('5');
    expect(tileStake('Skins', 'skin')!.value).toBe('2');
    // "per bet", not "per bet (×3)": the count is wrong on a nine and with presses.
    expect(nassau.closest('.game-stake')!.querySelector('.per')!.textContent).toBe('per bet');
  });

  describe('the no-stake prompt', () => {
    it('invites a first round to add a stake, and goes once there is one', async () => {
      const user = userEvent.setup();
      render(<Setup onCancel={() => {}} onStart={() => {}} />);
      await openRow(user, 'Games');
      expect(prompt()).toBe('No stakes yet — add a $ amount to track who owes what.');
      await user.type(tileStake('Skins', 'skin')!, '5');
      expect(prompt()).toBeNull();
    });

    it('names the picked game that still has no stake', async () => {
      const user = userEvent.setup();
      render(<Setup onCancel={() => {}} onStart={() => {}} />);
      await openRow(user, 'Games');
      await user.type(tileStake('Skins', 'skin')!, '5');
      await user.click(screen.getByRole('button', { name: 'Wolf' }));
      expect(prompt()).toBe('No stake on Wolf yet — it won’t count toward the money.');
    });

    it('is not a live region, and never blocks Start', async () => {
      const user = userEvent.setup();
      const onStart = vi.fn();
      render(<Setup onCancel={() => {}} onStart={onStart} />);
      await twoNamed(user);
      await openRow(user, 'Games');
      expect(document.querySelector('.stakes-prompt')!.getAttribute('role')).toBeNull();
      await user.click(screen.getByRole('button', { name: /Start Round/i }));
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(document.querySelector('.error')).toBeNull();
    });
  });
});

/**
 * The gross/net and allowance controls, folded behind one head that says
 * what they are set to. The defaults suit most groups; the prose and the rows
 * used to sit between the tiles and the teams on every handicap round.
 */
describe('Handicap options', () => {
  const withHandicap = async (user: ReturnType<typeof userEvent.setup>) => {
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
  };
  const head = () => screen.queryByRole('button', { name: /Handicap options/ });
  const summary = () => document.querySelector('.hcp-options-summary')!.textContent;

  it('are not there until somebody has a handicap', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Games');
    expect(head()).toBeNull();
    await withHandicap(user);
    expect(head()).not.toBeNull();
  });

  it('start folded, saying the defaults are in play', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await withHandicap(user);
    await openRow(user, 'Games');
    expect(head()!.getAttribute('aria-expanded')).toBe('false');
    expect(summary()).toBe('Net · full allowance');
    expect(document.querySelector('.score-mode-row')).toBeNull();
    // Its own head, not a setup row's: the row helpers must not find it.
    expect(head()!.classList.contains('setup-row-head')).toBe(false);
    // The body is not rendered while folded, so no aria-controls pointing
    // at an id that is not in the document (SetupRow carries none either).
    expect(head()!.hasAttribute('aria-controls')).toBe(false);
  });

  it('open onto the per-game rows', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await withHandicap(user);
    await openRow(user, 'Games');
    await openHandicapOptions(user);
    expect(head()!.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('#hcp-options-body .score-mode-row')).not.toBeNull();
  });

  it('say Gross once the only handicap game is played off the card', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await withHandicap(user);
    await openRow(user, 'Games');
    await openHandicapOptions(user);
    await user.click(screen.getByRole('button', { name: 'Gross' }));
    expect(summary()).toBe('Gross');
  });

  it('say Custom when one game is gross and another net', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await withHandicap(user);
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Stroke Play' }));
    await openHandicapOptions(user);
    const skinsRow = [...document.querySelectorAll<HTMLElement>('.score-mode-row')].find(
      (el) => el.querySelector('.score-mode-name')?.textContent === 'Skins'
    )!;
    await user.click(within(skinsRow).getByRole('button', { name: 'Gross' }));
    expect(summary()).toBe('Custom');
  });

  it('read as the default when last time remembered an explicit 100% on Skins', async () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'r0',
          date: '2026-09-01',
          createdAt: 1,
          updatedAt: 1,
          players: [{ id: 'p1', name: 'Al' }, { id: 'p2', name: 'Bo' }],
          holes: realCard18(),
          games: ['skins'],
          options: {
            useNet: true,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: {},
            allowanceByGame: { skins: 100 },
          },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await withHandicap(user);
    await openRow(user, 'Games');
    expect(summary()).toBe('Net · full allowance');
  });

  it('name the four-ball 90% a four-player match falls back to', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Add player/i }));
    await user.click(screen.getByRole('button', { name: /Add player/i }));
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    for (const [i, name] of ['Al', 'Bo', 'Cy', 'Di'].entries()) await user.type(inputs[i], name);
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Match Play' }));
    expect(summary()).toBe('Net · 90% four-ball');
  });
});

describe('two players under one name', () => {
  it('are stopped at Start, since everything downstream would treat them as one', async () => {
    const user = userEvent.setup();
    const started: unknown[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Mike');
    await user.type(inputs[1], ' mike ');
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started).toEqual([]);
    expect(screen.getByRole('alert').textContent).toMatch(/Two players are called Mike/);
  });
});

describe('Nassau and Match Play with four players', () => {
  const fourNamed = async (user: ReturnType<typeof userEvent.setup>) => {
    for (const [i, n] of ['Al', 'Bo', 'Cy', 'Di'].entries()) {
      if (i >= 2) await user.click(screen.getByRole('button', { name: '+ Add player' }));
      await user.type(document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]')[i], n);
    }
  };
  const playedLastTime = (nassau?: { mode: '1v1' | '2v2' }) =>
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'r0',
          date: '2026-09-01',
          createdAt: 1,
          updatedAt: 1,
          players: [{ id: 'p1', name: 'Al' }, { id: 'p2', name: 'Bo' }],
          holes: realCard18(),
          games: nassau ? ['nassau'] : ['skins'],
          options: {
            useNet: false,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: {},
            ...(nassau ? { nassau: { ...nassau, teamA: ['p1'], teamB: ['p2'] } } : {}),
          },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );

  it('default to two against two rather than leaving two players out', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await fourNamed(user);
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Nassau' }));
    await user.click(screen.getByRole('button', { name: 'Match Play' }));
    await user.click(screen.getByRole('button', { name: /Start Round/i }));

    const names = (ids: string[]) => ids.map((id) => started[0].players.find((p) => p.id === id)!.name);
    for (const teams of [started[0].options.nassau!, started[0].options.matchPlay!]) {
      expect(teams.mode).toBe('2v2');
      expect(names(teams.teamA)).toEqual(['Al', 'Bo']);
      expect(names(teams.teamB)).toEqual(['Cy', 'Di']);
    }
  });

  it('stay one against one when the user picks it', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await fourNamed(user);
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Nassau' }));
    // Nassau is the only side game picked, so its switch is the only one.
    await user.click(screen.getByRole('button', { name: '1 v 1' }));
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].options.nassau!.mode).toBe('1v1');
  });

  it('keep the format remembered from last time', async () => {
    playedLastTime({ mode: '1v1' });
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await fourNamed(user);
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].options.nassau!.mode).toBe('1v1');
  });

  it('are still singles with two players', async () => {
    playedLastTime();
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(inputs[1], 'Bo');
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Nassau' }));
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].options.nassau!.mode).toBe('1v1');
  });
});

describe('numbers typed into setup', () => {
  const twoNamed = async (user: ReturnType<typeof userEvent.setup>) => {
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(inputs[1], 'Bo');
  };

  it('keep a Wolf multiplier a whole number from 1, and let the box be cleared mid-edit', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    for (const [i, n] of ['Al', 'Bo', 'Cy'].entries()) {
      if (i >= inputs.length) await user.click(screen.getByRole('button', { name: '+ Add player' }));
      await user.type(document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]')[i], n);
    }
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Skins' }));
    await user.click(screen.getByRole('button', { name: 'Wolf' }));
    const lone = screen.getByLabelText<HTMLInputElement>('Lone Wolf ×');
    const blind = screen.getByLabelText<HTMLInputElement>('Blind Wolf ×');
    await user.clear(lone);
    expect(lone.value).toBe('');
    await user.type(lone, '0');
    await user.clear(blind);
    await user.type(blind, '2.6');
    await user.tab();
    expect(lone.value).toBe('1');
    expect(blind.value).toBe('3');
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].options.loneWolfMultiplier).toBe(1);
    expect(started[0].options.blindWolfMultiplier).toBe(3);
  });

  it('does not carry a broken multiplier forward from last time', async () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'r0',
          date: '2026-09-01',
          createdAt: 1,
          updatedAt: 1,
          players: [{ id: 'p1', name: 'Al' }, { id: 'p2', name: 'Bo' }, { id: 'p3', name: 'Cy' }],
          holes: realCard18(),
          games: ['wolf'],
          options: { useNet: false, stablefordMode: 'standard', loneWolfMultiplier: 0, blindWolfMultiplier: -2.5, stakes: {} },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await user.click(screen.getByRole('button', { name: /Same crew/ }));
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].options.loneWolfMultiplier).toBe(2);
    expect(started[0].options.blindWolfMultiplier).toBe(3);
  });

  it('round a decimal stroke handicap to whole strokes, either side of scratch', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    await twoNamed(user);
    const [al, bo] = screen.getAllByPlaceholderText<HTMLInputElement>('HCP');
    await user.type(al, '12.7');
    await user.tab();
    expect(al.value).toBe('13');
    // Typed and straight to Start.
    await user.type(bo, '-2.5');
    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(started[0].players.map((p) => p.handicap)).toEqual([13, -2]);
  });
});

describe('a course with a slope and rating', () => {
  const rate = async (
    user: ReturnType<typeof userEvent.setup>,
    slope: string,
    rating: string
  ) => {
    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), slope);
    await user.type(screen.getByLabelText(/^Rating$/i), rating);
  };

  const named = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], name);
  };

  it('asks players for an Index instead of working strokes out themselves', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await named(user, 'Al');
    // Unrated: the screen asks for the stroke count, as it always has.
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');

    await rate(user, '131', '74.2');
    await waitFor(() => expect(screen.getByLabelText(/Handicap Index for Al/i)).toBeTruthy());
  });

  it('shows what an Index is worth on these holes', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await named(user, 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '1');
    await rate(user, '131', '74.2');

    const index = await screen.findByLabelText(/Handicap Index for Al/i);
    await user.clear(index);
    await user.type(index, '14');

    // 14 × (131/113) + (74.2 − 72) = 18 on a par-72 card. The accessible name
    // says what the number is, rather than leaving a second figure beside the
    // first with nothing to distinguish them.
    await waitFor(() => expect(screen.getByLabelText(/Plays off 18 on these holes/i)).toBeTruthy());
  });

  it('says nothing until both figures are plausible', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await named(user, 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');

    // A slope on its own cannot convert anything.
    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '131');
    expect(screen.queryByLabelText(/Handicap Index for Al/i)).toBeNull();
  });

  it('ignores a rating that belongs to a different number of holes', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await named(user, 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: /^9 holes$/i }));
    // An 18-hole rating left on a nine: close enough to look right, twice what
    // it should be, and not used.
    await user.type(screen.getByLabelText(/^Slope$/i), '131');
    await user.type(screen.getByLabelText(/^Rating$/i), '74.2');

    expect(screen.queryByLabelText(/Handicap Index for Al/i)).toBeNull();
  });
});

describe('handicap allowances', () => {
  it('are offered per game once somebody has a handicap', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    await openHandicapOptions(user);

    // Skins is on by default.
    await waitFor(() =>
      expect(screen.getByLabelText(/Handicap allowance for Skins/i)).toBeTruthy()
    );
  });

  it('are not offered for a game being played off the card', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    await openHandicapOptions(user);
    await screen.findByLabelText(/Handicap allowance for Skins/i);

    // There are no handicap strokes to cut in a gross game.
    await user.click(screen.getByRole('button', { name: 'Gross' }));
    await waitFor(() =>
      expect(screen.queryByLabelText(/Handicap allowance for Skins/i)).toBeNull()
    );
  });

  it('show the 90% a four-ball match will play off, and 100% for singles', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Add player/i }));
    await user.click(screen.getByRole('button', { name: /Add player/i }));
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    for (const [i, name] of ['Al', 'Bo', 'Cy', 'Di'].entries()) await user.type(inputs[i], name);
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Match Play' }));
    await openHandicapOptions(user);

    // Four players open on a four-ball: 90%, the figure matchAllowanceFor
    // falls back to.
    const select = await screen.findByLabelText<HTMLSelectElement>(
      /Handicap allowance for Match Play/i
    );
    expect(select.value).toBe('90');

    // Singles: the handbook's 100%, as the engine plays it.
    await user.click(screen.getByRole('button', { name: '1 v 1' }));
    await waitFor(() => expect(select.value).toBe('100'));
    await user.click(screen.getByRole('button', { name: '2 v 2' }));
    await waitFor(() => expect(select.value).toBe('90'));
  });
});

describe('a Handicap Index and a course with no slope or rating', () => {
  /** Two players, one of them carrying an Index from a previous round. */
  const prior = {
    id: 'r1',
    date: '2026-09-01',
    createdAt: 1,
    updatedAt: 2,
    players: [
      { id: 'p1', name: 'Al', index: 12.4 },
      { id: 'p2', name: 'Bo', index: 8.1 },
    ],
    holes: Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4 })),
    games: ['skins'],
    options: {
      useNet: true,
      stablefordMode: 'standard',
      loneWolfMultiplier: 2,
      blindWolfMultiplier: 3,
      stakes: {},
    },
    scores: {},
    wolf: {},
    status: 'finished',
  };

  /** The note, not the <strong> inside it — that node's text is only the lead-in. */
  const warning = () => screen.queryByText(/Handicaps won’t apply/)?.closest('p') ?? null;

  it('says so when a recalled crew brings Indexes and the course has neither', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([prior]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Same crew/ }));

    const note = warning();
    expect(note).not.toBeNull();
    expect(note!.textContent).toMatch(/until slope and rating are entered/);
    // The holes row is still shut, so the warning has to be up here — a note
    // inside a collapsed row is a note nobody can see.
    expect(note!.closest('.setup-row')).toBeNull();
  });

  it('moves onto the slope and rating once course search has cleared them', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '113');
    await user.type(screen.getByLabelText(/^Rating$/i), '72');
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    const index = await screen.findByLabelText(/Handicap Index for Al/i);
    await user.type(index, '12.4');

    await pickFromSearch(user);

    const note = warning();
    expect(note).not.toBeNull();
    // Beside the fields that have to be filled, not up on the players card.
    expect(note!.closest('.setup-row')?.textContent).toMatch(/Holes & pars/);
    expect(screen.getByLabelText(/^Slope$/i)).toHaveProperty('value', '');
    expect(screen.getByLabelText(/^Rating$/i)).toHaveProperty('value', '');
  });

  it('goes away once slope and rating are entered', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([prior]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Same crew/ }));
    expect(warning()).not.toBeNull();

    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '113');
    await user.type(screen.getByLabelText(/^Rating$/i), '72');
    await waitFor(() => expect(warning()).toBeNull());
  });

  it('says nothing when no selected game uses handicaps', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([prior]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Same crew/ }));
    expect(warning()).not.toBeNull();

    // Skins was the only game; without it nothing on the card is net.
    await openRow(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Skins' }));
    await waitFor(() => expect(warning()).toBeNull());
  });

  it('says nothing when the only handicap game is set to gross', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([prior]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await user.click(screen.getByRole('button', { name: /Same crew/ }));
    expect(warning()).not.toBeNull();

    await openRow(user, 'Games');
    await openHandicapOptions(user);
    await user.click(screen.getByRole('button', { name: 'Gross' }));
    await waitFor(() => expect(warning()).toBeNull());
  });

  it('says nothing when nobody has an Index', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    expect(warning()).toBeNull();
  });
});

describe('telling the two handicap numbers apart', () => {
  it('says which figure is entered and which is worked out', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '1');

    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '113');
    await user.type(screen.getByLabelText(/^Rating$/i), '72');

    const index = await screen.findByLabelText(/Handicap Index for Al/i);
    await user.clear(index);
    await user.type(index, '14');

    // Two numbers sit side by side in the row. Each has to say what it is, or
    // this is the par-over-stroke-index problem again in a different card.
    await waitFor(() => expect(screen.getByLabelText(/Plays off 14/i)).toBeTruthy());
    expect(screen.getByLabelText(/Handicap Index for Al/i)).toBeTruthy();
  });

  it('changes the hint to describe the field actually on screen', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(inputs[0], 'Al');
    await user.type(screen.getByLabelText(/^Handicap for Al$/i), '14');
    expect(document.body.textContent).toMatch(/Enter handicaps to score net/i);

    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '113');
    await user.type(screen.getByLabelText(/^Rating$/i), '72');

    // The box is asking for an Index now, so the hint cannot go on calling it
    // a handicap.
    await waitFor(() => expect(document.body.textContent).toMatch(/Handicap Index/i));
    expect(document.body.textContent).not.toMatch(/Enter handicaps to score net/i);
  });
});

describe('telling you what just happened, where it happened', () => {
  const saved: SavedCourse = {
    id: 'c9',
    name: 'Bramble Ridge GC',
    holes: realCard18(),
  };

  it('confirms a loaded course inside the row you loaded it from', async () => {
    // It used to render once at the foot of the screen, which on a phone put
    // it over a thousand pixels below the fold — a confirmation nobody can see
    // is not a confirmation.
    localStorage.setItem('press.courses.v1', JSON.stringify([saved]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.click(document.querySelector('.saved-course-load')!);

    const note = await screen.findByText('Loaded "Bramble Ridge GC"');
    expect(note.closest('.setup-row')).not.toBeNull();
    expect(
      note.closest('.setup-row')?.querySelector('.setup-row-head')?.textContent
    ).toContain('Course');
  });

  it('confirms a saved course inside the row you saved it from', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.type(document.querySelector('.course-search input')!, 'Muirfield');
    await openRow(user, 'Holes & pars');
    await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));

    const note = await screen.findByText('Saved "Muirfield"');
    expect(
      note.closest('.setup-row')?.querySelector('.setup-row-head')?.textContent
    ).toContain('Holes & pars');
  });

  it('says the course was not saved when the phone is full, and keeps the name', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.type(document.querySelector('.course-search input')!, 'Muirfield');
    await openRow(user, 'Holes & pars');

    const restore = refuseStorageKey('press.courses.v1');
    try {
      await user.click(screen.getByRole('button', { name: /Save this course for next time/ }));
      expect(screen.getByRole('alert').textContent).toMatch(/wasn’t kept/);
      expect(screen.queryByText('Saved "Muirfield"')).toBeNull();
      expect((document.querySelector('.course-search input') as HTMLInputElement).value).toBe(
        'Muirfield'
      );
      expect(localStorage.getItem('press.courses.v1')).toBeNull();
    } finally {
      restore();
    }
  });

  it('announces the confirmation rather than only drawing it', async () => {
    localStorage.setItem('press.courses.v1', JSON.stringify([saved]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.click(document.querySelector('.saved-course-load')!);

    expect((await screen.findByText('Loaded "Bramble Ridge GC"')).getAttribute('role')).toBe(
      'status'
    );
  });
});

describe('every field says what it is', () => {
  it('names the player inputs, which a placeholder alone does not', async () => {
    // A placeholder is not an accessible name, and it disappears the moment
    // somebody types into the field. Every other input on this screen had an
    // aria-label; the first one on it did not. A combobox rather than a
    // textbox: the field suggests names already on the phone.
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);

    expect(screen.getByRole('combobox', { name: 'Name of player 1' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Name of player 2' })).toBeTruthy();

    await user.type(screen.getByRole('combobox', { name: 'Name of player 1' }), 'Alex');
    // Still named after the placeholder has gone.
    expect(screen.getByRole('combobox', { name: 'Name of player 1' })).toBeTruthy();
  });

  it('leaves no input on the screen without a name', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await openRow(user, 'Holes & pars');

    const unnamed = [...document.querySelectorAll('input, select')].filter(
      (el) => !el.getAttribute('aria-label') && !el.closest('label')
    );
    expect(unnamed.map((el) => el.className)).toEqual([]);
  });
});

/**
 * Where the Start button lives, and what travels with it.
 *
 * The button is pinned to the bottom of a screen you have to scroll, so an
 * error it produces has to be pinned with it. Left in the flow above the bar
 * it can be scrolled off the screen while the button that wrote it stays in
 * reach — press, nothing happens, no reason given. The markup is the whole
 * guard here: the CSS invariants are in `overscroll.test.ts`.
 */
describe('the pinned Start bar', () => {
  it('holds the button', () => {
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const cta = screen.getByRole('button', { name: /Start Round/i });
    expect(cta.closest('.screen-foot')).not.toBeNull();
    // And is the screen's last child, so it has somewhere to stick from.
    const screenEl = document.querySelector('.screen')!;
    expect(screenEl.querySelector(':scope > .screen-foot')).not.toBeNull();
  });

  it('keeps a refusal beside the button that caused it, and says it out loud', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(<Setup onCancel={() => {}} onStart={onStart} />);

    await user.click(screen.getByRole('button', { name: /Start Round/i }));
    expect(onStart).not.toHaveBeenCalled();

    const error = document.querySelector('.screen-foot .error')!;
    expect(error).not.toBeNull();
    expect(error.textContent).toContain('player');
    expect(error.getAttribute('role')).toBe('alert');
  });
});

/**
 * How much of the screen the Players card spends.
 *
 * New Round scrolled with every row collapsed, which is the state a returning
 * user lands on — so the shortcuts had to stop costing two rows to say one
 * thing. "+ Add player" and the recall chips both add a single player and now
 * share a line; the chips' visible "Recent" label is gone, which is 55px of
 * the width that decides whether the line holds at 360px.
 *
 * Neither is visible to a unit test as pixels. What is testable is the markup
 * that produces them, and the accessible name the dropped label took with it.
 */
describe('the players card shortcuts', () => {
  const withRound = () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'r0',
          course: 'Torrey Pines South',
          date: '2026-09-01',
          createdAt: 1,
          updatedAt: 1,
          players: [{ id: 'p1', name: 'Alex' }],
          holes: realCard18(),
          games: ['skins'],
          options: {
            useNet: false,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: {},
          },
          scores: {},
          wolf: {},
          status: 'finished',
        },
      ])
    );
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
  };

  it('puts the recall chips on the same row as the button they belong beside', () => {
    withRound();
    const row = document.querySelector('.add-row')!;
    expect(row).not.toBeNull();
    expect(row.querySelector('.add')).not.toBeNull();
    expect(row.querySelector('.recent-chips')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Add Alex' }).closest('.add-row')).toBe(row);
  });

  it('names the chip group, now that nothing on screen labels it', () => {
    withRound();
    const group = screen.getByRole('group', { name: /recent/i });
    expect(group.className).toContain('recent-chips');
    // And no visible label left behind to say it twice.
    expect(document.querySelector('.recent-chips-label')).toBeNull();
  });

  it('still opens with every row collapsed once a round has been played', () => {
    withRound();
    for (const row of ['Course', 'Games', 'Holes & pars']) expect(rowOpen(row)).toBe(false);
  });
});

describe('a course with more than eighteen holes', () => {
  // A 27-hole card can arrive by link and be saved. The round is a nine or an
  // eighteen — Nassau's nines and the Front/Back split assume it — so it plays
  // as its first eighteen, and the note says so.
  it('loads as its first eighteen', async () => {
    const card = realCard18();
    const saved: SavedCourse = {
      id: 'c27',
      name: 'Three Nines',
      holes: [...card, ...card.slice(0, 9).map((h) => ({ ...h, number: h.number + 18 }))],
      slope: 120,
      rating: 100,
    };
    localStorage.setItem('press.courses.v1', JSON.stringify([saved]));
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    await user.click(document.querySelector('.saved-course-load')!);

    await screen.findByText('Loaded the first 18 of "Three Nines" (27 holes)');
    expect(screen.getByRole('button', { name: '18 holes' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelectorAll('.par-tile').length).toBe(18);
  });
});

describe('deleting a saved course the phone refuses', () => {
  it('says so instead of throwing, and keeps the course', async () => {
    localStorage.setItem(
      'press.courses.v1',
      JSON.stringify([{ id: 'c9', name: 'Bramble Ridge GC', holes: realCard18() }])
    );
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    await openRow(user, 'Course');
    const restore = refuseStorageKey('press.courses.v1');
    try {
      await user.click(screen.getByRole('button', { name: 'Delete saved course Bramble Ridge GC' }));
      await user.click(
        screen.getByRole('button', { name: 'Tap again to delete saved course Bramble Ridge GC' })
      );
      expect(document.querySelector('.error')?.textContent).toMatch(/wasn’t deleted/);
    } finally {
      restore();
    }
    expect(JSON.parse(localStorage.getItem('press.courses.v1')!)).toHaveLength(1);
  });
});

describe('live game eligibility, Estimate HCP selector, Quick Setup feedback, and Back guard', () => {
  it('annotates and disables player-count-incompatible games live', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await openRow(user, 'Games');

    const vegas = screen.getByRole('button', { name: 'Vegas' }) as HTMLButtonElement;
    const sixes = screen.getByRole('button', { name: 'Sixes (6-6-6)' }) as HTMLButtonElement;
    const wolf = screen.getByRole('button', { name: 'Wolf' }) as HTMLButtonElement;
    expect(vegas.disabled).toBe(true);
    expect(sixes.disabled).toBe(true);
    expect(wolf.disabled).toBe(true);
    expect(screen.getByText('Vegas needs at least 4 players.')).toBeTruthy();
    expect(screen.getByText('Sixes (6-6-6) is a 4-player game.')).toBeTruthy();
    expect(screen.getByText('Wolf needs at least 3 players.')).toBeTruthy();
  });

  it('lets Estimate HCP pick which player to estimate, including Index on a rated course', async () => {
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');

    await user.click(screen.getByRole('button', { name: /Estimate HCP/ }));
    const group = screen.getByRole('group', { name: 'Player to estimate' });
    await user.click(within(group).getByRole('button', { name: 'Bo' }));
    await user.click(screen.getByRole('button', { name: /Shoots ~85/ }));
    expect((screen.getByLabelText('Handicap for Bo') as HTMLInputElement).value).toBe('12');

    // Also remains usable when the course is rated, estimating Index instead.
    await openRow(user, 'Holes & pars');
    await user.type(screen.getByLabelText(/^Slope$/i), '125');
    await user.type(screen.getByLabelText(/^Rating$/i), '72.0');
    await user.click(within(group).getByRole('button', { name: 'Al' }));
    await user.click(screen.getByRole('button', { name: /Shoots ~95/ }));
    expect((screen.getByLabelText('Handicap Index for Al') as HTMLInputElement).value).toBe('22');
  });

  it('requires two taps to delete a saved crew', async () => {
    localStorage.setItem(
      'press.crews.v1',
      JSON.stringify([
        {
          id: 'crew-1',
          name: 'Saturday 4',
          members: [{ name: 'Al' }, { name: 'Bo' }],
          updatedAt: 1,
        },
      ])
    );
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);

    await user.click(screen.getByRole('button', { name: 'Delete saved crew Saturday 4' }));
    expect(screen.getByRole('button', { name: /Load saved crew Saturday 4/ })).toBeTruthy();

    await user.click(
      screen.getByRole('button', { name: 'Tap again to delete saved crew Saturday 4' })
    );
    expect(screen.queryByRole('button', { name: /Load saved crew Saturday 4/ })).toBeNull();
  });

  it('reports when Quick Setup course lookup misses or matches', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ courses: [] }) }) as Response)
    );
    const user = userEvent.setup();
    render(<Setup onCancel={() => {}} onStart={() => {}} />);

    const qs = screen.getByRole('textbox', { name: 'Quick round setup' });
    await user.type(qs, 'Al, Bo at Mystery Links, $5 skins');
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toMatch(/Couldn’t find scorecard for “Mystery Links”/)
    );
  });

  it('aborts nearby course fetch on unmount and confirms Back only when edited', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    let capturedSignal: AbortSignal | undefined;
    const origGeo = navigator.geolocation;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (p: GeolocationPosition) => void) =>
          ok({ coords: { latitude: 33.9, longitude: -117.2 } } as GeolocationPosition),
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            capturedSignal = init?.signal;
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          })
      )
    );

    try {
      const { unmount } = render(<Setup onCancel={onCancel} onStart={() => {}} />);
      // Unmodified Back leaves in 1 tap.
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(onCancel).toHaveBeenCalledTimes(1);

      await openRow(user, 'Course');
      await user.click(screen.getByRole('button', { name: /Use GPS — near you/ }));
      await waitFor(() => expect(capturedSignal).toBeTruthy());
      expect(capturedSignal!.aborted).toBe(false);

      // Editing asks for confirmation before leaving.
      await user.type(document.querySelector('.course-search input')!, 'Pebble');
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert').textContent).toContain('Discard your changes');
      // Back is in the pinned header, so the prompt can open above the fold:
      // focus goes into it, on the answer that loses nothing.
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
      // Tapped again with the prompt already open (say, scrolled away): still one
      // prompt, and focus is back on it rather than nothing happening.
      (document.querySelector('.course-search input') as HTMLElement).focus();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
      // Dismissing the prompt returns focus to Back rather than dropping it to <body>.
      await user.click(screen.getByRole('button', { name: 'Keep editing' }));
      expect(screen.queryByText(/Discard your changes/)).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back' }));

      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Discard & leave' }));
      expect(onCancel).toHaveBeenCalledTimes(2);

      unmount();
      expect(capturedSignal!.aborted).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: origGeo });
    }
  });

  it('defaults Event rounds to no group side games/$0, shows event pots, and allows starting without picking side games', async () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          id: 'prev-round',
          course: 'Pebble Beach',
          date: '2026-12-01',
          createdAt: 1,
          updatedAt: 2,
          players: [
            { id: 'p1', name: 'Al' },
            { id: 'p2', name: 'Bo' },
          ],
          holes: realCard18(),
          games: ['skins', 'nassau'],
          options: {
            useNet: false,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: { skins: 5, nassau: 10 },
          },
          scores: {},
          wolf: {},
          status: 'finished',
        } satisfies Round,
      ])
    );
    const onStart = vi.fn();
    const user = userEvent.setup();
    render(
      <Setup
        event={{ name: 'Saturday Game', pots: { skins: 10, low: 5, net: true } }}
        onCancel={() => {}}
        onStart={onStart}
      />
    );

    // Event banner states active pots clearly.
    expect(screen.getByText(/Event pots: \$10 skins · \$5 low score · Net/)).toBeTruthy();

    // Row is clearly labeled as optional group side games and does not inherit $5/$10 from last round.
    const gamesRow = document
      .querySelectorAll<HTMLElement>('.setup-row-head')
      .values()
      .find((el) => el.textContent?.includes('Group side games'))!;
    expect(gamesRow).toBeTruthy();
    expect(gamesRow.textContent).toContain('None (optional)');
    expect(gamesRow.textContent).not.toContain('$5');
    expect(gamesRow.textContent).not.toContain('$10');

    // Handicap field remains accessible when the event pots are scored net.
    expect(screen.getAllByLabelText(/Handicap|Index/).length).toBeGreaterThan(0);

    // Opening the row explains that side games are separate from event pots.
    await openRow(user, 'Group side games');
    expect(
      screen.getByText(/Optional side games just within your foursome — separate from the event pots/)
    ).toBeTruthy();

    // Can start directly with zero extra group side games (falls back to $0 strokePlay).
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));

    expect(onStart).toHaveBeenCalledTimes(1);
    const started = onStart.mock.calls[0][0] as Round;
    expect(started.games).toEqual(['strokePlay']);
    expect(started.options.stakes).toEqual({});
    expect(started.event).toEqual({ name: 'Saturday Game', pots: { skins: 10, low: 5, net: true } });
  });
});
