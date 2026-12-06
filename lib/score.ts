/**
 * The ICP score breakdown for the account card: a TypeScript mirror of the weights in pipeline/scoring.py.
 * ICP (0-100) = 75% fit (weighted average of 0-100 component points, over the components the market's source has)
 *             + 25% tech-readiness (model propensity in Bangalore, digital footprint in GCC markets).
 * tests/account.test.ts recomputes stored scores from these weights, so the mirror cannot drift silently.
 */
import type { IcpView } from './queries';

export const TECH_WEIGHT = 0.25;
export const FIT_WEIGHTS = { outlets: 0.25, cost: 0.15, popularity: 0.25, rating: 0.1, breadth: 0.1, booking: 0.15, completeness: 0.1 } as const;
export type FitPart = keyof typeof FIT_WEIGHTS;
export type Market = 'blr' | 'ruh' | 'osm';

export const MARKET_FIT: Record<Market, FitPart[]> = {
  blr: ['outlets', 'cost', 'popularity', 'rating', 'breadth', 'booking'],
  ruh: ['outlets', 'cost', 'popularity', 'rating', 'breadth'],
  osm: ['outlets', 'breadth', 'completeness'],
};
export const TECH_PART: Record<Market, 'propensity' | 'digital'> = { blr: 'propensity', ruh: 'digital', osm: 'digital' };
export const PART_LABEL: Record<string, string> = {
  outlets: 'Outlets', cost: 'Price / ticket size', popularity: 'Popularity', rating: 'Rating', breadth: 'Menu breadth',
  booking: 'Table booking', completeness: 'Listing completeness', propensity: 'Tech-readiness (model)', digital: 'Digital footprint',
};

export interface ScorePart {
  key: string;
  label: string;
  /** 0-100 points for this component */
  points: number;
  /** share of the whole ICP score, 0-1 */
  weight: number;
  /** points × weight: how many of the score's points this component adds */
  contribution: number;
  tech: boolean;
}

export function scoreParts(market: Market, icp: Pick<IcpView, 'parts' | 'tech'>): ScorePart[] {
  const comps = MARKET_FIT[market];
  const tot = comps.reduce((s, c) => s + FIT_WEIGHTS[c], 0);
  const parts: ScorePart[] = comps.map((c) => {
    const points = icp.parts[c] ?? 0;
    const weight = ((1 - TECH_WEIGHT) * FIT_WEIGHTS[c]) / tot;
    return { key: c, label: PART_LABEL[c], points, weight, contribution: points * weight, tech: false };
  });
  const t = TECH_PART[market];
  parts.push({ key: t, label: PART_LABEL[t], points: icp.tech, weight: TECH_WEIGHT, contribution: icp.tech * TECH_WEIGHT, tech: true });
  return parts;
}
