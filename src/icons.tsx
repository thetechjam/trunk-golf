/**
 * Inline SVG icon set. One stroke weight (2), 24px grid, currentColor —
 * icons inherit text color so they follow the theme, dark mode, and
 * glare mode automatically. No icon library dependency.
 */

interface IconProps {
  size?: number;
  /** Filled glyph instead of stroked (used by StarIcon). */
  className?: string;
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
});

/**
 * The Trunk brand mark ("Open Trunk"), dimensional cut: the soft 3D cream car
 * with its trunk lid raised, a gold pin flag and a ball inside, red
 * taillights. This is the approved take-A art (public/mark-3d.webp, cut out
 * from docs/brand — see BRAND.md), the same image the index.html splash
 * shows. It is a raster, so it does not follow currentColor: the cream body
 * reads on light, dark and glare grounds alike. `size` is the height; the
 * art is 143×144. Always decorative — the word beside it carries the name.
 */
export const TrunkMark = ({ size = 18, className }: IconProps) => (
  <img
    src={`${import.meta.env.BASE_URL}mark-3d.webp`}
    width={Math.round((size * 143) / 144)}
    height={size}
    alt=""
    aria-hidden
    decoding="async"
    draggable={false}
    className={className}
  />
);

/**
 * Dimensional soft-3D clubhouse art matching `TrunkMark` (public/art/*.webp).
 * Always decorative (`aria-hidden`, empty `alt`): nearby text carries meaning.
 */
function ArtImg({ file, size = 48, className }: IconProps & { file: string }) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}art/${file}`}
      width={size}
      height={size}
      alt=""
      aria-hidden
      decoding="async"
      draggable={false}
      className={className}
    />
  );
}

export const EmptyFlagArt = (props: IconProps) => <ArtImg file="empty-flag.webp" {...props} />;
export const WalkGroupArt = (props: IconProps) => <ArtImg file="walk-group.webp" {...props} />;
export const WalkSettleArt = (props: IconProps) => <ArtImg file="walk-settle.webp" {...props} />;
export const AwardShotArt = (props: IconProps) => <ArtImg file="award-shot.webp" {...props} />;
export const AwardMoneyArt = (props: IconProps) => <ArtImg file="award-money.webp" {...props} />;
export const AwardTroubleArt = (props: IconProps) => <ArtImg file="award-trouble.webp" {...props} />;
export const ModeTripArt = (props: IconProps) => <ArtImg file="mode-trip.webp" {...props} />;
export const ModeScrambleArt = (props: IconProps) => <ArtImg file="mode-scramble.webp" {...props} />;
export const ModeLeagueArt = (props: IconProps) => <ArtImg file="mode-league.webp" {...props} />;
export const ModeEventArt = (props: IconProps) => <ArtImg file="mode-event.webp" {...props} />;

/** Golf flag on its pole. */
export const FlagIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M7 21V4" />
    <path d="M7 4l10 3.5L7 11" fill="currentColor" strokeWidth={1.5} />
    <path d="M4 21h9" />
  </svg>
);

export const TrophyIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M8 4h8v6a4 4 0 0 1-8 0V4z" />
    <path d="M8 5H5v2a3 3 0 0 0 3 3" />
    <path d="M16 5h3v2a3 3 0 0 1-3 3" />
    <path d="M12 14v4" />
    <path d="M8 21h8" />
    <path d="M10 18h4v3h-4z" />
  </svg>
);

/**
 * Two players over one ball — a scramble: a team playing a single ball.
 *
 * Two people and not three or four: at the 13px a round card draws it, three
 * heads and their shoulders came out as a cluster of dots. Five bold marks
 * (two heads, two shoulders meeting in the middle, one ball) keep their gaps
 * at 13px, and the shoulders touching is what says "team" rather than "two".
 */
export const ScrambleIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="7" cy="5" r="3" />
    <circle cx="17" cy="5" r="3" />
    <path d="M2 13.5a5 5 0 0 1 10 0M12 13.5a5 5 0 0 1 10 0" />
    <circle cx="12" cy="19.5" r="3" fill="currentColor" strokeWidth={0} />
  </svg>
);

/** A suitcase — a trip: a body, its handle and two straps. */
export const TripIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    <path d="M8 7v13M16 7v13" />
  </svg>
);

/** Arrow rising out of a tray. */
export const ShareIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 15V4" />
    <path d="M8 7.5L12 3.5l4 4" />
    <path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
  </svg>
);

/** Plus in a rounded square — iOS's "Add to Home Screen" menu item. */
export const AddSquareIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
    <path d="M12 8v8M8 12h8" />
  </svg>
);

/** A tick — something is done. */
export const CheckIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4.5 12.5l5 5L19.5 7" />
  </svg>
);

/** Open eye — the screen stays awake. */
export const EyeIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

/** Half-filled circle — contrast, not brightness. Glare mode's mark. */
export const ContrastIcon = ({ size = 18, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
  </svg>
);

export const GearIcon = ({ size = 18, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const PencilIcon = ({ size = 18, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
  </svg>
);

export const StarIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path
      d="M12 3.2l2.6 5.4 5.9.8-4.3 4.1 1.1 5.8L12 16.5l-5.3 2.8 1.1-5.8-4.3-4.1 5.9-.8L12 3.2z"
      fill="currentColor"
      strokeWidth={1.2}
    />
  </svg>
);

/** Coin with a currency notch — settlement money. */
export const CoinIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M14.8 9.2a3 3 0 0 0-2.8-1.4c-1.6 0-2.7.9-2.7 2.1 0 2.8 5.7 1.4 5.7 4.2 0 1.2-1.2 2.1-2.9 2.1a3.2 3.2 0 0 1-3-1.5" />
    <path d="M12 6v1.8M12 16.2V18" />
  </svg>
);

export const XIcon = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/** Arrow descending into a tray — install/download. */
export const DownloadIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 4v11" />
    <path d="M8 11.5l4 4 4-4" />
    <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </svg>
);

/** Paw print — the Wolf's mark. */
export const PawIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className} strokeWidth={0} fill="currentColor">
    <ellipse cx="6" cy="9.5" rx="1.9" ry="2.5" />
    <ellipse cx="18" cy="9.5" rx="1.9" ry="2.5" />
    <ellipse cx="9.6" cy="6" rx="2" ry="2.7" />
    <ellipse cx="14.4" cy="6" rx="2" ry="2.7" />
    <path d="M12 11c-2.8 0-5.4 2.7-5.4 5.5 0 1.7 1.3 2.9 3 2.9 1 0 1.6-.4 2.4-.4s1.4.4 2.4.4c1.7 0 3-1.2 3-2.9C17.4 13.7 14.8 11 12 11z" />
  </svg>
);

/** Rising bars — the Stats screen's mark. */
export const ChartIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M5 20V13" />
    <path d="M12 20V7" />
    <path d="M19 20v-4" />
    <path d="M3 20h18" />
  </svg>
);

/** A QR code's three finder squares — the mark for sending a round to a phone. */
export const QrIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3.5" y="3.5" width="6" height="6" rx="1" />
    <rect x="14.5" y="3.5" width="6" height="6" rx="1" />
    <rect x="3.5" y="14.5" width="6" height="6" rx="1" />
    <path d="M14.5 14.5h2M20.5 14.5v2M14.5 20.5h6M18 18h.01" />
  </svg>
);

export const CameraIcon = ({ size = 18, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);
