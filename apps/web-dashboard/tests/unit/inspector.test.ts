import { describe, expect, it } from "vitest";

import {
  anchorLabel,
  compareWithLedger,
  localDate,
  parseInspectionForm,
  parseTimelineDays,
  type ChainReport,
  type LedgerCheckpoint,
} from "@/modules/inspector/model/inspector.model";

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const TODAY = "2026-11-29";
const valid = {
  inspected_on: TODAY,
  score: "82",
  grade: "b",
  findings: "Floors clean; one handwash station without soap.",
  actions_required: "Refill soap dispensers daily.",
  follow_up_on: "2026-12-13",
};

describe("recording an inspection", () => {
  it("accepts a complete inspection (grade in capitals, optional fields kept)", () => {
    const r = parseInspectionForm(form(valid), TODAY);
    expect(r).toEqual({
      ok: true,
      value: {
        inspectedOn: TODAY,
        score: 82,
        grade: "B",
        findings: valid.findings,
        actionsRequired: valid.actions_required,
        followUpOn: "2026-12-13",
      },
    });
  });

  it("actions and follow-up are optional", () => {
    const r = parseInspectionForm(form({ ...valid, actions_required: " ", follow_up_on: "" }), TODAY);
    expect(r.ok && r.value).toMatchObject({ actionsRequired: null, followUpOn: null });
  });

  it("applies the same limits as the database", () => {
    const r = parseInspectionForm(
      form({ inspected_on: "2026-12-01", score: "101", grade: "E", findings: "short", follow_up_on: "2026-11-01" }),
      TODAY,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.fieldErrors).sort()).toEqual(["findings", "followUpOn", "grade", "inspectedOn", "score"]);

    expect(parseInspectionForm(form({ ...valid, inspected_on: "2026-10-29" }), TODAY).ok).toBe(false); // > 30 days ago
    expect(parseInspectionForm(form({ ...valid, score: "7.5" }), TODAY).ok).toBe(false);
    const late = parseInspectionForm(form({ ...valid, follow_up_on: TODAY }), TODAY);
    expect(!late.ok && late.fieldErrors.followUpOn).toBeTruthy();
  });

  it("uses the kitchen's local date", () => {
    // 20:00 UTC on 28 Nov is already 29 Nov in Sri Lanka (UTC+5:30).
    expect(localDate(new Date("2026-11-28T20:00:00Z"), "Asia/Colombo")).toBe("2026-11-29");
  });

  it("offers 30 or 90 days of history", () => {
    expect(parseTimelineDays("90")).toBe(90);
    expect(parseTimelineDays(["90"])).toBe(90);
    expect(parseTimelineDays("365")).toBe(30);
    expect(parseTimelineDays(undefined)).toBe(30);
  });
});

describe("verifying against the Health Authority's ledger", () => {
  const K = "11111111-1111-4111-8111-111111111111";
  const hash = (n: number) => String(n).padStart(64, "a");
  const report = (over: Partial<ChainReport> = {}): ChainReport => ({
    records: 5,
    chainOk: true,
    firstBadSeq: null,
    reason: null,
    anchored: 5,
    pending: 0,
    failed: 0,
    lastAnchoredAt: "2026-11-29T10:00:00Z",
    lastBlock: 9,
    hashes: [
      { seq: 3, hash: hash(3) },
      { seq: 5, hash: hash(5) },
    ],
    ...over,
  });
  const cp = (seq: number, eventHash = hash(seq)): LedgerCheckpoint => ({
    kitchenId: K,
    seq,
    eventHash,
    recordCount: 1,
    batchId: `b-${seq}`,
    txId: "f".repeat(64),
    anchoredAt: "2026-11-29T10:00:00.000Z",
  });

  it("verified when every checkpoint matches the database", () => {
    const v = compareWithLedger(report({ pending: 1 }), { available: true, checkpoints: [cp(3), cp(5)] });
    expect(v.state).toBe("verified");
    expect(v.details[0]).toMatch(/All 5 records/);
    expect(v.details[1]).toMatch(/1 newer record is waiting/);
    expect(v.checkedCheckpoints.every((c) => c.matches)).toBe(true);
  });

  it("a record changed after anchoring is reported as tampering, even if the database chain looks intact", () => {
    const v = compareWithLedger(report(), { available: true, checkpoints: [cp(3), cp(5, hash(55))] });
    expect(v.state).toBe("tampered");
    expect(v.details).toContain("Record 5 was changed after it was anchored on 2026-11-29.");
  });

  it("an anchored record missing from the database is reported", () => {
    const v = compareWithLedger(report({ hashes: [{ seq: 3, hash: hash(3) }] }), { available: true, checkpoints: [cp(3), cp(5)] });
    expect(v.state).toBe("tampered");
    expect(v.details[0]).toMatch(/Record 5, anchored on 2026-11-29, is missing/);
  });

  it("a broken database chain is tampering even when the ledger cannot be reached", () => {
    const v = compareWithLedger(report({ chainOk: false, firstBadSeq: 2, reason: "record content modified" }), {
      available: false,
      error: "UNAVAILABLE",
    });
    expect(v.state).toBe("tampered");
    expect(v.details[0]).toBe("Record 2 fails the database chain check (record content modified).");
  });

  it("an intact chain with the ledger unreachable is not a pass", () => {
    expect(compareWithLedger(report(), { available: false, error: "UNAVAILABLE" }).state).toBe("ledger_unavailable");
  });

  it("records not anchored yet, and kitchens without records", () => {
    expect(compareWithLedger(report({ anchored: 0, pending: 5 }), { available: true, checkpoints: [] }).state).toBe("not_anchored");
    expect(compareWithLedger(report({ records: 0, hashes: [] }), { available: true, checkpoints: [] }).state).toBe("empty");
  });

  it("records the anchoring service refused count as tampering", () => {
    expect(compareWithLedger(report({ failed: 2 }), { available: true, checkpoints: [cp(3)] }).state).toBe("tampered");
  });

  it("labels each record's anchoring", () => {
    expect(anchorLabel("verified", 12)).toBe("Block #12");
    expect(anchorLabel("pending", null)).toBe("Anchoring…");
    expect(anchorLabel("failed", null)).toBe("Not anchored");
  });
});
