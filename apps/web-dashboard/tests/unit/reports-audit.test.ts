import { describe, expect, it } from "vitest";

import { chainCheckFrom, describeEvent, eventLabel } from "@/modules/audit/model/audit.model";
import { weightedAverage } from "@/modules/reports/model/reports.model";

describe("weightedAverage", () => {
  it("weights by samples and skips buckets without the value", () => {
    const b = [
      { samples: 10, overall: 80, personal: null, foodPrep: null, environmental: 80 },
      { samples: 30, overall: 40, personal: null, foodPrep: null, environmental: 40 },
    ];
    expect(weightedAverage(b, "overall")).toBe(50);
    expect(weightedAverage(b, "personal")).toBeNull(); // no AI evidence: never shown as 0
    expect(weightedAverage([], "overall")).toBeNull();
  });
});

describe("audit descriptions", () => {
  it("summarises a raised violation from its stored payload", () => {
    expect(
      describeEvent(
        "violation_created",
        { title: "Refrigerator temperature above safe limit", severity: "critical", sensor_value: 27.5, sensor_unit: "°C" },
        null
      )
    ).toBe("Refrigerator temperature above safe limit (27.5 °C) · critical");
  });

  it("names who changed a status", () => {
    const payload = { from: "active", to: "acknowledged", changed_by: "u1" };
    expect(describeEvent("violation_status_changed", payload, "u1")).toBe("active → acknowledged by you");
    expect(describeEvent("violation_status_changed", payload, "u2")).toBe("active → acknowledged by an operator");
    expect(describeEvent("violation_status_changed", { ...payload, changed_by: null }, "u1")).toBe(
      "active → acknowledged by the system"
    );
  });

  it("summarises recorded daily scores and revisions", () => {
    const figures = { overall: 85, personal: 87, food_prep: null, environmental: null, samples: 2 };
    expect(describeEvent("daily_score_closed", { day: "2026-12-01", revision: 1, figures }, null)).toBe("2026-12-01: 85/100");
    expect(
      describeEvent("daily_score_revised", { day: "2026-12-01", revision: 2, figures: { ...figures, overall: 70 }, previous: figures }, null)
    ).toBe("2026-12-01: 70/100 (was 85/100)");
  });

  it("summarises grade changes", () => {
    expect(describeEvent("grade_changed", { old_status: "pending", new_status: "verified", old_grade: null, new_grade: "B" }, null)).toBe(
      "pending → Grade B"
    );
    expect(describeEvent("grade_changed", { old_status: "verified", new_status: "verified", old_grade: "B", new_grade: "C" }, null)).toBe(
      "Grade B → Grade C"
    );
  });

  it("labels events", () => {
    expect(eventLabel("violation_created")).toBe("Violation raised");
    expect(eventLabel("grade_changed")).toBe("Grade changed");
    expect(eventLabel("some_future_event")).toBe("some future event");
  });
});

describe("chainCheckFrom", () => {
  it("reports an intact chain", () => {
    const c = chainCheckFrom([{ chain_seq: 1, ok: true, reason: null }, { chain_seq: 2, ok: true, reason: null }], "t");
    expect(c).toEqual({ checkedAt: "t", records: 2, intact: true, firstProblem: null });
  });

  it("reports the first broken link", () => {
    const c = chainCheckFrom(
      [
        { chain_seq: 1, ok: true, reason: null },
        { chain_seq: 2, ok: false, reason: "record content modified" },
        { chain_seq: 3, ok: false, reason: "prev_hash does not match previous record" },
      ],
      "t"
    );
    expect(c.intact).toBe(false);
    expect(c.firstProblem).toEqual({ seq: 2, reason: "record content modified" });
  });
});
