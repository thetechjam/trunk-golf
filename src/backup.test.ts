import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildBackup,
  backupFilename,
  parseBackup,
  mergeRounds,
  mergeCourses,
  restoreBackup,
  restoreFromFile,
  describeRestore,
  offerBackup,
  BACKUP_FORMAT,
} from './backup';
import { getSettings } from './storage';
import { makeRound, player, scrambleRound } from './games/testFixtures';
import { creditShot, driveStatus } from './games/scramble';
import type { Round, SavedCourse } from './types';

// Vitest runs in node — back localStorage with a Map, as storage.test.ts does.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const round = (id: string, updatedAt: number, over: Partial<Round> = {}): Round => ({
  ...makeRound({ players: [player('p1', 'Al'), player('p2', 'Bo')] }),
  id,
  updatedAt,
  ...over,
});

const course = (id: string, name: string): SavedCourse => ({
  id,
  name,
  holes: [{ number: 1, par: 4, strokeIndex: 1 }],
});

const text = (v: unknown) => JSON.stringify(v);

describe('buildBackup', () => {
  it('stamps the file so a reader can identify it', () => {
    const b = buildBackup([], [], '1.2.3', new Date('2026-09-11T12:00:00Z'));
    expect(b.app).toBe('press');
    expect(b.format).toBe(BACKUP_FORMAT);
    expect(b.appVersion).toBe('1.2.3');
    expect(b.exportedAt).toBe('2026-09-11T12:00:00.000Z');
  });

  it('carries the rounds and courses it was given', () => {
    const b = buildBackup([round('a', 1)], [course('c1', 'Pebble')], '1.0.0');
    expect(b.rounds).toHaveLength(1);
    expect(b.courses[0].name).toBe('Pebble');
  });

  it('round-trips through JSON', () => {
    const b = buildBackup([round('a', 5)], [course('c1', 'Pebble')], '1.0.0');
    const parsed = parseBackup(text(b));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.file.rounds).toEqual(b.rounds);
    expect(parsed.file.courses).toEqual(b.courses);
  });
});

describe('backupFilename', () => {
  it('is dated so downloads sort chronologically', () => {
    // Constructed in local time, because that is what the name reads from.
    expect(backupFilename(new Date(2026, 8, 11))).toBe('trunk-backup-2026-09-11.json');
  });

  it('zero-pads single-digit months and days', () => {
    expect(backupFilename(new Date(2026, 0, 5))).toBe('trunk-backup-2026-01-05.json');
  });
});

describe('parseBackup', () => {
  it('rejects text that is not JSON', () => {
    const r = parseBackup('not json {');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/valid JSON/);
  });

  it('rejects JSON that is not a Trunk backup', () => {
    const r = parseBackup(text({ some: 'other file' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Trunk backup/);
  });

  it('rejects a format from a newer version rather than guessing', () => {
    const r = parseBackup(text({ app: 'press', format: BACKUP_FORMAT + 1, rounds: [] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/newer version/);
  });

  it('accepts a file with no rounds or courses key at all', () => {
    const r = parseBackup(text({ app: 'press', format: 1 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds).toEqual([]);
    expect(r.file.courses).toEqual([]);
  });

  it('drops a damaged round but keeps the rest of the file', () => {
    const r = parseBackup(
      text({ app: 'press', format: 1, rounds: [round('good', 1), { id: 'bad' }], courses: [] })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds.map((x) => x.id)).toEqual(['good']);
    expect(r.droppedRounds).toBe(1);
  });

  it('fills in the fields an older or hand-edited file left out', () => {
    // `wolf` is dereferenced by the Wolf engine without a check; a round
    // without it passed validation and threw on the Hole tab.
    const bare = round('bare', 1) as unknown as Record<string, unknown>;
    delete bare.wolf;
    bare.presses = 'nope';
    bare.junk = 7;
    const r = parseBackup(text({ app: 'press', format: 1, rounds: [bare], courses: [] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const got = r.file.rounds[0];
    expect(got.wolf).toEqual({});
    expect(got.presses).toEqual([]);
    expect(got.junk).toEqual({});
    expect(r.droppedRounds).toBe(0);
  });

  it('drops a hole with no number or par rather than the round', () => {
    const r = parseBackup(
      text({
        app: 'press',
        format: 1,
        rounds: [round('h', 1, { holes: [{ number: 1, par: 4 }, null, { par: 3 }] as never })],
        courses: [],
      })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds[0].holes).toEqual([{ number: 1, par: 4 }]);
  });

  it('drops a round naming a game this build has no engine for', () => {
    const r = parseBackup(
      text({ app: 'press', format: 1, rounds: [round('x', 1, { games: ['bridge'] } as never)] })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds).toEqual([]);
    expect(r.droppedRounds).toBe(1);
  });

  it('keeps a round using a game that does exist', () => {
    const r = parseBackup(text({ app: 'press', format: 1, rounds: [round('x', 1, { games: ['skins'] })] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds).toHaveLength(1);
  });

  it('drops a round with no timestamps, which every merge rule reads', () => {
    const { updatedAt: _u, ...noStamp } = round('x', 1);
    const r = parseBackup(text({ app: 'press', format: 1, rounds: [noStamp] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds).toEqual([]);
  });

  it('drops a malformed course', () => {
    const r = parseBackup(
      text({ app: 'press', format: 1, courses: [course('c1', 'Ok'), { id: 'c2' }] })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.courses.map((c) => c.id)).toEqual(['c1']);
    expect(r.droppedCourses).toBe(1);
  });
});

describe('mergeRounds', () => {
  it('adds a round the device has never seen', () => {
    const { rounds, report } = mergeRounds([round('a', 1)], [round('b', 1)]);
    expect(rounds.map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(report).toEqual({ added: 1, updated: 0, kept: 0 });
  });

  it('takes the newer copy on a collision', () => {
    const { rounds, report } = mergeRounds([round('a', 10)], [round('a', 20)]);
    expect(rounds[0].updatedAt).toBe(20);
    expect(report).toEqual({ added: 0, updated: 1, kept: 0 });
  });

  it('keeps local work that is newer than the backup', () => {
    const { rounds, report } = mergeRounds([round('a', 30)], [round('a', 20)]);
    expect(rounds[0].updatedAt).toBe(30);
    expect(report).toEqual({ added: 0, updated: 0, kept: 1 });
  });

  it('keeps the local copy on a tie — not overwriting is the reversible choice', () => {
    const mine = round('a', 20, { course: 'mine' });
    const { rounds } = mergeRounds([mine], [round('a', 20, { course: 'theirs' })]);
    expect(rounds[0].course).toBe('mine');
  });

  it('never deletes a local round the backup does not contain', () => {
    const { rounds } = mergeRounds([round('a', 1), round('b', 1)], [round('c', 1)]);
    expect(rounds.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('is idempotent — restoring the same file twice changes nothing', () => {
    const incoming = [round('a', 5), round('b', 5)];
    const once = mergeRounds([], incoming);
    const twice = mergeRounds(once.rounds, incoming);
    expect(twice.rounds).toEqual(once.rounds);
    expect(twice.report).toEqual({ added: 0, updated: 0, kept: 2 });
  });
});

describe('mergeCourses', () => {
  it('adds a course the device does not have', () => {
    const { courses, report } = mergeCourses([course('c1', 'A')], [course('c2', 'B')]);
    expect(courses).toHaveLength(2);
    expect(report.added).toBe(1);
  });

  it('never overwrites a saved course edited on this device', () => {
    const { courses, report } = mergeCourses(
      [course('c1', 'My corrected name')],
      [course('c1', 'Old name')]
    );
    expect(courses[0].name).toBe('My corrected name');
    expect(report).toEqual({ added: 0, updated: 0, kept: 1 });
  });
});

describe('restoreBackup', () => {
  beforeEach(() => store.clear());

  it('writes merged rounds and courses into storage', () => {
    store.set('press.rounds.v1', text([round('a', 1)]));
    const file = buildBackup([round('b', 1)], [course('c1', 'Pebble')], '1.0.0');

    const r = restoreBackup(text(file));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rounds).toEqual({ added: 1, updated: 0, kept: 0 });
    expect(r.courses.added).toBe(1);

    const saved = JSON.parse(store.get('press.rounds.v1') as string) as Round[];
    expect(saved.map((x) => x.id).sort()).toEqual(['a', 'b']);
    expect(JSON.parse(store.get('press.courses.v1') as string)).toHaveLength(1);
  });

  it('reports the parse failure and writes nothing', () => {
    store.set('press.rounds.v1', text([round('a', 1)]));
    const r = restoreBackup('nope');
    expect(r.ok).toBe(false);
    expect(JSON.parse(store.get('press.rounds.v1') as string)).toHaveLength(1);
  });

  it('leaves storage untouched when the write does not fit', () => {
    const before = text([round('a', 1)]);
    store.set('press.rounds.v1', before);
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

    const r = restoreBackup(text(buildBackup([round('b', 1)], [], '1.0.0')));
    setItem.mockRestore();

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/room/);
    expect(store.get('press.rounds.v1')).toBe(before);
  });

  it('counts entries dropped as damaged so the user is told', () => {
    const r = restoreBackup(text({ app: 'press', format: 1, rounds: [{ id: 'bad' }], courses: [] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.dropped).toBe(1);
  });
});

describe('who is who travels with the backup', () => {
  beforeEach(() => store.clear());

  const people = { aliases: { al: 'Alex' }, distinct: ['jordan|jordy'] };
  const names = () =>
    (JSON.parse(store.get('press.rounds.v1') as string) as Round[]).map((r) => r.players[0].name);

  it('is written when there is some, and left out when there is none', () => {
    expect(buildBackup([], [], '1', new Date(), people).people).toEqual(people);
    expect(buildBackup([], [], '1', new Date(), { aliases: {}, distinct: [] })).not.toHaveProperty(
      'people'
    );
  });

  it('reads back only well-formed entries', () => {
    const parsed = parseBackup(
      text({
        app: 'press',
        format: BACKUP_FORMAT,
        rounds: [],
        courses: [],
        people: { aliases: { al: 'Alex', bad: 4, '': 'X' }, distinct: ['a|b', 'nope', 7] },
      })
    );
    expect(parsed.ok && parsed.file.people).toEqual({ aliases: { al: 'Alex' }, distinct: ['a|b'] });
  });

  it('restores merged names, and renames the rounds on this phone to match', () => {
    store.set('press.rounds.v1', text([round('a', 1)])); // Al and Bo, typed here
    const r = restoreBackup(text(buildBackup([], [], '1', new Date(), people)));
    expect(r.ok && r.people).toBe(1);
    expect(names()).toEqual(['Alex']);
    expect(JSON.parse(store.get('press.aliases.v1') as string)).toEqual({ al: 'Alex' });
    expect(JSON.parse(store.get('press.distinct.v1') as string)).toEqual(['jordan|jordy']);
  });

  it('keeps this phone’s own answer when the two disagree', () => {
    store.set('press.aliases.v1', text({ al: 'Albert' }));
    const r = restoreBackup(text(buildBackup([round('a', 1)], [], '1', new Date(), people)));
    expect(r.ok && r.people).toBe(0);
    expect(names()).toEqual(['Albert']);
  });

  it('will not restore a merge that loops against one made here', () => {
    store.set('press.aliases.v1', text({ alex: 'Al' }));
    restoreBackup(text(buildBackup([], [], '1', new Date(), people)));
    expect(JSON.parse(store.get('press.aliases.v1') as string)).toEqual({ alex: 'Al' });
  });

  it('drops a "two people" answer for a pair since merged', () => {
    store.set('press.distinct.v1', text(['al|alex']));
    restoreBackup(text(buildBackup([], [], '1', new Date(), people)));
    expect(JSON.parse(store.get('press.distinct.v1') as string)).toEqual(['jordan|jordy']);
  });

  it('restores an older file with no people data exactly as before', () => {
    store.set('press.aliases.v1', text({ al: 'Alex' }));
    const r = restoreBackup(text({ app: 'press', format: 1, rounds: [round('b', 1)], courses: [] }));
    expect(r.ok && r.people).toBe(0);
    expect(JSON.parse(store.get('press.aliases.v1') as string)).toEqual({ al: 'Alex' });
  });

  it('puts the names back when the rounds write fails after they were written', () => {
    store.set('press.aliases.v1', text({ bo: 'Bob' }));
    const real = localStorage.setItem;
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'press.rounds.v1') throw new DOMException('quota', 'QuotaExceededError');
      real(k, v);
    });
    const r = restoreBackup(text(buildBackup([round('b', 1)], [], '1', new Date(), people)));
    setItem.mockRestore();
    expect(r.ok).toBe(false);
    expect(JSON.parse(store.get('press.aliases.v1') as string)).toEqual({ bo: 'Bob' });
    expect(store.has('press.distinct.v1')).toBe(false);
  });

  it('leaves the names untouched too when the write does not fit', () => {
    store.set('press.aliases.v1', text({ bo: 'Bob' }));
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    const r = restoreBackup(text(buildBackup([round('b', 1)], [], '1', new Date(), people)));
    setItem.mockRestore();
    expect(r.ok).toBe(false);
    expect(JSON.parse(store.get('press.aliases.v1') as string)).toEqual({ bo: 'Bob' });
    expect(store.has('press.distinct.v1')).toBe(false);
  });
});

describe('a scramble in a backup', () => {
  const scramble = (): Round => {
    const r = scrambleRound({
      teams: [
        { id: 'k3f9ab21', name: 'Jesse & Sam', members: ['Jesse', 'Sam', 'Al'] },
        { id: 'm7q2xz04', name: 'Cy & Di', members: ['Cy', 'Di'] },
      ],
      minDrives: 2,
      scores: { 1: { k3f9ab21: 4, m7q2xz04: 5 } },
    });
    return { ...creditShot(creditShot(r, 1, 'k3f9ab21', 0, 2), 1, 'm7q2xz04', 3, 1), id: 's', updatedAt: 9 };
  };

  it('keeps the teams, the minimum and the credits through export and restore', () => {
    const b = buildBackup([scramble()], [], '1.0.0');
    const parsed = parseBackup(text(b));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const got = parsed.file.rounds[0];
    expect(got.options.scramble).toEqual(scramble().options.scramble);
    expect(got.shots).toEqual({ 1: { k3f9ab21: [2], m7q2xz04: [-1, -1, -1, 1] } });
    expect(driveStatus(got, 'k3f9ab21')).toEqual(driveStatus(scramble(), 'k3f9ab21'));
  });

  it('reads credits of the wrong shape as none rather than trusting them', () => {
    const bad = { ...scramble(), shots: 'nope' } as unknown as Record<string, unknown>;
    const r = parseBackup(text({ app: 'press', format: 1, rounds: [bad], courses: [] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.rounds[0].shots).toEqual({});
    expect(r.droppedRounds).toBe(0);
  });

  it('leaves a round with no credits without the field', () => {
    const parsed = parseBackup(text(buildBackup([round('a', 1)], [], '1.0.0')));
    if (!parsed.ok) throw new Error('unreadable');
    expect('shots' in parsed.file.rounds[0]).toBe(false);
  });
});

describe('offerBackup records when a backup was handed over', () => {
  // Vitest runs in node: there is no share sheet and no document. Each case
  // stands one in, and puts the runner's own navigator back afterwards so the
  // localStorage stub at the top of this file is left alone.
  const realNavigator = globalThis.navigator;
  const now = new Date('2026-11-25T18:30:00Z');

  beforeEach(() => store.clear());
  afterEach(() => {
    vi.stubGlobal('navigator', realNavigator);
    vi.stubGlobal('document', undefined);
  });

  const shareSheet = (share: () => Promise<void>) =>
    vi.stubGlobal('navigator', { canShare: () => true, share });

  it('stores lastBackupAt as the time passed in when the share sheet takes the file', async () => {
    shareSheet(async () => {});
    expect(await offerBackup(now)).toEqual({ ok: true });
    expect(getSettings().lastBackupAt).toBe(now.getTime());
  });

  it('stores it too when the file is downloaded instead', async () => {
    vi.stubGlobal('navigator', {});
    const click = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ click }) });
    expect(await offerBackup(now)).toEqual({ ok: true });
    expect(click).toHaveBeenCalledOnce();
    expect(getSettings().lastBackupAt).toBe(now.getTime());
  });

  it('stores nothing when the share sheet is closed', async () => {
    shareSheet(async () => {
      throw new DOMException('closed', 'AbortError');
    });
    expect(await offerBackup(now)).toEqual({ ok: false, aborted: true });
    expect(getSettings().lastBackupAt).toBeNull();
    expect(store.has('press.settings.v1')).toBe(false);
  });

  it('stores nothing when the share fails', async () => {
    shareSheet(async () => {
      throw new Error('share target refused');
    });
    expect(await offerBackup(now)).toEqual({ ok: false, aborted: false });
    expect(getSettings().lastBackupAt).toBeNull();
  });

  it('still reports success when the settings write is refused', async () => {
    shareSheet(async () => {});
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    try {
      expect(await offerBackup(now)).toEqual({ ok: true });
    } finally {
      setItem.mockRestore();
    }
  });

  it('writes compact JSON without pretty-print indentation', async () => {
    let sharedFile: File | undefined;
    vi.stubGlobal('navigator', {
      canShare: () => true,
      share: async (data: { files: File[] }) => {
        sharedFile = data.files[0];
      },
    });
    expect(await offerBackup(now)).toEqual({ ok: true });
    expect(sharedFile).toBeDefined();
    const content = await sharedFile!.text();
    expect(content).not.toContain('\n');
    expect(JSON.parse(content)).toMatchObject({ app: 'press', format: BACKUP_FORMAT });
  });
});

describe('a restore that covers everything on the device counts as a backup', () => {
  beforeEach(() => store.clear());
  const done = (id: string, updatedAt: number) => round(id, updatedAt, { status: 'finished' });

  it('sets lastBackupAt after a restore into an empty device', () => {
    const before = Date.now();
    const r = restoreBackup(text(buildBackup([round('a', 5), round('b', 6)], [], '1.0.0')));
    expect(r.ok).toBe(true);
    expect(getSettings().lastBackupAt).toBeGreaterThanOrEqual(before);
  });

  it('sets it when the device already held the same rounds, no newer', () => {
    store.set('press.rounds.v1', text([round('a', 5)]));
    restoreBackup(text(buildBackup([round('a', 5), round('b', 6)], [], '1.0.0')));
    expect(getSettings().lastBackupAt).not.toBeNull();
  });

  it('does not when the device holds a finished round the file lacks', () => {
    store.set('press.rounds.v1', text([done('mine', 5)]));
    const r = restoreBackup(text(buildBackup([done('b', 6)], [], '1.0.0')));
    expect(r.ok).toBe(true);
    expect(getSettings().lastBackupAt).toBeNull();
  });

  it("does not when the device's finished copy is newer than the file's", () => {
    store.set('press.rounds.v1', text([done('a', 9)]));
    const r = restoreBackup(text(buildBackup([done('a', 5)], [], '1.0.0')));
    expect(r.ok).toBe(true);
    expect(getSettings().lastBackupAt).toBeNull();
  });

  it('sets it when the only round the file lacks is one still in progress', () => {
    // The nudge counts only finished rounds, so neither does the coverage check:
    // a round being played here must not stop a transfer counting as a backup.
    store.set('press.rounds.v1', text([round('playing', 9, { status: 'in_progress' })]));
    const before = Date.now();
    const r = restoreBackup(text(buildBackup([done('a', 5), done('b', 6)], [], '1.0.0')));
    expect(r.ok).toBe(true);
    expect(getSettings().lastBackupAt).toBeGreaterThanOrEqual(before);
  });

  it('does not for a file with no rounds in it', () => {
    restoreBackup(text(buildBackup([], [course('c1', 'Pebble')], '1.0.0')));
    expect(getSettings().lastBackupAt).toBeNull();
  });

  it('does not when the restore fails', () => {
    restoreBackup('nope');
    expect(getSettings().lastBackupAt).toBeNull();
  });

  it('still restores a format 1 file with no people and no appVersion', () => {
    const r = restoreBackup(
      text({ app: 'press', format: 1, exportedAt: '2025-01-01T00:00:00Z', rounds: [round('a', 1)], courses: [] })
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rounds.added).toBe(1);
    expect(JSON.parse(store.get('press.rounds.v1') as string)).toHaveLength(1);
  });
});

describe('restoreFromFile', () => {
  beforeEach(() => store.clear());

  it("says the file couldn't be read when reading it fails", async () => {
    const r = await restoreFromFile({ text: () => Promise.reject(new Error('gone')) });
    expect(r).toEqual({ ok: false, error: "That file couldn't be read." });
    expect(store.has('press.rounds.v1')).toBe(false);
  });

  it('restores a readable file exactly as restoreBackup does', async () => {
    const body = text(buildBackup([round('a', 1)], [course('c1', 'Pebble')], '1.0.0'));
    const r = await restoreFromFile({ text: async () => body });
    expect(r).toEqual({
      ok: true,
      rounds: { added: 1, updated: 0, kept: 0 },
      courses: { added: 1, updated: 0, kept: 0 },
      dropped: 0,
      people: 0,
    });
    expect(JSON.parse(store.get('press.rounds.v1') as string)).toHaveLength(1);
  });

  it('passes a parse failure through', async () => {
    const r = await restoreFromFile({ text: async () => 'nope' });
    expect(r).toEqual({ ok: false, error: "That file isn't valid JSON." });
  });
});

describe('describeRestore', () => {
  const m = (added = 0, updated = 0, kept = 0) => ({ added, updated, kept });
  const ok = (over: Partial<Extract<Parameters<typeof describeRestore>[0], { ok: true }>> = {}) => ({
    ok: true as const,
    rounds: m(),
    courses: m(),
    dropped: 0,
    people: 0,
    ...over,
  });

  it('lists what was added and updated', () => {
    expect(describeRestore(ok({ rounds: m(3, 1), courses: m(2) }))).toBe(
      'Added 3 rounds, updated 1 round, added 2 courses.'
    );
    expect(describeRestore(ok({ rounds: m(1) }))).toBe('Added 1 round.');
  });

  it('counts what was already up to date', () => {
    expect(describeRestore(ok({ rounds: m(1, 0, 2), courses: m(0, 0, 1) }))).toBe(
      'Added 1 round · 3 items already up to date.'
    );
    expect(describeRestore(ok({ rounds: m(0, 0, 1) }))).toBe(
      'Nothing new to add · 1 item already up to date.'
    );
  });

  it("says when entries in the file couldn't be read", () => {
    expect(describeRestore(ok({ dropped: 1 }))).toBe(
      "Nothing new to add · 1 entry in the file couldn't be read."
    );
    expect(describeRestore(ok({ rounds: m(1), dropped: 2 }))).toBe(
      "Added 1 round · 2 entries in the file couldn't be read."
    );
  });

  it('mentions merged names it matched', () => {
    expect(describeRestore(ok({ people: 1 }))).toBe('Matched 1 merged name.');
    expect(describeRestore(ok({ rounds: m(2), people: 3 }))).toBe(
      'Added 2 rounds, matched 3 merged names.'
    );
  });
});
