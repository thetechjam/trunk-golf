import type { Faq } from './content';
import type { GuideId, PageGame } from './pages';

/**
 * Static format guide pages (/games/shamble/, /games/best-ball-vs-scramble/).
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

export type GuideCtaGame = 'matchPlay' | 'nassau' | 'scramble';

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
    relatedGuides: ['shamble'],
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
};
