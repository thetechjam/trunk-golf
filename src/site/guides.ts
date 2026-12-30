import type { GameType } from '../types';
import { formatSignedMoney } from '../games/payments';
import type { Faq } from './content';
import type { GuideId, PageGame } from './pages';

/**
 * Static format guide pages (/games/shamble/, /games/best-ball-vs-scramble/,
 * /games/stroke-play-vs-match-play/, /games/golf-games-for-3-players/,
 * /games/banker/).
 *
 * Unlike `COPY` in content.ts, these are standalone golf-format guides rather
 * than screens in the app. Every text string is plain text escaped by render.ts
 * (no raw HTML), every internal link targets a typed page id, and every claim
 * about what Trunk scores matches the real engines.
 */

export type InlineTarget =
  | { kind: 'game'; id: PageGame }
  | { kind: 'guide'; id: GuideId }
  | { kind: 'calculator' };

export type InlinePart = string | { label: string; to: InlineTarget };

export type GuideCtaGame =
  | 'matchPlay'
  | 'nassau'
  | 'scramble'
  | 'strokePlay'
  | 'nines'
  | 'wolf'
  | 'skins';

export type GuideCta =
  | { label: string; game: GuideCtaGame; style?: 'green' | 'outline' }
  | { label: string; href: '/calculator/'; style?: 'green' | 'outline' };

export interface GuideTable {
  caption: string;
  headers: string[];
  rows: { head: string; cells: string[] }[];
  kind: 'compare' | 'scores';
}

export interface GuideSection {
  id: string;
  heading: string;
  paragraphs?: InlinePart[][];
  bullets?: { lead: string; body: InlinePart[] }[];
  tables?: GuideTable[];
  note?: InlinePart[];
  afterParagraphs?: InlinePart[][];
  ctas?: GuideCta[];
}

export interface GuideCopy {
  id: GuideId;
  label: string;
  blurb: string;
  h1: string;
  title: string;
  description: string;
  lede: string;
  facts: { term: string; value: string }[];
  sections: GuideSection[];
  faq: Faq[];
  relatedGames: PageGame[];
  relatedGuides: GuideId[];
  finalCta: {
    heading: string;
    body: InlinePart[];
    ctas: GuideCta[];
  };
}

export interface ShambleExampleHole {
  hole: number;
  par: number;
  drive: string;
  scores: { al: number; bo: number; cy: number; di: number };
}

/** Three-hole shamble sample card; site.test.ts verifies the Best 1, Best 2 and Total math. */
export const SHAMBLE_EXAMPLE_HOLES: readonly ShambleExampleHole[] = [
  { hole: 1, par: 4, drive: 'Al', scores: { al: 4, bo: 3, cy: 5, di: 6 } },
  { hole: 2, par: 3, drive: 'Cy', scores: { al: 4, bo: 4, cy: 3, di: 5 } },
  { hole: 3, par: 5, drive: 'Bo', scores: { al: 5, bo: 4, cy: 5, di: 6 } },
];

function shambleExampleTable(): GuideTable {
  let parTotal = 0;
  let alTotal = 0;
  let boTotal = 0;
  let cyTotal = 0;
  let diTotal = 0;
  let best1Total = 0;
  let best2Total = 0;

  const rows = SHAMBLE_EXAMPLE_HOLES.map((h) => {
    const sorted = [h.scores.al, h.scores.bo, h.scores.cy, h.scores.di].sort((a, b) => a - b);
    const best1 = sorted[0];
    const best2 = sorted[0] + sorted[1];
    parTotal += h.par;
    alTotal += h.scores.al;
    boTotal += h.scores.bo;
    cyTotal += h.scores.cy;
    diTotal += h.scores.di;
    best1Total += best1;
    best2Total += best2;
    return {
      head: String(h.hole),
      cells: [
        String(h.par),
        h.drive,
        String(h.scores.al),
        String(h.scores.bo),
        String(h.scores.cy),
        String(h.scores.di),
        String(best1),
        String(best2),
      ],
    };
  });

  rows.push({
    head: 'Total',
    cells: [
      String(parTotal),
      '—',
      String(alTotal),
      String(boTotal),
      String(cyTotal),
      String(diTotal),
      String(best1Total),
      String(best2Total),
    ],
  });

  return {
    caption: 'Three holes of a four-player shamble: Best 1 vs Best 2 scoring',
    headers: ['Hole', 'Par', 'Drive', 'Al', 'Bo', 'Cy', 'Di', 'Best 1', 'Best 2'],
    rows,
    kind: 'scores',
  };
}

/** Trunk games recommended on the 3-player guide; site.test.ts checks registry bounds for every entry. */
export const THREE_PLAYER_RECOMMENDED_GAMES: readonly GameType[] = [
  'nines',
  'wolf',
  'skins',
  'stableford',
  'bbb',
  'quota',
];

export type BankerPlayer = 'al' | 'bo' | 'cy' | 'di';

export const BANKER_PLAYERS: readonly { id: BankerPlayer; name: string }[] = [
  { id: 'al', name: 'Al' },
  { id: 'bo', name: 'Bo' },
  { id: 'cy', name: 'Cy' },
  { id: 'di', name: 'Di' },
];

export interface BankerExampleHole {
  hole: number;
  par: number;
  banker: BankerPlayer;
  /** Individual wager in whole dollars between each non-banker and the Banker on this hole. */
  bets: Partial<Record<BankerPlayer, number>>;
  scores: Record<BankerPlayer, number>;
}

/** Four-hole Banker sample card; site.test.ts verifies every hole row and the total row sum to $0. */
export const BANKER_EXAMPLE_HOLES: readonly BankerExampleHole[] = [
  {
    hole: 1,
    par: 4,
    banker: 'al',
    bets: { bo: 2, cy: 4, di: 2 },
    scores: { al: 4, bo: 5, cy: 4, di: 3 },
  },
  {
    hole: 2,
    par: 3,
    banker: 'bo',
    bets: { al: 2, cy: 2, di: 4 },
    scores: { al: 3, bo: 3, cy: 4, di: 2 },
  },
  {
    hole: 3,
    par: 5,
    banker: 'cy',
    bets: { al: 2, bo: 4, di: 2 },
    scores: { al: 5, bo: 6, cy: 4, di: 5 },
  },
  {
    hole: 4,
    par: 4,
    banker: 'di',
    bets: { al: 4, bo: 2, cy: 2 },
    scores: { al: 4, bo: 4, cy: 5, di: 5 },
  },
];

/** Computes each player's whole-dollar net on one Banker hole (always sums to $0). */
export function bankerHoleNets(hole: BankerExampleHole): Record<BankerPlayer, number> {
  const nets: Record<BankerPlayer, number> = { al: 0, bo: 0, cy: 0, di: 0 };
  const bankerScore = hole.scores[hole.banker];
  for (const { id } of BANKER_PLAYERS) {
    if (id === hole.banker) continue;
    const bet = hole.bets[id] ?? 0;
    const score = hole.scores[id];
    if (score < bankerScore) {
      nets[id] += bet;
      nets[hole.banker] -= bet;
    } else if (score > bankerScore) {
      nets[id] -= bet;
      nets[hole.banker] += bet;
    }
  }
  return nets;
}

function bankerExampleTable(): GuideTable {
  let parTotal = 0;
  const totals: Record<BankerPlayer, number> = { al: 0, bo: 0, cy: 0, di: 0 };
  const nameOf = (id: BankerPlayer) => BANKER_PLAYERS.find((p) => p.id === id)!.name;

  const rows = BANKER_EXAMPLE_HOLES.map((h) => {
    const nets = bankerHoleNets(h);
    parTotal += h.par;
    for (const { id } of BANKER_PLAYERS) totals[id] += nets[id];
    const scoreStr = BANKER_PLAYERS.map((p) => String(h.scores[p.id])).join('-');
    return {
      head: String(h.hole),
      cells: [
        String(h.par),
        nameOf(h.banker),
        scoreStr,
        ...BANKER_PLAYERS.map((p) => formatSignedMoney(nets[p.id])),
      ],
    };
  });

  rows.push({
    head: 'Total',
    cells: [
      String(parTotal),
      '—',
      '—',
      ...BANKER_PLAYERS.map((p) => formatSignedMoney(totals[p.id])),
    ],
  });

  return {
    caption: 'Four holes of Banker: scores and net payouts per hole ($2 base, $4 when pressed)',
    headers: ['Hole', 'Par', 'Banker', 'Scores', 'Al', 'Bo', 'Cy', 'Di'],
    rows,
    kind: 'scores',
  };
}

export const GUIDES: Record<GuideId, GuideCopy> = {
  shamble: {
    id: 'shamble',
    label: 'Shamble',
    blurb: 'Scramble off the tee, then everyone plays their own ball into the hole.',
    h1: 'Shamble golf rules: how to play and score it',
    title: 'Shamble golf rules: how to play, scoring and bets — Trunk',
    description:
      'How shamble golf works: best drive off the tee, own ball to the hole, best 1 or best 2 scoring, variations, a worked example, and how to bet on it.',
    lede: 'In shamble golf, everyone tees off, the team picks the best drive, and each player plays their own ball from that spot into the hole.',
    facts: [
      { term: 'Format', value: 'Best drive off the tee, own ball to the hole' },
      { term: 'Team size', value: 'Usually 4 players (works as 2v2 pairs too)' },
      { term: 'Scoring', value: 'Best 1 ball or best 2 balls per hole, agreed first' },
    ],
    sections: [
      {
        id: 'how-it-works',
        heading: 'How a shamble works',
        paragraphs: [
          [
            'Every player on the team hits a tee shot. The group picks the best drive of the bunch, and the other players lift their balls and drop or place at that spot — usually within one club-length, no nearer the hole, keeping the ball in the same condition (rough stays in the rough, fairway stays on the fairway).',
          ],
          [
            'From the second shot on, the scramble part is over. Each player plays their own ball all the way into the cup and records their own score for the hole, with normal Rules of Golf applying to hazards, bunkers and putts.',
          ],
        ],
      },
      {
        id: 'scoring',
        heading: 'How the team score is counted',
        paragraphs: [
          [
            'Before the first tee, agree whether the team counts the best 1 ball (the single lowest score on the hole) or the best 2 balls (the sum of the two lowest individual scores). Best 1 keeps team scores low and hides blow-up holes; best 2 keeps the whole foursome in play on every green because a second par matters just as much as a birdie.',
          ],
          [
            'If you want net scores, settle the allowance on the first tee too. USGA Rules of Handicapping (Appendix C) has no dedicated shamble row, so most groups play gross or agree on a local percentage — clubs often adapt from the USGA stroke-play allowances of 75% for best 1 of 4 or 85% for best 2 of 4, or cut handicaps further because every hole starts from the best drive.',
          ],
        ],
      },
      {
        id: 'vs-scramble',
        heading: 'Shamble vs scramble',
        paragraphs: [
          [
            'In a ',
            { label: 'scramble', to: { kind: 'game', id: 'scramble' } },
            ', the team picks the best shot on every stroke — tee, approach, chip and putt — and writes down one team ball. In a shamble, the team only shares the tee shot; once you walk up to that drive, you have to hit your own iron, pitch and putt.',
          ],
          [
            'With best-1 scoring, shamble totals sit between best ball and a full scramble: nobody loses a hole to a topped tee shot, yet four-footers still count because nobody gets three practice reads. For the full side-by-side of the two formats a shamble blends, see ',
            { label: 'best ball vs scramble', to: { kind: 'guide', id: 'bestBallVsScramble' } },
            '.',
          ],
        ],
      },
      {
        id: 'variations',
        heading: 'Common variations',
        bullets: [
          {
            lead: 'Best 1 ball vs best 2 balls',
            body: [
              'Count the low ball on every hole, count the low two, or mix them by par — for example, best 1 on par 4s and par 5s and best 2 on par 3s — as long as everybody writes it down before teeing off.',
            ],
          },
          {
            lead: 'Tee-shot minimums',
            body: [
              'Require each player’s drive to be used a set number of times — commonly 2 drives per player per nine (or 3 or 4 per player over 18 holes) — so the longest hitter cannot carry every tee box while the rest of the group plays from the middle of the fairway all day.',
            ],
          },
          {
            lead: 'Own ball on par 3s',
            body: [
              'Some groups skip the best-drive pick on par 3s and play straight best ball from the tee, since a tee shot on a par 3 is already the approach shot.',
            ],
          },
          {
            lead: '2v2 shamble',
            body: [
              'Split a foursome into two pairs. Each pair picks its own better drive and then plays its own balls in for a 2v2 best-ball match against the other pair.',
            ],
          },
        ],
      },
      {
        id: 'example',
        heading: 'A worked example',
        paragraphs: [
          [
            'Al, Bo, Cy and Di play three holes of a four-player shamble (par 4, par 3, par 5). Each hole starts from the drive named in the Drive column, and all four players finish their own ball.',
          ],
        ],
        tables: [shambleExampleTable()],
        afterParagraphs: [
          [
            'The same twelve individual scores tell two different stories depending on the counting rule. Counting the best 1 ball per hole puts the team at 10 (two under par 12) because Bo’s birdies on 1 and 3 carry the card while Di’s 6s disappear.',
          ],
          [
            'Counting the best 2 balls puts the team at 23 (one under two-ball par 24): on hole 1 Bo’s 3 pairs with Al’s 4 for 7, on hole 2 Cy’s 3 pairs with a 4 for 7, and on hole 3 Bo’s 4 pairs with a 5 for 9.',
          ],
        ],
      },
      {
        id: 'betting',
        heading: 'How to bet on it',
        paragraphs: [
          [
            'Across multiple foursomes, a shamble usually runs as low team stroke play for a flat buy-in per team, with optional gross or net ',
            { label: 'skins', to: { kind: 'game', id: 'skins' } },
            ' on the side. Inside a single foursome, the cleanest money game is a 2v2 shamble — two pairs picking their own best drive and playing ',
            { label: 'match play', to: { kind: 'game', id: 'matchPlay' } },
            ' or a ',
            { label: 'Nassau', to: { kind: 'game', id: 'nassau' } },
            ' on each pair’s low ball.',
          ],
        ],
        note: [
          'Trunk does not have a dedicated shamble mode or 4-person-team best ball. If you play a 2v2 shamble (two pairs, best 1 of 2 per hole), you can keep it in Trunk as 2v2 Match Play or a 2v2 Nassau: enter each player’s gross score on every hole, even when playing net, and Trunk takes each side’s low ball. When net scoring is on, Trunk applies the handicap strokes automatically (90% four-ball allowance off the low man by default, adjustable in setup) — though it will not track whose drive was used. Playing a 4-player team shamble on paper? Use the ',
          { label: 'settle-up calculator', to: { kind: 'calculator' } },
          ' at the end for who pays whom.',
        ],
        ctas: [
          { label: 'Start a Match Play game', game: 'matchPlay', style: 'green' },
          { label: 'Start a Nassau game', game: 'nassau', style: 'outline' },
          { label: 'Open settle-up calculator', href: '/calculator/', style: 'outline' },
        ],
      },
    ],
    faq: [
      {
        q: 'What is the difference between a shamble and a scramble?',
        a: 'In a scramble, everyone hits from the best shot on every stroke and the team posts one score. In a shamble, everyone hits from the best tee shot, and after that each player plays their own ball into the hole.',
      },
      {
        q: 'Should we count the best 1 ball or best 2 balls?',
        a: 'Best 1 is faster to total and kinder to high handicappers because one bad hole never hurts the team. Best 2 is better for competitive groups because two players have to finish every hole cleanly.',
      },
      {
        q: 'How do tee-shot minimums work in a shamble?',
        a: 'Each player on the team must have their drive chosen a set number of times — commonly 2 drives per player per nine (or 3 or 4 per player over 18 holes) in a foursome. Keep a tally on the card so nobody reaches the 16th tee still owing two drives.',
      },
      {
        q: 'How do handicaps work in a shamble?',
        a: 'USGA Rules of Handicapping Appendix C has no separate shamble allowance row. Most groups either play gross or agree on a local percentage before the first tee, often adapting from 75% (best 1 of 4) or 85% (best 2 of 4) — or less if the group wants to account for the advantage of starting from the team’s best drive.',
      },
    ],
    relatedGames: ['scramble', 'matchPlay', 'nassau'],
    relatedGuides: ['bestBallVsScramble'],
    finalCta: {
      heading: 'Keeping a 2v2 shamble, or settling a four-player team round?',
      body: [
        'Run a 2v2 shamble in Trunk as 2v2 Match Play, or enter what each player won or lost on paper in the ',
        { label: 'settle-up calculator', to: { kind: 'calculator' } },
        '. Free, no account, no app store.',
      ],
      ctas: [
        { label: 'Start a Match Play game', game: 'matchPlay', style: 'green' },
        { label: 'Open settle-up calculator', href: '/calculator/', style: 'outline' },
      ],
    },
  },

  bestBallVsScramble: {
    id: 'bestBallVsScramble',
    label: 'Best ball vs scramble',
    blurb: 'Two team formats people mix up — own ball vs one shared ball, side by side.',
    h1: 'Best ball vs scramble in golf',
    title: 'Best ball vs scramble: golf rules and differences — Trunk',
    description:
      'Best ball vs scramble in golf: the short answer, side-by-side comparison table, worked examples of both, where shamble fits, and what Trunk scores.',
    lede: 'The short answer on best ball vs scramble: in best ball golf, everyone plays their own ball from tee to green and the team counts the lowest score; in a scramble, everyone hits from the best shot every time and the team posts one ball.',
    facts: [
      { term: 'Best ball', value: 'Everyone plays their own ball; lowest score counts' },
      { term: 'Scramble', value: 'Everyone hits from the best shot; one team ball' },
      { term: 'In between', value: 'Shamble — scramble off the tee, best ball from there' },
    ],
    sections: [
      {
        id: 'quick-distinction',
        heading: 'The quick distinction',
        paragraphs: [
          [
            'Both formats are team games, which is why golfers mix the names up on the first tee. The difference is what happens after the first shot: in best ball you keep playing your own ball until it is in the hole, while in a scramble the team picks one ball after every stroke and everybody hits again from there.',
          ],
          [
            'One rules note before somebody brings it up in the bar: under Rule 23.1 of the Rules of Golf, two partners each playing their own ball is officially called four-ball, while best-ball strictly means one player competing in match play against a side of two or three partners. On the course, almost every group calls any team low-ball format "best ball."',
          ],
        ],
      },
      {
        id: 'side-by-side',
        heading: 'Side by side',
        tables: [
          {
            caption: 'Best ball vs scramble at a glance',
            headers: ['Detail', 'Best ball', 'Scramble'],
            kind: 'compare',
            rows: [
              {
                head: 'Who hits from where',
                cells: [
                  'Everyone plays their own ball from where it lies.',
                  'Everyone hits every shot from the spot of the team’s best previous shot.',
                ],
              },
              {
                head: 'Balls in play',
                cells: [
                  'One per player (2 on a pair, 4 in a foursome).',
                  'One team ball after each shot is chosen.',
                ],
              },
              {
                head: 'What goes on the card',
                cells: [
                  'Individual scores, with the lowest 1 (or 2) counting for the team.',
                  'One gross team score per hole.',
                ],
              },
              {
                head: 'Pace of play',
                cells: [
                  'Slower if everyone finishes out; faster when out-of-the-hole partners pick up.',
                  'Usually quicker — bad shots are picked up right away and nobody searches for lost balls.',
                ],
              },
              {
                head: 'Who it suits',
                cells: [
                  'Regular golfers who want to play their own game and still have a partner.',
                  'Mixed-ability groups, beginners and outings where nobody wants a 9 on the card.',
                ],
              },
              {
                head: 'Typical use',
                cells: [
                  'Member-guests, buddies trips, 2v2 matches and Nassau bets.',
                  'Charity outings, corporate events and casual four-player team rounds.',
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'same-hole',
        heading: 'Same hole, both formats',
        paragraphs: [
          [
            'Take one par 4 with the same four golfers — Al, Bo, Cy and Di — and watch how the two formats produce completely different scores on the same ground.',
          ],
        ],
        tables: [
          {
            caption: 'Same par 4 played as a scramble',
            headers: ['Shot', 'What happens', 'Ball used'],
            kind: 'compare',
            rows: [
              {
                head: '1 (Tee)',
                cells: [
                  'All four tee off. Al splits the fairway; Bo, Cy and Di pick up and drop by Al’s ball.',
                  'Al’s drive',
                ],
              },
              {
                head: '2 (Approach)',
                cells: [
                  'All four hit from Al’s spot. Bo knocks it to 12 feet; the others pick up and mark there.',
                  'Bo’s approach',
                ],
              },
              {
                head: '3 (Putt)',
                cells: [
                  'All four putt from 12 feet. Cy rolls it in. Hole over — the team posts a 3.',
                  'Cy’s putt (Team 3)',
                ],
              },
            ],
          },
          {
            caption: 'Same par 4 played as best ball',
            headers: ['Hole', 'Par', 'Al', 'Bo', 'Cy', 'Di', 'Best 1', 'Best 2'],
            kind: 'scores',
            rows: [
              {
                head: '1',
                cells: ['4', '4', '5', '4', '6', '4', '8'],
              },
            ],
          },
        ],
        afterParagraphs: [
          [
            'In best ball, Al, Bo, Cy and Di play their own ball from tee to cup. On a four-player best-ball team, the side posts 4 (best 1 of 4) or 8 (best 2 of 4).',
          ],
          [
            'Split the same foursome into 2v2 best ball — Al and Di against Bo and Cy — and Al’s 4 matches Cy’s 4, so the hole is halved while Bo’s 5 and Di’s 6 stay out of the match score.',
          ],
        ],
      },
      {
        id: 'where-shamble-fits',
        heading: 'Where shamble sits between them',
        paragraphs: [
          [
            'If a scramble feels too forgiving on the greens but best ball punishes a weak driver too hard, a ',
            { label: 'shamble', to: { kind: 'guide', id: 'shamble' } },
            ' splits the difference. Everybody tees off, the team picks the best drive, and from the second shot on everyone plays their own ball into the hole like best ball.',
          ],
        ],
      },
      {
        id: 'handicaps-and-trunk',
        heading: 'Handicaps and what Trunk scores',
        paragraphs: [
          [
            'Because a scramble turns four swings into one score, its handicap allowances are much smaller than best ball’s. Under the USGA Rules of Handicapping (Appendix C), the standard allowances are:',
          ],
        ],
        bullets: [
          {
            lead: 'Four-ball (2v2 best ball)',
            body: [
              '85% in stroke play and 90% in match play (played off the low handicap in the match: under current USGA guidance, the others receive 90% of the difference from the lowest Course Handicap; Trunk cuts each Course Handicap to 90% first and then takes the difference).',
            ],
          },
          {
            lead: '4-player best ball stroke play',
            body: [
              '75% for best 1 of 4, and 85% for best 2 of 4.',
            ],
          },
          {
            lead: 'Scramble (low to high Course Handicap)',
            body: [
              '25% / 20% / 15% / 10% for 4 players, 30% / 20% / 10% for 3 players, and 35% / 15% for 2 players.',
            ],
          },
        ],
        note: [
          'Trunk scores 2v2 best ball in match play — through ',
          { label: 'Match Play', to: { kind: 'game', id: 'matchPlay' } },
          ', ',
          { label: 'Nassau', to: { kind: 'game', id: 'nassau' } },
          ' (both with 90% four-ball match handicaps by default), and rotating pairs in ',
          { label: 'Sixes', to: { kind: 'game', id: 'sixes' } },
          ' — and scores a gross ',
          { label: 'Scramble', to: { kind: 'game', id: 'scramble' } },
          ' for teams of 2 to 4 (up to 4 teams, with tee-shot minimums and shotgun starts, no team handicap calculation). Trunk does not score best-ball stroke play, 4-person-team best ball, or shamble.',
        ],
        ctas: [
          { label: 'Start a scramble', game: 'scramble', style: 'green' },
          { label: 'Start a Match Play game', game: 'matchPlay', style: 'outline' },
          { label: 'Start a Nassau game', game: 'nassau', style: 'outline' },
        ],
      },
    ],
    faq: [
      {
        q: 'Is best ball the same as four-ball?',
        a: 'In casual golf, yes. Strictly under Rule 23.1 of the Rules of Golf, two partners each playing their own ball is four-ball, while best-ball means one golfer competing in match play against a side of two or three partners. Almost every weekend group says "best ball" for both.',
      },
      {
        q: 'Which format plays faster, best ball or scramble?',
        a: 'A scramble is usually faster because out-of-position balls are picked up immediately and nobody hunts in the woods once one teammate is in the fairway. Best ball stays brisk only when players who are already out of the hole pick up.',
      },
      {
        q: 'Why are scramble scores so much lower than best ball?',
        a: 'In a scramble, one player’s good drive sets up another player’s iron, which sets up four looks at the same putt. In best ball, one player still has to string together a tee shot, approach and putt on the same hole to make birdie.',
      },
      {
        q: 'Can Trunk score both formats?',
        a: 'Yes for the common weekend versions: Trunk scores gross scrambles for teams of 2 to 4 (with tee-shot minimums and shotgun starts) and scores 2v2 best ball in Match Play, Nassau and Sixes. It does not score best-ball stroke play or 4-person-team best ball.',
      },
    ],
    relatedGames: ['scramble', 'matchPlay', 'nassau'],
    relatedGuides: ['shamble', 'strokeVsMatch'],
    finalCta: {
      heading: 'Ready to tee it up?',
      body: [
        'Keep a gross scramble or a 2v2 best-ball match on one phone and let Trunk handle the standings and the settle-up. Free, no account, no app store.',
      ],
      ctas: [
        { label: 'Start a scramble', game: 'scramble', style: 'green' },
        { label: 'Start a Match Play game', game: 'matchPlay', style: 'outline' },
      ],
    },
  },

  strokeVsMatch: {
    id: 'strokeVsMatch',
    label: 'Stroke play vs match play',
    blurb: 'Total strokes over 18 vs winning holes one at a time — rules, penalties and bets.',
    h1: 'Stroke play vs match play in golf',
    title: 'Stroke play vs match play: rules and bets — Trunk',
    description:
      'Stroke play vs match play in golf: R&A and USGA rules differences on concessions, holing out, penalties, playing out of turn, scoring and side bets.',
    lede: 'The short answer on stroke play vs match play: in stroke play you count every stroke across the entire round and the lowest total wins; in match play you compete hole by hole and the side that wins more holes takes the match.',
    facts: [
      { term: 'Stroke play', value: 'Lowest total strokes over 9 or 18 holes wins' },
      { term: 'Match play', value: 'Hole-by-hole duel; ends once the lead exceeds holes left' },
      { term: 'Biggest rules gap', value: 'Concessions allowed in match play; 2 strokes vs loss of hole' },
    ],
    sections: [
      {
        id: 'core-difference',
        heading: 'The core difference',
        paragraphs: [
          [
            'In ',
            { label: 'stroke play', to: { kind: 'game', id: 'strokePlay' } },
            ' (Rule 3.3 of the R&A and USGA Rules of Golf), every single swing counts toward one cumulative total. An 8 on the 4th hole stays on your card all afternoon, and every golfer in the field competes against every other golfer at once.',
          ],
          [
            'In ',
            { label: 'match play', to: { kind: 'game', id: 'matchPlay' } },
            ' (Rule 3.2), two sides — 1v1 or 2v2 four-ball — play each hole as its own mini-contest. Make an 8 on the 4th and you only lose one hole; step onto the 5th tee and you can win it right back. Once one side is further up than there are holes left (such as 3 up with 2 to play, written "3&2"), the match is over.',
          ],
        ],
      },
      {
        id: 'rules-comparison',
        heading: 'Rules differences side by side',
        paragraphs: [
          [
            'Because match play only affects two sides while stroke play affects the entire field, the R&A and USGA Rules of Golf treat several common situations differently.',
          ],
        ],
        tables: [
          {
            caption: 'Stroke play vs match play under the R&A and USGA Rules of Golf',
            headers: ['Rule area', 'Stroke play', 'Match play'],
            kind: 'compare',
            rows: [
              {
                head: 'How you win',
                cells: [
                  'Lowest total strokes over all stipulated holes (Rule 3.3).',
                  'Most holes won; match closes early when the lead exceeds holes remaining (Rule 3.2).',
                ],
              },
              {
                head: 'Concessions ("gimmes")',
                cells: [
                  'Not allowed. Nobody can concede a putt or a hole (Rule 3.3c).',
                  'Allowed at any time for the next stroke, the hole, or the match; once given, a concession cannot be declined or withdrawn (Rule 3.2b).',
                ],
              },
              {
                head: 'Holing out',
                cells: [
                  'Required on every hole — picking up without holing out is disqualification unless corrected before making a stroke to begin another hole, or before returning the scorecard on the final hole (Rule 3.3c).',
                  'Optional once the opponent concedes the putt or hole, or once your score can no longer win or tie the hole.',
                ],
              },
              {
                head: 'General penalty',
                cells: [
                  'Two penalty strokes (Rule 1.3c).',
                  'Loss of hole (Rule 1.3c).',
                ],
              },
              {
                head: 'Playing out of turn',
                cells: [
                  'No penalty — "ready golf" is encouraged to keep pace moving (Rule 6.4b).',
                  'No penalty, but the opponent may immediately cancel the stroke and require a replay in the right order (Rule 6.4a).',
                ],
              },
              {
                head: 'Teeing outside the teeing area',
                cells: [
                  'Two-stroke penalty and you must correct the mistake by playing from inside the teeing area before making a stroke to begin another hole (or before returning the scorecard on the final hole), or you are disqualified (Rule 6.1b).',
                  'No penalty, but the opponent may immediately cancel the stroke and require a replay from the teeing area (Rule 6.1b).',
                ],
              },
              {
                head: 'Handicap allowance (USGA)',
                cells: [
                  'USGA Appendix C recommends 95% for medium-sized individual fields (30–100 players), while smaller casual rounds often play at 100%. Trunk defaults to 100% in stroke play (adjustable per game in setup), applied hole by hole.',
                  'USGA Appendix C recommends 100% in 1v1 match play and 90% in 2v2 four-ball, played off the lowest playing handicap in the match — which Trunk applies by default (adjustable in setup).',
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'concessions-and-penalties',
        heading: 'Concessions, holing out and penalties',
        paragraphs: [
          [
            'Concessions are the rule weekend groups mix up most often. In match play (Rule 3.2b), your opponent can say "that’s good" for a putt, concede the hole from a bunker, or concede the whole match — and once spoken, the concession is final. In formal stroke play (Rule 3.3c), picking up a two-footer without holing out means you failed to complete the hole and are disqualified unless you correct the mistake before making a stroke to begin another hole (or before returning your scorecard on the final hole).',
          ],
          [
            'The general penalty (Rule 1.3c) follows the same split. Breaches such as giving advice (Rule 10.2) or improving your lie cost two penalty strokes in stroke play and loss of hole in match play. Playing a wrong ball (Rule 6.3c) likewise costs loss of hole in match play, while in stroke play it costs two penalty strokes and you must correct the mistake by continuing with your original ball as it lies or taking permitted relief under the Rules before making a stroke to begin another hole (or before returning your scorecard on the final hole), or you are disqualified. Even penalty-free rules differ: in match play you protect your turn off the tee and on the green because an opponent can recall an out-of-turn shot that ends up stiff to the pin, whereas stroke play encourages ready golf.',
          ],
        ],
      },
      {
        id: 'scoring-and-bets',
        heading: 'How the format shapes side bets',
        paragraphs: [
          [
            'Most weekend money games grow directly out of one of these two roots:',
          ],
        ],
        bullets: [
          {
            lead: 'Built on stroke play',
            body: [
              'Low-round ',
              { label: 'stroke play', to: { kind: 'game', id: 'strokePlay' } },
              ', points formats like ',
              { label: 'Stableford', to: { kind: 'game', id: 'stableford' } },
              ' and ',
              { label: 'Quota', to: { kind: 'game', id: 'quota' } },
              ', and hole-by-hole ',
              { label: 'skins', to: { kind: 'game', id: 'skins' } },
              ' across the whole group. Everyone posts a number on every hole (or picks up in Stableford once out of points).',
            ],
          },
          {
            lead: 'Built on match play',
            body: [
              '1v1 or 2v2 ',
              { label: 'match play', to: { kind: 'game', id: 'matchPlay' } },
              ', the three-bet ',
              { label: 'Nassau', to: { kind: 'game', id: 'nassau' } },
              ' (front nine, back nine, overall 18, plus presses), and rotating 2v2 pairs in ',
              { label: 'Sixes', to: { kind: 'game', id: 'sixes' } },
              '. A single disaster hole stays contained to one hole.',
            ],
          },
        ],
        note: [
          'Running a stroke-play bet or skins game alongside a Nassau or match? Remember that conceding a putt in the match leaves you with no real score for the stroke-play card. Hole everything out whenever stroke play or skins are riding on the same round.',
        ],
        ctas: [
          { label: 'Start a Match Play game', game: 'matchPlay', style: 'green' },
          { label: 'Start a Stroke Play game', game: 'strokePlay', style: 'outline' },
          { label: 'Start a Nassau game', game: 'nassau', style: 'outline' },
        ],
      },
    ],
    faq: [
      {
        q: 'Can you concede a putt in stroke play?',
        a: 'No. Under Rule 3.3c of the Rules of Golf, every player in stroke play must hole out on every hole. Picking up a "gimme" without holing out results in disqualification unless you correct the mistake before making a stroke to begin another hole — or before returning your scorecard on the final hole (and leaves a blank hole in Trunk’s stroke play bet, which cannot win the money).',
      },
      {
        q: 'What is the general penalty in match play vs stroke play?',
        a: 'Under Rule 1.3c, the general penalty is two penalty strokes in stroke play and loss of hole in match play. That applies to breaches like giving advice, grounding a club to improve the area of intended swing, or playing a wrong ball (where stroke play under Rule 6.3c also requires correcting the mistake by continuing with your original ball as it lies or taking permitted relief before starting another hole, or before returning the scorecard on the final hole, to avoid disqualification).',
      },
      {
        q: 'What happens if someone plays out of turn in match play?',
        a: 'There is no penalty, but under Rule 6.4a the opponent may immediately cancel the stroke and require the player to replay it in the proper order. In stroke play (Rule 6.4b), there is no recall and ready golf is encouraged.',
      },
      {
        q: 'Can you play stroke play and match play bets in the same round?',
        a: 'Yes — many groups run a Nassau or match alongside skins or low gross/net. Just make sure everyone holes out every putt so the stroke-play scores stay valid alongside the match.',
      },
    ],
    relatedGames: ['strokePlay', 'matchPlay', 'nassau', 'skins'],
    relatedGuides: ['bestBallVsScramble', 'threePlayers'],
    finalCta: {
      heading: 'Score both on the same card',
      body: [
        'Run Stroke Play, Match Play, Nassau and Skins together on one phone — enter each hole’s score once and Trunk settles every bet in the fewest payments. Free, no account, no app store.',
      ],
      ctas: [
        { label: 'Start a Match Play game', game: 'matchPlay', style: 'green' },
        { label: 'Start a Stroke Play game', game: 'strokePlay', style: 'outline' },
      ],
    },
  },

  threePlayers: {
    id: 'threePlayers',
    label: 'Golf games for 3 players',
    blurb: 'Six side games built for or great with a threesome, plus which four-player games to skip.',
    h1: 'Golf games for 3 players: rules and payouts',
    title: 'Golf games for 3 players: rules and payouts — Trunk',
    description:
      'Best golf games for 3 players: Nine Point (5-3-1), Wolf, skins, Stableford, Bingo Bango Bongo and Quota — rules, payouts and which games need 4.',
    lede: 'A threesome does not have to settle for plain stroke play. Nine Point (5-3-1) was built specifically for three golfers, and Wolf, skins, Stableford, Bingo Bango Bongo and Quota all run cleanly with three.',
    facts: [
      { term: 'Made for 3', value: 'Nine Point (5-3-1) — nine points split on every hole' },
      { term: 'Best strategy', value: 'Wolf — 2v1 with a partner, or 1v2 going lone or blind' },
      { term: 'Skip with 3', value: 'Vegas, Sixes, and 2v2 Nassau or Match Play (need 4)' },
    ],
    sections: [
      {
        id: 'best-threesome-games',
        heading: 'Six games that work cleanly with three players',
        paragraphs: [
          [
            'Every format below is built for three players or scales naturally to a threesome without inventing awkward ghost players — and Trunk scores all six out of the box.',
          ],
        ],
        tables: [
          {
            caption: 'Six golf side games Trunk scores for a threesome',
            headers: ['Game', 'How it scores', 'Handicaps', 'Best for'],
            kind: 'compare',
            rows: [
              {
                head: 'Nine Point (9s)',
                cells: [
                  '5 pts low, 3 second, 1 third on every hole; ties split evenly (4-4-1, 5-2-2, 3-3-3).',
                  'Gross or net',
                  'Dedicated 3-player game where every hole moves points.',
                ],
              },
              {
                head: 'Wolf',
                cells: [
                  'Rotating Wolf plays 2v1 with a partner (1 pt each) or 1v2 lone (2 pts) / blind (3 pts).',
                  'Gross or net',
                  'Strategy and tee-box banter; each player is Wolf 6 times in 18.',
                ],
              },
              {
                head: 'Skins',
                cells: [
                  'Outright low score takes the skin; ties carry over and stack the pot.',
                  'Gross or net',
                  'Simple side action that runs alongside Nine Point or Wolf.',
                ],
              },
              {
                head: 'Stableford',
                cells: [
                  'Points vs par per hole (bogey 1, par 2, birdie 3, eagle 4); highest total wins.',
                  'Gross or net',
                  'Mixed skill levels where one blow-up hole should not end the day.',
                ],
              },
              {
                head: 'Bingo Bango Bongo',
                cells: [
                  '3 pts per hole: first on green, closest once all are on, first in the cup.',
                  'No handicap needed',
                  'Big skill gaps — playing first from farther out gives shorter hitters the edge.',
                ],
              },
              {
                head: 'Quota',
                cells: [
                  'Target is 36 minus your handicap; score Stableford points gross and beat your number.',
                  'Built into target',
                  'Three different handicaps competing on level ground.',
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'nine-point-and-wolf',
        heading: 'Start with Nine Point (9s) or 3-player Wolf',
        paragraphs: [
          [
            { label: 'Nine Point', to: { kind: 'game', id: 'nines' } },
            ' (often called 9s or 5-3-1) is the gold-standard threesome game because it was designed for exactly three cards. Nine points go out on every single hole — 5 for the low score, 3 for middle, 1 for high — and ties split the tied spots cleanly (4-4-1 for two tied low, 5-2-2 for two tied high, 3-3-3 when all three match). Nobody can coast on one birdie because every hole puts nine points back on the table.',
          ],
          [
            { label: 'Wolf', to: { kind: 'game', id: 'wolf' } },
            ' is the other standout with three. The Wolf rotates 1-2-3 on every hole, so each golfer gets six holes as Wolf in an 18-hole round. Before anyone tees off, the Wolf can declare blind wolf (3 points) to play 1v2; otherwise, after watching the other two tee shots, the Wolf picks one partner for a 2v1 best-ball hole (1 point each if the pair wins) or turns both down to go lone wolf (2 points) against the other two. If the Wolf’s side loses in Trunk, each opponent takes 1 point.',
          ],
        ],
      },
      {
        id: 'more-threesome-games',
        heading: 'Four more formats that fit a threesome',
        bullets: [
          {
            lead: 'Skins',
            body: [
              'With only three balls in play, outright hole winners happen more often than in a foursome, while carry-overs still build real pots. ',
              { label: 'Skins', to: { kind: 'game', id: 'skins' } },
              ' pairs easily on top of Nine Point or Wolf.',
            ],
          },
          {
            lead: 'Stableford',
            body: [
              { label: 'Stableford', to: { kind: 'game', id: 'stableford' } },
              ' turns each hole into points against par. In standard Stableford, double bogey or worse scores 0 points — so a triple bogey stops at zero instead of wrecking your scorecard — while Trunk’s Modified Stableford option rewards birdies and eagles more heavily and subtracts points for mistakes (bogey −1, double bogey or worse −3).',
            ],
          },
          {
            lead: 'Bingo Bango Bongo',
            body: [
              { label: 'Bingo Bango Bongo', to: { kind: 'game', id: 'bbb' } },
              ' awards three points per hole regardless of score — first on the green, closest to the pin once all three balls are on, and first in the hole. Strictly honoring away-plays-first keeps every player live.',
            ],
          },
          {
            lead: 'Quota',
            body: [
              'In ',
              { label: 'Quota', to: { kind: 'game', id: 'quota' } },
              ', each golfer gets a gross Stableford target of 36 minus their handicap over 18 holes. Whoever finishes furthest ahead of their own quota collects the stake per point of margin from the other two.',
            ],
          },
        ],
      },
      {
        id: 'games-that-need-four',
        heading: 'Popular games that need four players',
        paragraphs: [
          [
            'Several weekend favorites are built around two pairs and do not work as written with three golfers: ',
            { label: 'Vegas', to: { kind: 'game', id: 'vegas' } },
            ' needs two 2-player teams to form two-digit team scores, ',
            { label: 'Sixes (6-6-6)', to: { kind: 'game', id: 'sixes' } },
            ' needs four players so everyone can partner everyone once across three six-hole segments, and 2v2 ',
            { label: 'Match Play', to: { kind: 'game', id: 'matchPlay' } },
            ' or 2v2 ',
            { label: 'Nassau', to: { kind: 'game', id: 'nassau' } },
            ' require two balanced pairs.',
          ],
        ],
        note: [
          'Trunk’s Nassau and Match Play are two-side formats (1v1 or 2v2), not 3-way round-robin matches. If your threesome wants three separate 1v1 Nassau bets running on paper at the same time, tally each player’s up/down total at the end and drop the figures into the ',
          { label: 'settle-up calculator', to: { kind: 'calculator' } },
          ' for who pays whom.',
        ],
      },
      {
        id: 'threesome-payouts',
        heading: 'How payouts work in a threesome',
        paragraphs: [
          [
            'In Nine Point, Wolf, Skins, Stableford, Bingo Bango Bongo and Quota, every point or skin you finish ahead of another player collects the stake from that player. With three golfers, each point you gain over the rest of the group shifts the stake from two rivals instead of three — so stakes stay easy to size ($1 per point in Nine Point or Wolf, $2 to $5 per skin).',
          ],
          [
            'In Nine Point specifically, because 9 points are handed out on every hole (162 over 18), 54 points is dead even. Finish at 60 while the other two finish at 54 and 48 at $1 a point, and you collect $6 from the middle player and $12 from third place (+$18 total).',
          ],
        ],
        ctas: [
          { label: 'Start a Nine Point game', game: 'nines', style: 'green' },
          { label: 'Start a Wolf game', game: 'wolf', style: 'outline' },
          { label: 'Start a Skins game', game: 'skins', style: 'outline' },
        ],
      },
    ],
    faq: [
      {
        q: 'What is the best golf game made just for 3 players?',
        a: 'Nine Point (5-3-1). Nine points are split on every hole — 5 for low score, 3 for second, 1 for third — with clean tie splits (4-4-1, 5-2-2, 3-3-3) so every hole matters for all three golfers.',
      },
      {
        q: 'How does Wolf work with 3 players instead of 4?',
        a: 'The Wolf rotates 1-2-3 each hole (six times per player over 18). Before anyone tees off, the Wolf can declare blind wolf (3 points) to play 1v2; otherwise, after watching the tee shots, the Wolf picks one partner for a 2v1 best-ball hole (1 point each) or goes lone wolf (2 points) against the other two.',
      },
      {
        q: 'Can you play Nassau or Match Play with 3 players in Trunk?',
        a: 'Not as a 3-way round-robin. Trunk scores Nassau and Match Play between two sides (1v1 or 2v2). For a threesome in Trunk, pick Nine Point, Wolf, Skins, Stableford, Bingo Bango Bongo or Quota — or settle a paper round-robin with the settle-up calculator.',
      },
      {
        q: 'What stake works well for Nine Point (5-3-1)?',
        a: 'Most threesomes start at $0.50 or $1 per point. Because 162 points go out over 18 holes and each point moves between two other players, a rough 15-point gap at $1 a point is already a $30 to $45 swing.',
      },
    ],
    relatedGames: ['nines', 'wolf', 'skins', 'stableford', 'bbb', 'quota'],
    relatedGuides: ['strokeVsMatch', 'banker'],
    finalCta: {
      heading: 'Teeing off as a threesome?',
      body: [
        'Start Nine Point, 3-player Wolf, or stack Skins and Stableford on the same card. One phone, live money totals, fewest payments at the trunk.',
      ],
      ctas: [
        { label: 'Start a Nine Point game', game: 'nines', style: 'green' },
        { label: 'Start a Wolf game', game: 'wolf', style: 'outline' },
      ],
    },
  },

  banker: {
    id: 'banker',
    label: 'Banker',
    blurb: 'One player banks each hole and takes separate bets from the rest of the group.',
    h1: 'Banker golf game: rules, bets and payouts',
    title: 'Banker golf game: rules, bets and payouts — Trunk',
    description:
      'How to play the Banker golf game: rotating the Banker, setting bets, pressing on the tee or green, house rules to agree first, and a worked example.',
    lede: 'In the Banker golf game, one golfer is the Banker on each hole, sets the maximum wager, and takes an individual head-to-head bet from every other player in the group.',
    facts: [
      { term: 'Players', value: 'Usually 4 (works with 3 or 5 too)' },
      { term: 'How it settles', value: 'Each player settles 1v1 against the Banker’s score' },
      { term: 'In Trunk', value: 'Not scored directly — settle paper totals in the calculator' },
    ],
    sections: [
      {
        id: 'how-banker-works',
        heading: 'How the Banker golf game works',
        paragraphs: [
          [
            'Banker (also played in Hammer/Banker and quota-free high-action variants) puts one golfer in the house seat on every hole. Before play starts on the hole, the Banker announces the maximum bet allowed — say $2, $5, or $10 — and every other player in the group chooses their own wager against the Banker up to that cap.',
          ],
          [
            'Each non-banker plays only against the Banker, not against the rest of the group. Beat the Banker’s score on the hole and the Banker pays you your bet; lose to the Banker and you pay them; tie the Banker and that individual bet pushes. In a foursome, the Banker has three separate bets riding at once — so they can sweep all three, split two-and-one, or pay all three on the same green.',
          ],
          [
            'Many groups add pressing (doubling) mid-hole. Depending on house rules, a player who stripes a drive can press their bet in the air or off the tee, and the Banker can press back — or either side can drop a Hammer-style press on the green before putts are struck.',
          ],
        ],
      },
      {
        id: 'agree-before-first-tee',
        heading: 'House rules to agree before the first tee',
        paragraphs: [
          [
            'Banker has no single rulebook, and almost every argument on the back nine comes from assuming a different local rule. Agree before the first tee on these four details:',
          ],
        ],
        bullets: [
          {
            lead: 'How the Banker rotates (agree before the first tee)',
            body: [
              'Common rules are a fixed 1-2-3-4 rotation (each player banks every fourth hole), low score on the previous hole taking the bank (ties stay with the current Banker), or giving the trailing player the bank on hole 18 so they can chase back into the match.',
            ],
          },
          {
            lead: 'Tee order (agree before the first tee)',
            body: [
              'In the most common version, the Banker tees off last — just like the Wolf — so they see everyone’s drive before deciding whether to accept or fire back a press. Other groups keep normal honors off the tee.',
            ],
          },
          {
            lead: 'When presses are allowed (agree before the first tee)',
            body: [
              'Settle when a press is legal: before teeing off, after tee shots, or on the green (Hammer-style). Decide whether a pressed bet can be pressed again and put a hard dollar cap per hole so one wild par 5 does not ruin the day.',
            ],
          },
          {
            lead: 'Birdie doubles and handicaps (agree before the first tee)',
            body: [
              'Some groups automatically double any bet won with a birdie (and triple an eagle). Also confirm whether the round is gross or net off the low handicap so strokes are settled before any money is called on hole 1.',
            ],
          },
        ],
      },
      {
        id: 'example',
        heading: 'A worked example',
        paragraphs: [
          [
            'Al, Bo, Cy and Di play four holes of Banker on a fixed rotation with a $2 base bet and $4 when a player presses. On hole 1 (Banker Al), Cy presses to $4 and ties Al (push), Bo loses $2 to Al, and Di’s birdie wins $2 from Al. On hole 2 (Banker Bo), Di presses to $4 and makes birdie to win $4 while Bo collects $2 from Cy and ties Al. On hole 3 (Banker Cy), Bo presses to $4 and Cy’s birdie sweeps all three (+$8). On hole 4 (Banker Di), Al presses to $4 and beats Di alongside Bo’s $2 win while Cy ties.',
          ],
        ],
        tables: [bankerExampleTable()],
        afterParagraphs: [
          [
            'Every hole balances to $0 because every dollar the Banker collects comes straight from a player who lost to them, and every dollar they pay goes to a player who beat them. Over the four holes, Cy finishes +$6, Al +$2, Di −$2 and Bo −$6 — which settles in two payments: Bo pays Cy $6, and Di pays Al $2.',
          ],
        ],
      },
      {
        id: 'trunk-and-alternatives',
        heading: 'Settling Banker and games Trunk scores',
        note: [
          'Trunk does not score Banker directly, because every golfer’s individual wager and mid-hole press changes on the fly. Keep your running Banker tally on the paper card, then type each player’s final up-or-down total into the ',
          { label: 'settle-up calculator', to: { kind: 'calculator' } },
          ' at the end for the fewest payments. If your group wants a rotating-captain or high-action bet that Trunk scores live on one phone, try ',
          { label: 'Wolf', to: { kind: 'game', id: 'wolf' } },
          ', ',
          { label: 'Skins', to: { kind: 'game', id: 'skins' } },
          ' or ',
          { label: 'Nassau', to: { kind: 'game', id: 'nassau' } },
          '.',
        ],
        ctas: [
          { label: 'Open settle-up calculator', href: '/calculator/', style: 'green' },
          { label: 'Start a Wolf game', game: 'wolf', style: 'outline' },
          { label: 'Start a Skins game', game: 'skins', style: 'outline' },
        ],
      },
    ],
    faq: [
      {
        q: 'How many players do you need for the Banker golf game?',
        a: 'Four players is the classic setup (three separate bets against the Banker on every hole), though Banker also works with three or five golfers.',
      },
      {
        q: 'Does the Banker play against each golfer separately?',
        a: 'Yes. Each non-banker settles head-to-head against the Banker’s score only. Players who are not the Banker never pay each other on that hole.',
      },
      {
        q: 'How does pressing work in Banker?',
        a: 'A press doubles the wager between one player and the Banker on that hole. Because groups disagree on whether presses happen off the tee, after drives, or on the green, agree before the first tee on timing and any per-hole cap.',
      },
      {
        q: 'Can Trunk score a Banker round?',
        a: 'No — Trunk does not score Banker directly. Track your running Banker balance on paper and enter each golfer’s final net in Trunk’s settle-up calculator for the fewest payments, or play Wolf, Skins or Nassau directly in Trunk.',
      },
    ],
    relatedGames: ['wolf', 'skins', 'nassau'],
    relatedGuides: ['threePlayers', 'strokeVsMatch'],
    finalCta: {
      heading: 'Finished a Banker round on paper?',
      body: [
        'Drop each player’s up-or-down total into the ',
        { label: 'settle-up calculator', to: { kind: 'calculator' } },
        ' for the fewest payments, or run Wolf, Skins or Nassau on one phone next round.',
      ],
      ctas: [
        { label: 'Open settle-up calculator', href: '/calculator/', style: 'green' },
        { label: 'Start a Wolf game', game: 'wolf', style: 'outline' },
      ],
    },
  },
};
