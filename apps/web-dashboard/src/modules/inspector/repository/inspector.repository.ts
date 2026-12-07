import "server-only";

import { createClient } from "@/infrastructure/supabase/server";

import type {
  AnchorStatus,
  ChainReport,
  DailyScore,
  Grade,
  Inspection,
  InspectionInput,
  InspectorKitchen,
  InspectorKitchenSummary,
  InspectorViolation,
} from "../model/inspector.model";

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const grade = (v: unknown): Grade | null => (v === "A" || v === "B" || v === "C" || v === "D" ? v : null);
const anchor = (v: unknown): AnchorStatus => (v === "verified" || v === "pending" || v === "failed" ? v : null);

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** inspector_verify_chain's "scores": closed days whose figures no longer match the chain. */
function scoresReport(v: unknown): ChainReport["scores"] {
  const r = obj(v);
  return {
    locked: Number(r.locked ?? 0),
    revised: Number(r.revised ?? 0),
    pendingRevision: Number(r.pending_revision ?? 0),
    changed: list(r.changed).map((c) => {
      const row = obj(c);
      return { day: String(row.day), recorded: num(obj(row.recorded).overall), now: row.now === null ? null : num(obj(row.now).overall) };
    }),
  };
}

/** inspector_verify_chain's "grades": the grade history and published grade against the chain. */
function gradesReport(v: unknown): ChainReport["grades"] {
  const r = obj(v);
  return {
    changes: Number(r.changes ?? 0),
    problems: list(r.problems).map((p) => {
      const row = obj(p);
      return { changedAt: typeof row.changed_at === "string" ? row.changed_at : null, problem: String(row.problem) };
    }),
    currentMatches: typeof r.current_matches === "boolean" ? r.current_matches : null,
  };
}

export class InspectorAccessError extends Error {}

/**
 * The inspector_* database functions, called with the inspector's own
 * session: the database checks the role and the kitchen assignment itself.
 */
export class InspectorRepository {
  private async call<T>(fn: () => PromiseLike<{ data: T | null; error: { message: string; code?: string } | null }>, what: string) {
    const { data, error } = await fn();
    if (error) {
      if (error.code === "42501") throw new InspectorAccessError(error.message);
      throw new Error(`Could not load ${what}: ${error.message}`);
    }
    return data as T;
  }

  async kitchens(): Promise<InspectorKitchenSummary[]> {
    const supabase = await createClient();
    const rows = await this.call(() => supabase.rpc("inspector_kitchens"), "your kitchens");
    return (rows ?? []).map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      location: r.location,
      licenceNumber: r.licence_number,
      isPublic: r.is_public,
      ratingStatus: r.rating_status,
      grade: grade(r.grade),
      rating: num(r.rating),
      lastScoreAt: r.last_score_at,
      openViolations: Number(r.open_violations),
      violations30d: Number(r.violations_30d),
      lastInspectedOn: r.last_inspected_on,
      lastInspectionGrade: grade(r.last_inspection_grade),
      followUpOn: r.follow_up_on,
      auditRecords: Number(r.audit_records),
      auditPending: Number(r.audit_pending),
    }));
  }

  /** Also records the visit in the inspector access log (once per 30 minutes). */
  async kitchen(id: string): Promise<InspectorKitchen | null> {
    const supabase = await createClient();
    const k = (await this.call(() => supabase.rpc("inspector_kitchen", { p_kitchen: id }), "the kitchen")) as Record<string, unknown> | null;
    if (!k) return null;
    return {
      id: String(k.id),
      code: String(k.code),
      name: String(k.name),
      location: (k.location as string | null) ?? null,
      timezone: String(k.timezone ?? "Asia/Colombo"),
      licenceNumber: (k.licence_number as string | null) ?? null,
      contactPhone: (k.contact_phone as string | null) ?? null,
      isPublic: Boolean(k.is_public),
      ratingStatus: (k.rating_status as string | null) ?? null,
      grade: grade(k.grade),
      rating: num(k.rating),
      coverage: num(k.coverage),
      lastScoreAt: (k.last_score_at as string | null) ?? null,
      devices: Number(k.devices ?? 0),
      devicesReporting: Number(k.devices_reporting ?? 0),
    };
  }

  async dailyScores(id: string, days: number): Promise<DailyScore[]> {
    const supabase = await createClient();
    const rows = await this.call(() => supabase.rpc("inspector_daily_scores", { p_kitchen: id, p_days: days }), "the hygiene timeline");
    return (rows ?? []).map((r) => ({
      day: r.day,
      overall: num(r.overall_score),
      personal: num(r.personal_score),
      foodPrep: num(r.food_prep_score),
      environmental: num(r.environmental_score),
      samples: Number(r.samples),
      violations: Number(r.violations),
      ledgerStatus: anchor(r.ledger_status),
      ledgerBlock: num(r.ledger_block),
      revisions: Number(r.revisions ?? 0),
    }));
  }

  async violations(id: string): Promise<InspectorViolation[]> {
    const supabase = await createClient();
    const rows = await this.call(() => supabase.rpc("inspector_violations", { p_kitchen: id, p_limit: 200 }), "violations");
    return (rows ?? []).map((r) => ({
      id: r.id,
      occurredAt: r.occurred_at,
      pillar: r.pillar,
      source: r.source,
      title: r.title,
      severity: r.severity as InspectorViolation["severity"],
      status: r.status as InspectorViolation["status"],
      sensorValue: num(r.sensor_value),
      sensorUnit: r.sensor_unit,
      aiConfidence: num(r.ai_confidence),
      acknowledgedAt: r.acknowledged_at,
      resolvedAt: r.resolved_at,
      chainSeq: num(r.chain_seq),
      anchorStatus: anchor(r.anchor_status),
      fabricBlock: num(r.fabric_block),
    }));
  }

  async inspections(id: string): Promise<Inspection[]> {
    const supabase = await createClient();
    const rows = await this.call(() => supabase.rpc("inspector_inspections", { p_kitchen: id }), "inspections");
    return (rows ?? []).map((r) => ({
      id: r.id,
      inspectedOn: r.inspected_on,
      score: Number(r.score),
      grade: grade(r.grade) ?? "D",
      findings: r.findings,
      actionsRequired: r.actions_required,
      followUpOn: r.follow_up_on,
      inspectorName: r.inspector_name,
      createdAt: r.created_at,
      chainSeq: num(r.chain_seq),
      anchorStatus: anchor(r.anchor_status),
      fabricBlock: num(r.fabric_block),
    }));
  }

  async recordInspection(kitchenId: string, input: InspectionInput): Promise<string> {
    const supabase = await createClient();
    return this.call(
      () =>
        supabase.rpc("inspector_record_inspection", {
          p_kitchen: kitchenId,
          p_inspected_on: input.inspectedOn,
          p_score: input.score,
          p_grade: input.grade,
          p_findings: input.findings,
          p_actions_required: input.actionsRequired,
          p_follow_up_on: input.followUpOn,
        }),
      "the inspection",
    );
  }

  /** Also records the verification in the inspector access log. */
  async chainReport(id: string, seqs: number[]): Promise<ChainReport> {
    const supabase = await createClient();
    const r = (await this.call(() => supabase.rpc("inspector_verify_chain", { p_kitchen: id, p_seqs: seqs }), "the audit chain")) as Record<
      string,
      unknown
    >;
    return {
      records: Number(r.records ?? 0),
      chainOk: Boolean(r.chain_ok),
      firstBadSeq: num(r.first_bad_seq),
      reason: (r.reason as string | null) ?? null,
      anchored: Number(r.anchored ?? 0),
      pending: Number(r.pending ?? 0),
      failed: Number(r.failed ?? 0),
      lastAnchoredAt: (r.last_anchored_at as string | null) ?? null,
      lastBlock: num(r.last_block),
      hashes: ((r.hashes as { seq: number; hash: string }[] | null) ?? []).map((h) => ({ seq: Number(h.seq), hash: String(h.hash) })),
      scores: scoresReport(r.scores),
      grades: gradesReport(r.grades),
    };
  }
}
