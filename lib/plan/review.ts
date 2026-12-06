/**
 * Rebalancing hints for the monthly territory review and the Monday job. Pure maths on the territory plan and
 * the month's visits: the AI review only explains these, it never invents moves of its own.
 */
import { haversineKm, type LatLon } from './geo';
import type { Review } from '../tasks';

export interface HintUnit extends LatLon { id: string; name: string; rep: number; nA: number }
export interface RepLoad { rep: number; aTotal: number; aVisited: number }
export interface RebalanceHint { from: number; to: number; unit: string; unitId: string; nA: number; km: number; why: string }

/** Localities closer than this to another rep's locality count as "on the border". */
export const BORDER_KM = 3;

/** A rep is "overloaded" when their backlog of unvisited A-tier accounts is this much above the team average. */
export const OVERLOAD = 1.1;

/**
 * For reps whose backlog of unvisited A-tier accounts is well above the team average, suggest handing one
 * border locality to a neighbouring rep whose backlog is below average. Picks the locality whose A-tier count
 * best closes half the gap, preferring short distances. At most one move per overloaded rep.
 */
export function rebalanceHints(units: HintUnit[], reps: RepLoad[], max = 3): RebalanceHint[] {
  if (reps.length < 2) return [];
  const backlog = new Map(reps.map((r) => [r.rep, Math.max(0, r.aTotal - r.aVisited)]));
  const avg = [...backlog.values()].reduce((s, x) => s + x, 0) / reps.length;
  const used = new Set<string>();
  const hints: RebalanceHint[] = [];
  const overloaded = [...reps].sort((a, b) => backlog.get(b.rep)! - backlog.get(a.rep)!);
  for (const r of overloaded) {
    if (hints.length >= max) break;
    const mine = backlog.get(r.rep)!;
    if (mine <= avg * OVERLOAD || mine - avg < 3) continue;
    let best: { u: HintUnit; to: number; km: number; score: number } | null = null;
    for (const u of units) {
      if (u.rep !== r.rep || u.nA === 0 || used.has(u.id)) continue;
      for (const v of units) {
        if (v.rep === r.rep) continue;
        const theirs = backlog.get(v.rep) ?? Infinity;
        if (theirs >= avg) continue;
        const km = haversineKm(u, v);
        if (km > BORDER_KM) continue;
        const gap = (mine - theirs) / 2;
        if (u.nA > gap * 1.5) continue; // would just move the problem
        const score = Math.abs(gap - u.nA) + km;
        if (!best || score < best.score) best = { u, to: v.rep, km, score };
      }
    }
    if (!best) continue;
    const theirs = backlog.get(best.to)!;
    hints.push({
      from: r.rep,
      to: best.to,
      unit: best.u.name,
      unitId: best.u.id,
      nA: best.u.nA,
      km: +best.km.toFixed(1),
      why: `Rep ${r.rep} still has ${mine} A-tier accounts to visit against Rep ${best.to}'s ${theirs}. ${best.u.name} holds ${best.u.nA} A-tier account${best.u.nA === 1 ? '' : 's'} and sits ${best.km.toFixed(1)} km from Rep ${best.to}'s nearest locality.`,
    });
    used.add(best.u.id);
    backlog.set(r.rep, mine - best.u.nA);
    backlog.set(best.to, theirs + best.u.nA);
  }
  return hints;
}

/* ---- text helpers shared by the review page (browser) and the AI task (server) ---- */

/** Where the month's visits came from, in words: simulated demo history, reps' own logs, or a mix. */
export function historyNote(v: { totalVisits: number; realVisits: number }): string {
  const sim = v.totalVisits - v.realVisits;
  if (!v.realVisits) return 'all simulated demo history';
  if (!sim) return 'all logged by reps';
  return `${v.realVisits.toLocaleString('en-GB')} logged by reps, ${sim.toLocaleString('en-GB')} simulated demo history`;
}

/** The review as plain text (copy / edit in the AI draft card). */
export function reviewText(r: Review): string {
  const out = [r.headline, '', 'Findings', ...r.findings.map((f) => `• ${f}`)];
  if (r.rebalancing.length) out.push('', 'Rebalancing', ...r.rebalancing.map((h) => `• ${h.action}: ${h.why}`));
  out.push('', 'Focus next month', ...r.focus_next_month.map((f) => `• ${f}`));
  return out.join('\n');
}
