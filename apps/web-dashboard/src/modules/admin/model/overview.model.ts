/*
 * Platform figures for the admin overview (from admin_overview_stats).
 * Pure rules only; unit-tested.
 */

export interface MonitoringStatus {
  kitchenId: string;
  name: string;
  lastScoreAt: string | null;
}

export type MonitoringState = { live: boolean; label: string };

/** A real kitchen's monitoring: "live" when a hygiene score arrived in the last 5 minutes. */
export function monitoringState(lastScoreAt: string | null, now: Date): MonitoringState {
  if (!lastScoreAt) return { live: false, label: "No monitoring data yet" };
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(lastScoreAt).getTime()) / 60_000));
  if (minutes <= 5) return { live: true, label: minutes <= 1 ? "Monitoring live · data just now" : `Monitoring live · data ${minutes} min ago` };
  if (minutes < 120) return { live: false, label: `No monitoring data for ${minutes} min` };
  const hours = Math.round(minutes / 60);
  if (hours < 48) return { live: false, label: `No monitoring data for ${hours} hours` };
  return { live: false, label: `No monitoring data for ${Math.round(hours / 24)} days` };
}

/** Grade buckets in display order, with the meaning customers see. */
export const GRADE_BUCKETS = [
  { key: "A", label: "A · Good", tone: "positive" },
  { key: "B", label: "B · Satisfactory", tone: "good" },
  { key: "C", label: "C · Below standard", tone: "warning" },
  { key: "D", label: "D · Poor", tone: "critical" },
  { key: "pending", label: "Rating pending", tone: "neutral" },
  { key: "no_grade", label: "Not enough monitoring", tone: "neutral" },
  { key: "not_verified", label: "Not verified", tone: "neutral" },
] as const;

export type GradeKey = (typeof GRADE_BUCKETS)[number]["key"];

export interface RatingChange {
  kitchenId: string;
  name: string;
  changedAt: string;
  oldStatus: string;
  newStatus: string;
  oldGrade: string | null;
  newGrade: string | null;
}

const STATUS_WORDS: Record<string, string> = { verified: "Verified", incomplete: "Incomplete", pending: "Pending" };

/** "B → C", "No grade → B", or "Verified → Incomplete" when only the verification changed. */
export function ratingChangeLabel(c: RatingChange): string {
  if (c.oldGrade !== c.newGrade) return `${c.oldGrade ?? "No grade"} → ${c.newGrade ?? "No grade"}`;
  return `${STATUS_WORDS[c.oldStatus] ?? c.oldStatus} → ${STATUS_WORDS[c.newStatus] ?? c.newStatus}`;
}

/** Up (better), down (worse) or a verification change. */
export function ratingChangeDirection(c: RatingChange): "up" | "down" | "status" {
  const rank = (g: string | null) => (g ? "ABCD".indexOf(g) : 9);
  if (c.oldGrade === c.newGrade) return "status";
  return rank(c.newGrade) < rank(c.oldGrade) ? "up" : "down";
}

export interface PlatformStats {
  customers: { total: number; new7d: number };
  orders: { today: number; last7d: number; cancelled7d: number; deliveredValue7d: number };
  busiest: { kitchenId: string; name: string; orders: number }[];
  grades: Record<GradeKey, number>;
  ratingChanges: RatingChange[];
  monitoring: MonitoringStatus[];
}

type Json = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0)) || 0;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** Reads the database function's JSON; anything missing counts as zero. */
export function parsePlatformStats(raw: unknown): PlatformStats {
  const r = (raw ?? {}) as Json;
  const c = (r.customers ?? {}) as Json;
  const o = (r.orders ?? {}) as Json;
  const g = (r.grades ?? {}) as Json;
  return {
    customers: { total: num(c.total), new7d: num(c.new_7d) },
    orders: {
      today: num(o.today),
      last7d: num(o.last_7d),
      cancelled7d: num(o.cancelled_7d),
      deliveredValue7d: num(o.delivered_value_7d),
    },
    busiest: list(r.busiest).map((b) => ({ kitchenId: String(b.kitchen_id), name: String(b.name), orders: num(b.orders) })),
    grades: Object.fromEntries(GRADE_BUCKETS.map((b) => [b.key, num(g[b.key])])) as Record<GradeKey, number>,
    ratingChanges: list(r.rating_changes).map((x) => ({
      kitchenId: String(x.kitchen_id),
      name: String(x.name),
      changedAt: String(x.changed_at),
      oldStatus: String(x.old_status),
      newStatus: String(x.new_status),
      oldGrade: (x.old_grade as string | null) ?? null,
      newGrade: (x.new_grade as string | null) ?? null,
    })),
    monitoring: list(r.monitoring).map((m) => ({
      kitchenId: String(m.kitchen_id),
      name: String(m.name),
      lastScoreAt: (m.last_score_at as string | null) ?? null,
    })),
  };
}
