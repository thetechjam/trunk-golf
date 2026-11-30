import type { Hole } from '../types';

export type TeeId = 'black' | 'blue' | 'white' | 'gold' | 'red';

export interface TeePreset {
  id: TeeId;
  label: string;
  swatch: string;
  slope: number;
  rating: number;
}

const TEE_SPEC: readonly {
  id: TeeId;
  label: string;
  swatch: string;
  slope: number;
  /** Rating delta relative to 18-hole par (halved cleanly for 9-hole rounds). */
  ratingDelta18: number;
}[] = [
  { id: 'black', label: 'Black', swatch: '#1e2421', slope: 134, ratingDelta18: 2.2 },
  { id: 'blue', label: 'Blue', swatch: '#1e5aa8', slope: 128, ratingDelta18: 0.6 },
  { id: 'white', label: 'White', swatch: '#f5f2ea', slope: 120, ratingDelta18: -1.4 },
  { id: 'gold', label: 'Gold', swatch: '#c99726', slope: 114, ratingDelta18: -3.4 },
  { id: 'red', label: 'Red', swatch: '#c43b32', slope: 110, ratingDelta18: -5.0 },
];

/**
 * Standard par-scaled USGA tee box presets for quick 1-tap slope & rating
 * prefill on the first tee. Figures are rounded to tenths (rating) and whole
 * numbers (slope), and remain editable right underneath if the scorecard differs.
 */
export function teePresetsFor(holes: readonly Hole[]): TeePreset[] {
  const count = holes.length || 18;
  const totalPar = holes.reduce((sum, h) => sum + h.par, 0) || count * 4;
  const scale = count <= 9 ? 0.5 : 1;

  return TEE_SPEC.map((t) => ({
    id: t.id,
    label: t.label,
    swatch: t.swatch,
    slope: t.slope,
    rating: Math.round((totalPar + t.ratingDelta18 * scale) * 10) / 10,
  }));
}

/** Finds which tee preset matches the currently entered slope & rating, if any. */
export function matchingTeePreset(
  holes: readonly Hole[],
  slope: number | undefined,
  rating: number | undefined
): TeeId | null {
  if (slope == null || rating == null) return null;
  const match = teePresetsFor(holes).find(
    (t) => t.slope === slope && Math.abs(t.rating - rating) < 0.05
  );
  return match?.id ?? null;
}
