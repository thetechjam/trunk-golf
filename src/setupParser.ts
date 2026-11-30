import type { GameType, StakeMode } from './types';

export interface ParsedRoundSetup {
  /** Player names extracted from the prompt (cleaned & title-cased). */
  players: string[];
  /** Course name if mentioned after "at <course>" or "@ <course>". */
  course?: string;
  /** 9 or 18 holes if specified. */
  holeCount?: 9 | 18;
  /** Front or back nine when specified. */
  nine?: 'front' | 'back';
  /** Games recognized in the prompt. */
  games: GameType[];
  /** Per-game stakes extracted (e.g. "$5 skins" -> { skins: 5 }). */
  stakes: Partial<Record<GameType, number>>;
  /** Cash, points, or drinks if indicated. */
  stakeMode?: StakeMode;
  /** Explicit net vs gross preference if mentioned. */
  useNet?: boolean;
  /** Skins carryover if mentioned. */
  skinsCarryover?: boolean;
}

const GAME_PATTERNS: readonly { id: GameType; re: RegExp }[] = [
  { id: 'bbb', re: /\b(?:bingo\s+bango\s+bongo|bingo\s*bango|bbb)\b/gi },
  { id: 'matchPlay', re: /\b(?:match\s*play|match)\b/gi },
  { id: 'strokePlay', re: /\b(?:stroke\s*play|medal\s*play|stroke)\b/gi },
  { id: 'skins', re: /\bskins?\b/gi },
  { id: 'nassau', re: /\bnassau\b/gi },
  { id: 'stableford', re: /\b(?:stableford|stabs)\b/gi },
  { id: 'wolf', re: /\bwolf\b/gi },
  { id: 'vegas', re: /\bvegas\b/gi },
  { id: 'sixes', re: /\b(?:sixes|6-6-6|666|round\s+robin)\b/gi },
  { id: 'junk', re: /\b(?:junk|dots|trash|greenies|sandies)\b/gi },
];

const STOP_PLAYER_WORDS = new Set([
  'me',
  'play',
  'playing',
  'with',
  'start',
  'new',
  'round',
  'golf',
  'for',
  'cash',
  'points',
  'pts',
  'drinks',
  'beers',
  'net',
  'gross',
  'holes',
  'hole',
  'front',
  'back',
  'carryover',
  'carry',
  'and',
]);

function titleCaseName(raw: string): string {
  const clean = raw.trim().replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9.'-]+$/g, '');
  if (!clean) return '';
  return clean
    .split(/\s+/)
    .map((w) => (w.length ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

const NUMBER_WORDS: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  fifteen: '15',
  eighteen: '18',
  twenty: '20',
  twentyfive: '25',
  fifty: '50',
  hundred: '100',
};

/** Normalizes common speech-to-text phrasing ("five dollar skins", "nine holes", "six six six"). */
function normalizeSpoken(input: string): string {
  let out = input
    .replace(/\bsix\s+six\s+six\b/gi, '6-6-6')
    .replace(/\btwo\s+v\s+two\b/gi, '')
    .replace(/\btwenty[\s-]+five\b/gi, '25')
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen|twenty|fifty|hundred)\b(?=\s+(?:dollars?|bucks?|pts?|points?|drinks?|beers?|holes?|skins?|nassau|wolf|vegas|sixes|stableford|junk|match|stroke|bbb|bingo))/gi, (w) => {
      return NUMBER_WORDS[w.toLowerCase()] ?? w;
    });
  // Also handle suffix spoken numbers ("skins five dollars", "wolf two bucks")
  out = out.replace(
    /\b(skins?|nassau|wolf|vegas|sixes|stableford|junk|bbb)\s+(?:for\s+)?(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|fifty)\b/gi,
    (_m, game: string, num: string) => `${game} ${NUMBER_WORDS[num.toLowerCase()] ?? num}`
  );
  return out;
}

/**
 * Deterministic, offline-first natural-language parser for 1st-tee quick setup.
 *
 * Examples:
 * - "Me, Alex, Ben, Dan at Pebble Beach, $5 skins, $10 nassau"
 * - "Me Alex Ben and Dan at Pebble Beach five dollar skins ten dollar Nassau"
 * - "Jesse, Sam, Al, Bo — 9 holes Wolf $2 and Junk"
 * - "Alex, Ben, Chris, Dan playing Sixes and Bingo Bango Bongo for drinks"
 */
export function parseQuickSetup(input: string): ParsedRoundSetup {
  const raw = normalizeSpoken(input.trim());
  const empty: ParsedRoundSetup = { players: [], games: [], stakes: {} };
  if (!raw) return empty;

  let working = raw;
  let holeCount: 9 | 18 | undefined;
  let nine: 'front' | 'back' | undefined;
  let stakeMode: StakeMode | undefined;
  let useNet: boolean | undefined;
  let skinsCarryover: boolean | undefined;

  // 1. Detect hole count & front/back 9
  if (/\bback\s*(?:9|nine)\b/i.test(working)) {
    holeCount = 9;
    nine = 'back';
    working = working.replace(/\bback\s*(?:9|nine)\b/gi, ' , ');
  } else if (/\bfront\s*(?:9|nine)\b/i.test(working)) {
    holeCount = 9;
    nine = 'front';
    working = working.replace(/\bfront\s*(?:9|nine)\b/gi, ' , ');
  } else if (/\b9\s*holes?\b/i.test(working)) {
    holeCount = 9;
    working = working.replace(/\b9\s*holes?\b/gi, ' , ');
  } else if (/\b18\s*holes?\b/i.test(working)) {
    holeCount = 18;
    working = working.replace(/\b18\s*holes?\b/gi, ' , ');
  }

  // 2. Detect explicit net/gross & carryover flags
  if (/\b(?:with\s+carryovers?|carryovers?|carry\s+over)\b/i.test(working)) {
    skinsCarryover = true;
    working = working.replace(/\b(?:with\s+carryovers?|carryovers?|carry\s+over)\b/gi, ' , ');
  }
  if (/\bnet\b/i.test(working)) {
    useNet = true;
    working = working.replace(/\bnet\b/gi, ' , ');
  } else if (/\bgross\b/i.test(working)) {
    useNet = false;
    working = working.replace(/\bgross\b/gi, ' , ');
  }

  // 3. Detect stakeMode hints
  if (/\b(?:for\s+)?(?:drinks?|beers?)\b/i.test(working)) {
    stakeMode = 'drinks';
  } else if (/\b(?:for\s+)?(?:points?|pts?)\b/i.test(working)) {
    stakeMode = 'points';
  } else if (/\$|\b(?:dollars?|bucks?|cash)\b/i.test(working)) {
    stakeMode = 'cash';
  }

  // 4. Detect games & per-game stakes (supports "$5 skins", "skins $5", "5 dollar skins", "2 pt wolf")
  const games: GameType[] = [];
  const stakes: Partial<Record<GameType, number>> = {};

  for (const { id, re } of GAME_PATTERNS) {
    // Prefix stake: "$5 skins", "5 bucks skins", "2 pts wolf", "1 drink skins"
    const prefixRe = new RegExp(
      `(?:\\$\\s*(\\d+(?:\\.\\d+)?)|\\b(\\d+(?:\\.\\d+)?)\\s*(?:dollars?|bucks?|pts?|points?|drinks?|beers?)\\s*(?:per\\s+\\w+\\s+)?)\\s*(?:${re.source})`,
      'gi'
    );
    // Suffix stake: "skins $5", "wolf 2 pts", "nassau for $10"
    const suffixRe = new RegExp(
      `(?:${re.source})\\s*(?:for\\s+|at\\s+)?(?:\\$\\s*(\\d+(?:\\.\\d+)?)|(\\d+(?:\\.\\d+)?)\\s*(?:dollars?|bucks?|pts?|points?|drinks?|beers?)?)`,
      'gi'
    );

    let matched = false;
    working = working.replace(prefixRe, (_full, d1: string | undefined, d2: string | undefined) => {
      matched = true;
      const n = Number(d1 ?? d2);
      if (Number.isFinite(n) && n > 0) stakes[id] = n;
      return ' , ';
    });
    working = working.replace(suffixRe, (_full, d1: string | undefined, d2: string | undefined) => {
      matched = true;
      const n = Number(d1 ?? d2);
      if (Number.isFinite(n) && n > 0) stakes[id] = n;
      return ' , ';
    });

    if (re.test(working)) {
      matched = true;
      working = working.replace(re, ' , ');
    }

    if (matched && !games.includes(id)) {
      games.push(id);
    }
  }

  // Clean trailing stake-mode phrases now that games & per-game stakes are extracted
  working = working.replace(/\b(?:for\s+)?(?:cash|points?|pts?|drinks?|beers?|dollars?|bucks?)\b/gi, ' , ');

  // 5. Extract course name after "at <course>" or "@ <course>"
  let course: string | undefined;
  const courseMatch = /(?:^|[\s,])(?:at|@)\s+([^,;—–\n]+)/i.exec(working);
  if (courseMatch) {
    const candidate = courseMatch[1]
      .replace(/\b(?:playing|play|with|for)\b.*$/i, '')
      .trim();
    if (candidate.length >= 2) {
      course = titleCaseName(candidate);
      working = working.slice(0, courseMatch.index) + ' , ' + working.slice(courseMatch.index + courseMatch[0].length);
    }
  }

  // 6. Remaining tokens before games/course are player names
  // Strip lead-in phrasing like "Start a round with ..." or "Playing ..."
  const rawPlayersHadCommas = raw.includes(',');
  working = working
    .replace(/^\s*(?:start(?:\s+a)?(?:\s+new)?\s+round\s+)?(?:playing|play|with)\s+/i, '')
    .replace(/\b(?:playing|play)\b/gi, ' , ')
    .replace(/[—–;|]/g, ',')
    .replace(/\s*(?:&|\band\b)\s*/gi, ',');

  const seen = new Set<string>();
  const players: string[] = [];
  const pushName = (candidate: string) => {
    const name = titleCaseName(candidate);
    if (!name) return;
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      players.push(name);
    }
  };

  for (const part of working.split(',')) {
    const cleaned = part.replace(/\b\d+(?:\.\d+)?\b/g, '').trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (lower !== 'me' && STOP_PLAYER_WORDS.has(lower)) continue;

    const words = cleaned
      .split(/\s+/)
      .filter((w) => w && (w.toLowerCase() === 'me' || !STOP_PLAYER_WORDS.has(w.toLowerCase())));
    if (words.length === 0) continue;

    // Spoken dictation omits commas ("Me Alex Ben and Dan" -> ["Me Alex Ben", "Dan"]).
    // When the original input had no commas and a chunk has 2+ words (or starts with "Me"),
    // split each word into a player name so voice dictation works effortlessly.
    if (!rawPlayersHadCommas && (words.length >= 3 || (words.length === 2 && words[0].toLowerCase() === 'me'))) {
      for (const w of words) pushName(w);
      continue;
    }

    if (words.length > 3) continue;
    pushName(words.join(' '));
  }

  return {
    players: players.slice(0, 8),
    ...(course ? { course } : {}),
    ...(holeCount ? { holeCount } : {}),
    ...(nine ? { nine } : {}),
    games,
    stakes,
    ...(stakeMode ? { stakeMode } : {}),
    ...(useNet !== undefined ? { useNet } : {}),
    ...(skinsCarryover ? { skinsCarryover } : {}),
  };
}

/** True when the parsed prompt recognized at least one actionable setup item. */
export function hasParsedContent(p: ParsedRoundSetup): boolean {
  return (
    p.players.length > 0 ||
    Boolean(p.course) ||
    p.games.length > 0 ||
    p.holeCount !== undefined ||
    p.stakeMode !== undefined
  );
}
