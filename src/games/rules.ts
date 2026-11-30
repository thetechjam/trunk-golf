import type { GameType } from '../types';

/** Fuller rules text per game, keyed by id — expands on GameMeta.blurb. */
export const GAME_RULES: Record<GameType, string> = {
  strokePlay: 'Total up every stroke on every hole. Lowest total wins. Turn on net scoring and each player\'s handicap strokes come off their total automatically.',
  matchPlay: 'Head-to-head (or 2v2 best-ball) by hole, not total strokes. Win a hole outright to go "1 up." A match closes early once the trailing side can\'t catch up — e.g. "3&2" means 3 up with 2 to play.',
  skins: 'Each hole is worth a skin. Lowest score on a hole wins it outright — a tie means no one wins, and the skin carries over to the next hole, stacking the pot.',
  // The scale is the one stableford.ts scores. The text once said par 1 and
  // bogey 0, a point a hole short of what the board then showed, and a
  // player checking the board against the rules would think it was wrong.
  stableford: 'Points per hole based on your score relative to par: double bogey or worse 0, bogey 1, par 2, birdie 3, eagle 4, and one more for each stroke better. Highest total points wins — a blow-up hole only costs you that hole\'s points, not the whole round. Modified Stableford, a setup option, rewards going for it: albatross 8, eagle 5, birdie 2, par 0, bogey −1, double bogey or worse −3.',
  // Blind wolf and the losing side's point were missing: the text stopped at
  // the lone wolf, and the engine (wolf.ts) pays a losing wolf's opponents one
  // point each whatever the wolf called — not the multiplier, which some
  // groups expect. The defaults named here are DEFAULT_OPTIONS'; site.test.ts
  // checks the two agree.
  wolf: 'The "wolf" rotates every hole in tee order. After watching tee shots, the wolf picks a partner for that hole, and the side with the best ball takes a point each. Or the wolf goes it alone: a "lone wolf" wins 2 points, and a "blind wolf", called before anyone tees off, wins 3 (both can be changed in setup). If the wolf\'s side loses, each player on the other side takes 1 point. A tied hole scores nothing.',
  vegas: 'Two teams of two. Each side\'s two scores are written side by side as one number, lowest first — a 4 and a 5 is 45, not 9. The lower number wins the hole and the gap between them is the points swing, so one blow-up hole costs a hundred rather than one. If the flip is on, a birdie turns the other side\'s number around: 45 becomes 54.',
  quota: 'Everyone gets a target: 2 points a hole, less their handicap — 36 minus your handicap over 18. Then play for points on the Stableford scale (bogey 1, par 2, birdie 3, eagle 4). Beat your number and you are plus; miss it and you are minus, and the best figure wins. Scores are gross here — your handicap is already spent on the target.',
  junk: 'Side bets for the shots a scorecard cannot see \u2014 a par is just a 4 on the card whether it came off the tee or out of a bunker. Six of them: a greenie (closest on a par 3, par or better), a sandie (par out of sand), a barkie (par after hitting a tree), an arnie (par without ever being on the fairway), a chip-in (holed from off the green) and a polie (a putt longer than the flagstick). Nobody can work these out from the numbers, so you tap them on the hole as they happen, and more than one can land on the same hole \u2014 a tree, then up and down from sand, is a barkie and a sandie. Each one is worth the stake from every other player.',
  nassau: 'Three separate bets in one: front 9, back 9, and the full 18. Going down mid-nine? Call a "press" to start a fresh side bet from that hole to the end of the nine. Turn on auto-press and that happens by itself the moment a side goes 2 down — and a press that goes 2 down presses again, which is how a quiet round turns into several bets at once.',
  nines: 'A 3-player game where 9 points are split on every hole: 5 for low score, 3 for second, 1 for third. Ties split the tied spots evenly — two tied for low take 4 each (4-4-1), two tied for second take 2 each (5-2-2), and a three-way tie is 3-3-3.',
  sixes: 'A 4-player round robin split into three 6-hole best-ball matches (or three 3-hole matches on a 9-hole round). Partners rotate after every segment so everyone plays alongside each other player once. Each segment is its own match worth the stake per player.',
  bbb: 'Three points are up for grabs on every hole, regardless of handicap: Bingo for the first ball on the green, Bango for closest to the pin once every ball is on the green, and Bongo for the first ball in the hole. Tap who won each point on the hole. Each point is worth the stake from every other player.',
};

/**
 * The scramble's rules, for the Help sheet and the rules page at
 * /games/scramble/. Not in GAME_RULES because a scramble is not a registry
 * game — it is stroke play between teams, set up on its own screen.
 */
export const SCRAMBLE_RULES =
  'Teams of two to four, each playing one ball and posting one score. Every player hits, the team picks the best shot, and everyone plays from there. Trunk keeps each team\'s score as stroke play — low team wins, and with a stake it takes that much from each of the others.';
