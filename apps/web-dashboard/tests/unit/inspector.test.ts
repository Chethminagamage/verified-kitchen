import { describe, expect, it } from "vitest";

import {
  anchorLabel,
  dayLedgerLabel,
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
    scores: { locked: 3, revised: 0, pendingRevision: 0, changed: [] },
    grades: { changes: 1, problems: [], currentMatches: true },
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

  it("a closed day whose scores changed after it was recorded is tampering", () => {
    const v = compareWithLedger(report({ scores: { locked: 3, revised: 0, pendingRevision: 0, changed: [{ day: "2026-12-01", recorded: 85, now: 92.1 }] } }), {
      available: true,
      checkpoints: [cp(3), cp(5)],
    });
    expect(v.state).toBe("tampered");
    expect(v.details).toContain("The daily score of 1 Dec 2026 was changed after it was recorded: recorded 85, now 92.1.");
  });

  it("a closed day whose scores were deleted is tampering, even with the ledger unreachable", () => {
    const v = compareWithLedger(report({ scores: { locked: 3, revised: 0, pendingRevision: 0, changed: [{ day: "2026-12-01", recorded: 85, now: null }] } }), {
      available: false,
      error: "UNAVAILABLE",
    });
    expect(v.state).toBe("tampered");
    expect(v.details[0]).toMatch(/scores of 1 Dec 2026 were removed/);
  });

  it("an edited grade history or a published grade without a recorded change is tampering", () => {
    const edited = compareWithLedger(
      report({ grades: { changes: 2, problems: [{ changedAt: "2026-11-30T08:00:00Z", problem: "changed in the grade history" }], currentMatches: true } }),
      { available: true, checkpoints: [cp(3), cp(5)] },
    );
    expect(edited.state).toBe("tampered");
    expect(edited.details).toContain("A grade change of 30 Nov 2026 was changed in the grade history.");

    const published = compareWithLedger(report({ grades: { changes: 2, problems: [], currentMatches: false } }), {
      available: true,
      checkpoints: [cp(3), cp(5)],
    });
    expect(published.state).toBe("tampered");
    expect(published.details).toContain("The published grade differs from the last grade change recorded on the chain.");
  });

  it("days revised because of late data are explained, not treated as tampering", () => {
    const v = compareWithLedger(report({ scores: { locked: 5, revised: 1, pendingRevision: 2, changed: [] } }), {
      available: true,
      checkpoints: [cp(3), cp(5)],
    });
    expect(v.state).toBe("verified");
    expect(v.details).toContain("1 closed day was revised because monitoring data arrived late; the earlier figures stay on the chain.");
    expect(v.details).toContain("2 closed days have late monitoring data that will be recorded as a revision within the hour.");
  });

  it("labels each day on the timeline", () => {
    const day = { ledgerStatus: null, ledgerBlock: null, revisions: 0, samples: 0 } as const;
    expect(dayLedgerLabel(day)).toBe("—");
    expect(dayLedgerLabel({ ...day, samples: 40 })).toBe("Not closed yet");
    expect(dayLedgerLabel({ ...day, samples: 40, ledgerStatus: "pending", revisions: 1 })).toBe("Anchoring…");
    expect(dayLedgerLabel({ ...day, samples: 40, ledgerStatus: "verified", ledgerBlock: 14, revisions: 2 })).toBe("Block #14 · revised");
  });

  it("labels each record's anchoring", () => {
    expect(anchorLabel("verified", 12)).toBe("Block #12");
    expect(anchorLabel("pending", null)).toBe("Anchoring…");
    expect(anchorLabel("failed", null)).toBe("Not anchored");
  });
});
