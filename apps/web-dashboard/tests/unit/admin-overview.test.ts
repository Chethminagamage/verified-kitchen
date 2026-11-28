import { describe, expect, it } from "vitest";

import {
  monitoringState,
  parsePlatformStats,
  ratingChangeDirection,
  ratingChangeLabel,
  type RatingChange,
} from "@/modules/admin/model/overview.model";

const now = new Date("2026-11-28T10:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const change = (o: Partial<RatingChange>): RatingChange => ({
  kitchenId: "k1",
  name: "Pizza Place",
  changedAt: now.toISOString(),
  oldStatus: "verified",
  newStatus: "verified",
  oldGrade: "B",
  newGrade: "C",
  ...o,
});

describe("admin overview rules", () => {
  it("monitoring is live only when a score arrived in the last 5 minutes", () => {
    expect(monitoringState(minutesAgo(2), now)).toEqual({ live: true, label: "Monitoring live · data 2 min ago" });
    expect(monitoringState(minutesAgo(45), now)).toEqual({ live: false, label: "No monitoring data for 45 min" });
    expect(monitoringState(minutesAgo(180), now).label).toBe("No monitoring data for 3 hours");
    expect(monitoringState(minutesAgo(60 * 72), now).label).toBe("No monitoring data for 3 days");
    expect(monitoringState(null, now)).toEqual({ live: false, label: "No monitoring data yet" });
  });

  it("describes rating changes in plain words", () => {
    expect(ratingChangeLabel(change({}))).toBe("B → C");
    expect(ratingChangeDirection(change({}))).toBe("down");
    expect(ratingChangeDirection(change({ oldGrade: "C", newGrade: "A" }))).toBe("up");
    expect(ratingChangeLabel(change({ oldGrade: null, newGrade: "B" }))).toBe("No grade → B");
    const status = change({ oldGrade: "B", newGrade: "B", newStatus: "incomplete" });
    expect(ratingChangeLabel(status)).toBe("Verified → Incomplete");
    expect(ratingChangeDirection(status)).toBe("status");
  });

  it("reads the database figures; anything missing counts as zero", () => {
    const s = parsePlatformStats({
      customers: { total: 12, new_7d: 3 },
      orders: { today: 2, last_7d: 9, cancelled_7d: 1, delivered_value_7d: "5250.00" },
      busiest: [{ kitchen_id: "k1", name: "Rivora Heights", orders: 5 }],
      grades: { A: 1, B: 2 },
      rating_changes: [{ kitchen_id: "k1", name: "X", changed_at: now.toISOString(), old_status: "verified", new_status: "verified", old_grade: "B", new_grade: "A" }],
      monitoring: [{ kitchen_id: "k1", name: "Rivora Heights", last_score_at: null }],
    });
    expect(s.orders.deliveredValue7d).toBe(5250);
    expect(s.grades).toMatchObject({ A: 1, B: 2, C: 0, pending: 0, not_verified: 0 });
    expect(s.busiest[0]).toEqual({ kitchenId: "k1", name: "Rivora Heights", orders: 5 });
    expect(parsePlatformStats(null).customers).toEqual({ total: 0, new7d: 0 });
  });
});
