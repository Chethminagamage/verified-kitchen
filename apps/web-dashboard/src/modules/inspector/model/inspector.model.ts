/*
 * Public Health Inspector console: data shapes and pure rules (unit-tested).
 *
 * The inspector reads only what the inspector_* database functions return
 * for kitchens assigned to them, and checks the audit trail against the
 * Health Authority's own copy of the Fabric ledger.
 */

export type Grade = "A" | "B" | "C" | "D";
export const GRADES: readonly Grade[] = ["A", "B", "C", "D"];

export interface InspectorKitchenSummary {
  id: string;
  code: string;
  name: string;
  location: string | null;
  licenceNumber: string | null;
  isPublic: boolean;
  ratingStatus: string | null;
  grade: Grade | null;
  rating: number | null;
  lastScoreAt: string | null;
  openViolations: number;
  violations30d: number;
  lastInspectedOn: string | null;
  lastInspectionGrade: Grade | null;
  followUpOn: string | null;
  auditRecords: number;
  auditPending: number;
}

export interface InspectorKitchen {
  id: string;
  code: string;
  name: string;
  location: string | null;
  timezone: string;
  licenceNumber: string | null;
  contactPhone: string | null;
  isPublic: boolean;
  ratingStatus: string | null;
  grade: Grade | null;
  rating: number | null;
  coverage: number | null;
  lastScoreAt: string | null;
  devices: number;
  devicesReporting: number;
}

export interface DailyScore {
  day: string; // YYYY-MM-DD, kitchen-local
  overall: number | null;
  personal: number | null;
  foodPrep: number | null;
  environmental: number | null;
  samples: number;
  violations: number;
  /** The day's figures on the audit chain: null until the day is closed. */
  ledgerStatus: AnchorStatus;
  ledgerBlock: number | null;
  /** 1 = recorded once; more = revised because monitoring data arrived late. */
  revisions: number;
}

export type AnchorStatus = "verified" | "pending" | "failed" | null;

export interface InspectorViolation {
  id: string;
  occurredAt: string;
  pillar: string;
  source: string;
  title: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "active" | "acknowledged" | "resolved";
  sensorValue: number | null;
  sensorUnit: string | null;
  aiConfidence: number | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  chainSeq: number | null;
  anchorStatus: AnchorStatus;
  fabricBlock: number | null;
}

export interface Inspection {
  id: string;
  inspectedOn: string;
  score: number;
  grade: Grade;
  findings: string;
  actionsRequired: string | null;
  followUpOn: string | null;
  inspectorName: string;
  createdAt: string;
  chainSeq: number | null;
  anchorStatus: AnchorStatus;
  fabricBlock: number | null;
}

/** Allowed timeline lengths (days). */
export const TIMELINE_DAYS = [30, 90] as const;
export type TimelineDays = (typeof TIMELINE_DAYS)[number];

export function parseTimelineDays(value: unknown): TimelineDays {
  const v = Number(Array.isArray(value) ? value[0] : value);
  return v === 90 ? 90 : 30;
}

// ---------------------------------------------------------------------
// Recording an inspection (same limits as inspector_record_inspection)
// ---------------------------------------------------------------------

export interface InspectionInput {
  inspectedOn: string;
  score: number;
  grade: Grade;
  findings: string;
  actionsRequired: string | null;
  followUpOn: string | null;
}

export type InspectionFormResult =
  | { ok: true; value: InspectionInput }
  | { ok: false; fieldErrors: Partial<Record<keyof InspectionInput, string>> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** `today` is the kitchen-local date (YYYY-MM-DD). */
export function parseInspectionForm(form: FormData, today: string): InspectionFormResult {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const errors: Partial<Record<keyof InspectionInput, string>> = {};

  const inspectedOn = text("inspected_on");
  if (!DATE.test(inspectedOn) || inspectedOn > today || inspectedOn < addDays(today, -30)) {
    errors.inspectedOn = "Choose a date within the last 30 days.";
  }

  const scoreText = text("score");
  const score = Number(scoreText);
  if (!/^\d{1,3}$/.test(scoreText) || score > 100) errors.score = "A whole number from 0 to 100.";

  const grade = text("grade").toUpperCase() as Grade;
  if (!GRADES.includes(grade)) errors.grade = "Choose grade A, B, C or D.";

  const findings = text("findings");
  if (findings.length < 10) errors.findings = "Describe what you found (at least 10 characters).";
  else if (findings.length > 4000) errors.findings = "At most 4000 characters.";

  const actions = text("actions_required");
  if (actions.length > 4000) errors.actionsRequired = "At most 4000 characters.";

  const followUp = text("follow_up_on");
  if (followUp) {
    if (!DATE.test(followUp) || (DATE.test(inspectedOn) && (followUp <= inspectedOn || followUp > addDays(inspectedOn, 365)))) {
      errors.followUpOn = "After the inspection date and within a year.";
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: { inspectedOn, score, grade, findings, actionsRequired: actions || null, followUpOn: followUp || null },
  };
}

/** The local calendar date in a time zone, as YYYY-MM-DD. */
export function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// ---------------------------------------------------------------------
// Verification against the Health Authority's copy of the ledger
// ---------------------------------------------------------------------

/** What the database reports (inspector_verify_chain). */
export interface ChainReport {
  records: number;
  chainOk: boolean;
  firstBadSeq: number | null;
  reason: string | null;
  anchored: number;
  pending: number;
  failed: number;
  lastAnchoredAt: string | null;
  lastBlock: number | null;
  hashes: { seq: number; hash: string }[];
  /** Closed days: the figures on the chain against the figures recomputed now. */
  scores: {
    locked: number;
    revised: number;
    pendingRevision: number;
    changed: { day: string; recorded: number | null; now: number | null }[];
  };
  /** The grade history and the published grade against the chain. */
  grades: {
    changes: number;
    problems: { changedAt: string | null; problem: string }[];
    currentMatches: boolean | null;
  };
}

/** One checkpoint as stored on the ledger by the anchoring chaincode. */
export interface LedgerCheckpoint {
  kitchenId: string;
  seq: number;
  eventHash: string;
  recordCount: number;
  batchId: string;
  txId: string;
  anchoredAt: string;
}

export type LedgerRead = { available: true; checkpoints: LedgerCheckpoint[] } | { available: false; error: string };

export type VerificationState = "verified" | "tampered" | "not_anchored" | "ledger_unavailable" | "empty";

export interface Verification {
  state: VerificationState;
  headline: string;
  details: string[];
  checkedCheckpoints: { seq: number; matches: boolean; anchoredAt: string; txId: string }[];
  report: ChainReport;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Compares the database with the ledger. The hash chain makes every anchored
 * checkpoint cover all earlier records, so a matching checkpoint proves that
 * no record up to it was edited, deleted or re-ordered.
 */
export function compareWithLedger(report: ChainReport, ledger: LedgerRead): Verification {
  const base = { report, checkedCheckpoints: [] as Verification["checkedCheckpoints"] };
  if (report.records === 0) {
    return { ...base, state: "empty", headline: "No audit records yet", details: ["Violations and inspections appear here once they are recorded."] };
  }

  const details: string[] = [];
  let tampered = false;
  if (!report.chainOk) {
    tampered = true;
    details.push(`Record ${report.firstBadSeq} fails the database chain check (${report.reason ?? "hash mismatch"}).`);
  }
  if (report.failed > 0) {
    tampered = true;
    details.push(`${plural(report.failed, "record")} could not be anchored because the chain did not verify.`);
  }
  for (const c of report.scores.changed) {
    tampered = true;
    details.push(
      c.now === null
        ? `The scores of ${formatDay(c.day)} were removed after the day was recorded (recorded overall ${c.recorded ?? "—"}).`
        : `The daily score of ${formatDay(c.day)} was changed after it was recorded: recorded ${c.recorded ?? "—"}, now ${c.now}.`,
    );
  }
  for (const g of report.grades.problems) {
    tampered = true;
    const when = g.changedAt ? ` of ${formatDay(g.changedAt.slice(0, 10))}` : "";
    details.push(`A grade change${when} was ${g.problem}.`);
  }
  if (report.grades.currentMatches === false) {
    tampered = true;
    details.push("The published grade differs from the last grade change recorded on the chain.");
  }

  // Not tampering, but worth knowing.
  const notes: string[] = [];
  if (report.scores.revised > 0) {
    notes.push(
      `${plural(report.scores.revised, "closed day")} ${report.scores.revised === 1 ? "was" : "were"} revised because monitoring data arrived late; the earlier figures stay on the chain.`,
    );
  }
  if (report.scores.pendingRevision > 0) {
    notes.push(
      `${plural(report.scores.pendingRevision, "closed day")} ${report.scores.pendingRevision === 1 ? "has" : "have"} late monitoring data that will be recorded as a revision within the hour.`,
    );
  }

  if (!ledger.available) {
    return {
      ...base,
      state: tampered ? "tampered" : "ledger_unavailable",
      headline: tampered ? "Tampering detected in the database" : "Ledger not reachable",
      details: [
        ...details,
        tampered
          ? "The Health Authority's copy of the ledger could not be reached to compare."
          : "The database chain is intact, but the Health Authority's copy of the ledger could not be reached to compare. Try again later.",
        ...(tampered ? [] : notes),
      ],
    };
  }

  const dbHash = new Map(report.hashes.map((h) => [h.seq, h.hash]));
  const checked = ledger.checkpoints.map((c) => {
    const stored = dbHash.get(c.seq);
    const matches = stored === c.eventHash;
    if (!matches) {
      tampered = true;
      details.push(
        stored === undefined
          ? `Record ${c.seq}, anchored on ${c.anchoredAt.slice(0, 10)}, is missing from the database.`
          : `Record ${c.seq} was changed after it was anchored on ${c.anchoredAt.slice(0, 10)}.`,
      );
    }
    return { seq: c.seq, matches, anchoredAt: c.anchoredAt, txId: c.txId };
  });

  if (tampered) {
    return { ...base, checkedCheckpoints: checked, state: "tampered", headline: "Tampering detected", details };
  }
  if (checked.length === 0) {
    return {
      ...base,
      state: "not_anchored",
      headline: "Not anchored yet",
      details: [
        `The database chain of ${plural(report.records, "record")} is intact. The records have not been anchored on the ledger yet; the anchoring service does this every few minutes.`,
        ...notes,
      ],
    };
  }

  const latest = checked[checked.length - 1];
  const covered = latest.seq;
  return {
    ...base,
    checkedCheckpoints: checked,
    state: "verified",
    headline: "Verified on the blockchain",
    details: [
      `All ${plural(covered, "record")} up to the latest anchor match the Health Authority's copy of the ledger (${plural(checked.length, "checkpoint")} checked).`,
      report.pending > 0
        ? `${plural(report.pending, "newer record")} ${report.pending === 1 ? "is" : "are"} waiting to be anchored.`
        : "Every record is anchored.",
      ...notes,
    ],
  };
}

// ---------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------

export const PILLAR_LABELS: Record<string, string> = {
  personal: "Personal hygiene",
  food_prep: "Food preparation",
  environmental: "Environment",
};

export const SOURCE_LABELS: Record<string, string> = { ai: "Camera (AI)", sensor: "Sensor", system: "System" };

export function gradeTone(grade: Grade | null): "green" | "amber" | "red" | "slate" {
  if (grade === "A" || grade === "B") return "green";
  if (grade === "C") return "amber";
  if (grade === "D") return "red";
  return "slate";
}

/** The timeline's ledger column: open (today), not monitored, or the day's record on the chain. */
export function dayLedgerLabel(d: Pick<DailyScore, "ledgerStatus" | "ledgerBlock" | "revisions" | "samples">): string {
  if (d.ledgerStatus === null) return d.samples > 0 ? "Not closed yet" : "—";
  const label = anchorLabel(d.ledgerStatus, d.ledgerBlock);
  return d.revisions > 1 ? `${label} · revised` : label;
}

export function anchorLabel(status: AnchorStatus, block: number | null): string {
  if (status === "verified") return block === null ? "On blockchain" : `Block #${block}`;
  if (status === "failed") return "Not anchored";
  return "Anchoring…";
}

/** "12 Nov 2026" from YYYY-MM-DD, without time-zone shifts. */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
