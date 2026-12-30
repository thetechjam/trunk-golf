import type { GuideId, PageGame } from './pages';

/**
 * The words on each rules page that are not the app's own.
 *
 * The rules themselves are `GAME_RULES` (games/rules.ts), the label, blurb and
 * player count are the registry's, and the worked example is the engine's —
 * see render.ts. What is here is the part a page needs and the app does not:
 * a title and description for search results, how the money works in a
 * paragraph or two, and the questions people actually ask about the game.
 *
 * Every claim here was checked against the engine that scores the game, not
 * against how the game is "usually" played, because the page's job is to say
 * what the app will do with your round. Where the two differ it says so —
 * the Wolf answer about a losing wolf is the clearest case. If an engine
 * changes one of these behaviours, the answer here has to change with it.
 */

export interface Faq {
  q: string;
  a: string;
}

export interface PageVideo {
  /** The YouTube id, as in youtu.be/<id>. */
  id: string;
  /** The video's name, for the frame's title and the play link's label. */
  title: string;
  /** One sentence under the video: what it covers. */
  caption: string;
  /** The picture shown until play is tapped: a file under public/, at its pixel size. */
  poster: { src: string; width: number; height: number };
}

export interface PageCopy {
  /** As it reads in "How to play ___ in golf". */
  name: string;
  /** The h1, when the pattern does not read well ("a scramble"). */
  h1?: string;
  title: string;
  description: string;
  /** Page-only intro paragraph under the h1; falls back to the registry blurb. */
  lede?: string;
  /** Beside the player count: "1v1 or two teams of two". */
  playersNote?: string;
  /** How the money works, after "One $5 stake buys one ___". */
  money: string[];
  faq: Faq[];
  related: PageGame[];
  relatedGuides?: GuideId[];
  /**
   * An explainer from Trunk's YouTube channel, under the rules. Shown as a
   * picture from this site until it is tapped (videoFigure in render.ts).
   */
  video?: PageVideo;
}

export const COPY: Record<PageGame, PageCopy> = {
  strokePlay: {
    name: 'stroke play',
    title: 'Stroke play golf bet: gross, net and payouts — Trunk',
    description:
      'How a stroke play bet works in golf: lowest total wins, gross or net, what a tie pays, and a worked nine-hole example with the payments.',
    money: [
      'The lowest total takes the stake from every other player who posted a card. Two tied for low split what the others pay between them.',
      'On a finished round, a card with a hole left blank cannot win the money. It still pays like any other losing card — skipping a hole is not a way out of the bet.',
    ],
    faq: [
      {
        q: 'Gross or net?',
        a: 'Either. Net takes each player’s handicap strokes off their total. Trunk hands the strokes out hole by hole down the stroke index, so a total halfway through the round only counts the strokes from holes already played — an 18-handicap through nine is not shown nine shots better than everyone level with them.',
      },
      {
        q: 'What if two players tie for the low round?',
        a: 'They share it. Everyone else pays the full stake, and the tied players split that between them.',
      },
      {
        q: 'Do I need a handicap to play?',
        a: 'No. With no handicaps entered the round is scored gross, which is how most groups play stroke play for money anyway.',
      },
    ],
    related: ['stableford', 'quota', 'scramble'],
    relatedGuides: ['strokeVsMatch'],
  },

  matchPlay: {
    name: 'match play',
    title: 'Match play golf rules: 3&2, best ball and payouts — Trunk',
    description:
      'How match play works: win holes, not strokes, what "3&2" means, 2v2 best ball, handicap strokes off the low man, and a worked example.',
    playersNote: 'one against one, or two teams of two playing best ball',
    money: [
      'The side that wins the match collects the stake from the side that loses. In a 2v2 match each player on the winning side collects it and each player on the losing side pays it.',
      'A halved match moves nothing.',
    ],
    faq: [
      {
        q: 'What does "3&2" mean?',
        a: 'Three holes up with two to play. The other side can win at most two more holes, so the match is over: it closed out on the 16th of eighteen. A match that goes the distance is won "1 up" or "2 up".',
      },
      {
        q: 'How do handicaps work in match play?',
        a: 'As the Rules of Handicapping lay it out: the lowest handicap in the match plays off scratch and everyone else gets the difference, on the holes with the lowest stroke indexes. In a 2v2 four-ball each handicap is cut to 90% first.',
      },
      {
        q: 'What if we run out of holes level?',
        a: 'The match is halved and nobody pays. Finish a round with holes left blank and Trunk asks how to settle an unfinished match: count the blank holes as halved, or call the match off.',
      },
    ],
    related: ['nassau', 'sixes', 'vegas'],
    relatedGuides: ['strokeVsMatch', 'bestBallVsScramble', 'shamble'],
  },

  skins: {
    name: 'skins',
    title: 'Skins golf game: rules, carry-overs and payouts — Trunk',
    description:
      'How skins works in golf: win a hole outright to take the skin, ties carry over, what happens to a tie on the last hole, and a worked example.',
    money: [
      'Every skin you win collects the stake from each of the other players, and every skin somebody else wins costs you the stake. With four players at $2 a skin, a skin is worth $6 to whoever wins it.',
      'What is left after all of that is what each player settles.',
    ],
    faq: [
      {
        q: 'What happens to a tie on the last hole?',
        a: 'The skins carried onto it have nowhere left to go, so they die: nobody wins them and nobody pays for them. Trunk says how many died, and on which hole, under the result — the example below ends that way. Groups that want them settled play a playoff hole and enter it as one more hole.',
      },
      {
        q: 'Can a bogey win a skin?',
        a: 'By default, yes, if nobody beat it. Turn on validation in setup and a skin has to be won with par or better; a lone bogey carries the skin on instead.',
      },
      {
        q: 'Do ties have to carry over?',
        a: 'No. Carry-overs are on by default and can be turned off, in which case a tied hole’s skin goes to nobody and the next hole is worth one skin again.',
      },
      {
        q: 'Gross or net skins?',
        a: 'Either. Net skins take each player’s handicap strokes on the holes they fall on, by stroke index, before the low score is found.',
      },
    ],
    related: ['nassau', 'junk', 'bbb'],
    relatedGuides: ['threePlayers', 'banker'],
  },

  stableford: {
    name: 'Stableford',
    title: 'Stableford scoring: points table and payouts — Trunk',
    description:
      'How Stableford scoring works: points for each hole against par, the modified scale, net Stableford, and a worked example with who pays whom.',
    lede: 'Stableford (often misspelled Stapleford) is a golf scoring format where you earn points on each hole based on your score against par, and the player with the most points wins.',
    money: [
      'Between any two players, the one with more points collects the stake for every point between them. Add that up across the group and it is what each player settles.',
      'Only players who posted a score settle. Somebody who never teed off is not counted as scoring zero.',
    ],
    faq: [
      {
        q: 'Why play Stableford instead of stroke play?',
        a: 'A blow-up hole only costs that hole’s points. Once you cannot score on a hole you can pick up, and the round is still alive on the next tee.',
      },
      {
        q: 'What is modified Stableford?',
        a: 'A setup option with a steeper scale that rewards going for it: albatross 8, eagle 5, birdie 2, par 0, bogey −1, double bogey or worse −3. Scores can go negative.',
      },
      {
        q: 'How does net Stableford work?',
        a: 'Each player’s handicap strokes come off their score on the holes they fall on, by stroke index, and the points are worked out from the net score. A shot on a par 4 makes a gross 5 a net par: 2 points.',
      },
    ],
    related: ['quota', 'strokePlay', 'skins'],
    relatedGuides: ['threePlayers'],
  },

  wolf: {
    name: 'Wolf',
    title: 'Wolf golf game: rules, lone wolf and blind wolf — Trunk',
    description:
      'How to play Wolf in golf: the rotation, picking a partner, lone wolf and blind wolf multipliers, what a losing wolf costs, and a worked example.',
    money: [
      'Every point you win collects the stake from each of the other players, and every point somebody else wins costs you the stake. Net out the points and that is what each player settles.',
    ],
    faq: [
      {
        q: 'What is the difference between a lone wolf and a blind wolf?',
        a: 'A lone wolf watches the tee shots, turns down every partner and plays the hole alone. A blind wolf says so before anybody tees off. Both play for more: by default a lone wolf wins 2 points and a blind wolf 3, and both multipliers can be set in setup.',
      },
      {
        q: 'What happens when the wolf loses?',
        a: 'In Trunk each player on the other side takes one point, whether the wolf had a partner, went lone or went blind. The multiplier only rides on the wolf winning. Some groups play that a losing lone wolf pays the multiplier to everybody; Trunk does not, so agree it before the first tee.',
      },
      {
        q: 'Who is the wolf on each hole?',
        a: 'It rotates in tee order: the first player on the 1st, the second on the 2nd, and round again. With four players that is each player once every four holes.',
      },
      {
        q: 'What about a tied hole?',
        a: 'If the wolf’s side and the other side tie on their best ball, the hole is a push and nobody scores.',
      },
    ],
    related: ['sixes', 'nines', 'skins'],
    relatedGuides: ['threePlayers', 'banker'],
    video: {
      id: 'EJcmDmJy7HI',
      title: 'How to Play Wolf in Golf',
      caption: 'The rotation, picking a partner, and going lone or blind, in a minute and a half.',
      poster: { src: '/games/wolf-video.webp', width: 960, height: 540 },
    },
  },

  vegas: {
    name: 'Vegas',
    title: 'Vegas golf game: rules, the flip and payouts — Trunk',
    description:
      'How to play Vegas in golf: two teams of two, scores written side by side, the birdie flip, why the stake stays small, and a worked example.',
    playersNote: 'two teams of two',
    money: [
      'Points are a team figure. Each player on the side that is up collects the stake for every point of the margin, and each player on the other side pays it: 20 points up at 25¢ a point is $5 a man.',
      'One blow-up hole can swing dozens of points, which is why Vegas is played for cents a point rather than dollars.',
    ],
    faq: [
      {
        q: 'What is the flip?',
        a: 'When one side makes a birdie, the other side’s number is written high score first: a 4 and a 5 becomes 54 instead of 45. It is on by default and can be turned off in setup.',
      },
      {
        q: 'What if somebody makes a 10?',
        a: 'The digits are still written side by side: a 5 and a 10 is 510, the number a group would write on the card. Net scores below 1 count as 1, since nobody writes a 0 on a card.',
      },
      {
        q: 'Can Vegas be played net?',
        a: 'Yes. Each player’s handicap strokes come off their scores before the two numbers are made.',
      },
    ],
    related: ['sixes', 'matchPlay', 'wolf'],
  },

  quota: {
    name: 'Quota',
    title: 'Quota golf game: rules and how to set your quota — Trunk',
    description:
      'How the Quota golf game works: a points target set by your handicap, Stableford-style points, why it is scored gross, and a worked example.',
    money: [
      'Each player’s figure is their points over or under their quota. Between any two players, the one further ahead of their quota collects the stake for every point between them.',
      'Only players who posted a score settle.',
    ],
    faq: [
      {
        q: 'How is my quota worked out?',
        a: 'Two points a hole, less the handicap strokes you get on those holes: 36 minus your handicap over eighteen. A 12-handicap needs 24 points to break even.',
      },
      {
        q: 'Why are the scores gross?',
        a: 'Your handicap has already been spent setting your target. Taking strokes off the card as well would hand every stroke out twice.',
      },
      {
        q: 'How does it look halfway through?',
        a: 'Measured against a full-round target, everyone would be deep in the red after six holes. Trunk compares your points with your quota for the holes you have played, so the board shows who is on pace, and it lands on the full quota once the last hole is in.',
      },
    ],
    related: ['stableford', 'strokePlay', 'skins'],
    relatedGuides: ['threePlayers'],
  },

  junk: {
    name: 'junk',
    title: 'Golf junk bets: greenies, sandies, barkies and more — Trunk',
    description:
      'The golf side bets a scorecard cannot see: greenies, sandies, barkies, arnies, chip-ins and polies. What each one takes and how the money works.',
    money: [
      'Each junk is worth the stake from every other player. Every one you hold collects it from each of them, and every one they hold costs you the stake.',
    ],
    faq: [
      {
        q: 'Can I win more than one on the same hole?',
        a: 'Yes. Hit a tree, then get up and down from a bunker for par, and that is a barkie and a sandie. The greenie is the exception: only one ball is closest, so claiming it for one player takes it off anyone else on that hole.',
      },
      {
        q: 'Why do you tap them in?',
        a: 'Because the card cannot tell. A par is a 4 whether it came off the fairway or out of the sand, so nobody — and no app — can work junk out from the scores. Somebody who saw it taps it on the hole.',
      },
      {
        q: 'Does handicap matter for junk?',
        a: 'No. Junk is counted, not scored, and every one is worth the same to everybody.',
      },
    ],
    related: ['skins', 'bbb', 'nassau'],
  },

  nassau: {
    name: 'Nassau',
    title: 'Nassau golf bet: rules, presses and payouts — Trunk',
    description:
      'How the Nassau golf bet works: front nine, back nine and total, what a press is and when it ends, auto-press at two down, and a worked example.',
    lede: 'A Nassau bet in golf splits an 18-hole round into three separate match-play bets for the same stake: the front nine, the back nine, and the overall 18.',
    playersNote: 'one against one, or two teams of two playing best ball',
    money: [
      'Each bet — the front, the back, the total and every press — is worth the stake, and each is played as its own match. The winner of a bet collects the stake from the loser; in 2v2, each player on the winning side collects it from one on the losing side.',
      'A halved bet pays nothing. A $5 Nassau with no presses can win or lose at most $15; every press adds another $5 to what can move.',
    ],
    faq: [
      {
        q: 'What is a press, and when does it end?',
        a: 'A new bet, for the same stake, that starts on a given hole and runs to the end of that nine. A press started on the 13th covers 13 to 18; one on the 4th covers 4 to 9. The original bets carry on beside it.',
      },
      {
        q: 'How does auto-press work?',
        a: 'With auto-press on, a side that goes two down in any bet gets a press starting on the next hole. A press that itself goes two down presses again — that is how a quiet round turns into several bets at once. Each bet presses once; the next press comes from the press.',
      },
      {
        q: 'How do handicaps work in a Nassau?',
        a: 'Like match play: the lowest handicap plays off scratch and the rest get the difference, cut to 90% in a 2v2 four-ball. Every bet, presses included, is played off the same strokes.',
      },
      {
        q: 'What about a nine-hole Nassau?',
        a: 'Nine holes is one nine, so it is one bet, plus any presses — not a front, a back and a total over the same holes.',
      },
    ],
    related: ['matchPlay', 'skins', 'sixes'],
    relatedGuides: ['strokeVsMatch', 'banker'],
  },

  nines: {
    name: 'Nine Point',
    title: 'Nine Point golf game (5-3-1): rules and payouts — Trunk',
    description:
      'How Nine Point (5-3-1) works for a threesome: nine points split on every hole, how ties split, and a worked example with who pays whom.',
    money: [
      'Every point you score collects the stake from each of the other two players, and every point they score costs you the stake. Since nine points go out on every hole, an even round settles to nothing.',
    ],
    faq: [
      {
        q: 'How do ties split?',
        a: 'Evenly over the places they tie for, so it always adds up to nine: two tied for low take 4 each (4-4-1), two tied for second take 2 each (5-2-2), and all three tied is 3-3-3.',
      },
      {
        q: 'Can it be played with four?',
        a: 'Not as Nine Point: the 5-3-1 split only works for three. A foursome wants Wolf, Sixes or skins.',
      },
      {
        q: 'Net or gross?',
        a: 'Either. Net takes each player’s handicap strokes on the holes they fall on before the scores are ranked.',
      },
    ],
    related: ['wolf', 'skins', 'stableford'],
    relatedGuides: ['threePlayers'],
  },

  sixes: {
    name: 'Sixes',
    title: 'Sixes golf game (6-6-6): rotating partners and payouts — Trunk',
    description:
      'How Sixes (6-6-6) works for a foursome: three six-hole best-ball matches, partners rotating so everyone plays with everyone, and a worked example.',
    playersNote: 'a foursome, in rotating pairs',
    money: [
      'Each segment is its own match. The pair that wins it collect the stake each, from the pair that loses; a halved segment pays nothing.',
      'Because everyone partners everyone once, one strong player cannot carry the same partner all day.',
    ],
    faq: [
      {
        q: 'Who partners whom?',
        a: 'In the order the players were entered: first and second against third and fourth for holes 1–6, first and third against second and fourth for 7–12, and first and fourth against second and third for 13–18.',
      },
      {
        q: 'What about nine holes?',
        a: 'The segments shrink to three holes each, 3-3-3, with the same rotation.',
      },
      {
        q: 'How do handicaps work?',
        a: 'As a four-ball match: each handicap is cut to 90%, the lowest plays off scratch, and the others get the difference.',
      },
    ],
    related: ['vegas', 'matchPlay', 'wolf'],
  },

  bbb: {
    name: 'Bingo Bango Bongo',
    title: 'Bingo Bango Bongo golf game: rules and payouts — Trunk',
    description:
      'How Bingo Bango Bongo works: three points a hole for first on the green, closest to the pin and first in the hole. Why it suits mixed groups.',
    money: [
      'Each point is worth the stake from every other player. Every point you win collects it from each of them, and every point they win costs you the stake.',
    ],
    faq: [
      {
        q: 'Why is it good for mixed-ability groups?',
        a: 'Order of play does the handicapping. The player farthest from the hole plays first, so the shorter hitter often has the first chance at the green — and the score on the card does not matter at all.',
      },
      {
        q: 'Does handicap matter?',
        a: 'No. The three points are about who did what first or closest, not the number of strokes, so there are no handicap strokes to give.',
      },
      {
        q: 'Can one player win all three?',
        a: 'Yes — first on the green, closest once everyone is on, and first in the hole is three points. Each point has one winner on each hole.',
      },
    ],
    related: ['junk', 'skins', 'wolf'],
    relatedGuides: ['threePlayers'],
  },

  scramble: {
    name: 'a scramble',
    title: 'Golf scramble rules: tee-shot minimums and payouts — Trunk',
    description:
      'How a golf scramble works: teams playing one ball, choosing the best shot, the tee-shot minimum, a shotgun start, and how the money settles.',
    money: [
      'Low team takes the stake from each of the other teams, and teams tied for low split it. Trunk settles between the teams; how a team divides its share is up to the team.',
    ],
    faq: [
      {
        q: 'What is a tee-shot minimum?',
        a: 'A common event rule that every player’s drive has to be used a set number of times, so the long hitter cannot play every hole. Trunk counts whose drive was used and says when the holes left can no longer cover what is still owed.',
      },
      {
        q: 'What is a shotgun start?',
        a: 'Every team starts at the same time on a different hole. Set the starting hole and the card runs from there, round to the hole before it.',
      },
      {
        q: 'Are scrambles played with handicaps?',
        a: 'Not in Trunk: a scramble is scored gross. Events that use a team handicap usually take it off the total at the end.',
      },
    ],
    related: ['strokePlay', 'skins', 'bbb'],
    relatedGuides: ['shamble', 'bestBallVsScramble'],
  },
};
