"use client";

import { useActionState } from "react";
import { CircleAlert, LoaderCircle, ShieldAlert, ShieldCheck, ShieldQuestion } from "lucide-react";

import { buttonClass } from "@/shared/components/form/button-styles";

import { verifyChainAction, type VerifyState } from "../../controller/inspector.actions";
import type { VerificationState } from "../../model/inspector.model";

const LOOK: Record<VerificationState, { icon: typeof ShieldCheck; box: string; title: string }> = {
  verified: { icon: ShieldCheck, box: "border-emerald-200 bg-emerald-50", title: "text-emerald-800" },
  tampered: { icon: ShieldAlert, box: "border-red-200 bg-red-50", title: "text-red-800" },
  not_anchored: { icon: ShieldQuestion, box: "border-amber-200 bg-amber-50", title: "text-amber-900" },
  ledger_unavailable: { icon: ShieldQuestion, box: "border-amber-200 bg-amber-50", title: "text-amber-900" },
  empty: { icon: ShieldQuestion, box: "border-slate-200 bg-slate-50", title: "text-slate-800" },
};

const fmt = (iso: string | null, timeZone: string) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";

/**
 * "Verify on the blockchain": recomputes the kitchen's audit hash chain in
 * the database and compares it with the Health Authority's copy of the ledger.
 */
export default function VerifyPanel({ kitchenId, timeZone }: { kitchenId: string; timeZone: string }) {
  const [state, action, pending] = useActionState<VerifyState, FormData>(
    () => verifyChainAction(kitchenId),
    null,
  );

  return (
    <div>
      <p className="text-sm leading-6 text-slate-600">
        Every violation, status change, inspection, grade change and closed day&apos;s hygiene score is written into the kitchen&apos;s
        tamper-evident audit chain, and the chain is anchored on a blockchain ledger that the Health Authority holds its own copy of.
        Verifying checks that no record was changed, removed or re-ordered since it was recorded, by anyone, including the platform,
        and that the scores and grade shown today still match what was recorded.
      </p>

      <form action={action} className="mt-4">
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ShieldCheck className="h-4 w-4" aria-hidden />}
          {pending ? "Verifying…" : state ? "Verify again" : "Verify on the blockchain"}
        </button>
      </form>

      <div aria-live="polite">
        {state && !state.ok && (
          <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {state.message}
          </p>
        )}

        {state?.ok && (() => {
          const v = state.verification;
          const look = LOOK[v.state];
          const Icon = look.icon;
          const r = v.report;
          return (
            <div className={`mt-4 rounded-xl border p-4 ${look.box}`}>
              <p className={`flex items-center gap-2 font-semibold ${look.title}`}>
                <Icon className="h-5 w-5 shrink-0" aria-hidden /> {v.headline}
              </p>
              <ul className="mt-2 space-y-1 text-sm text-slate-700">
                {v.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Audit records</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{r.records}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Anchored</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">
                    {r.anchored}
                    {r.pending > 0 && <span className="font-normal text-slate-500"> · {r.pending} waiting</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Last anchored</dt>
                  <dd className="text-slate-900">{fmt(r.lastAnchoredAt, timeZone)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Latest block</dt>
                  <dd className="font-mono text-slate-900">{r.lastBlock === null ? "—" : `#${r.lastBlock}`}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Days recorded</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">
                    {r.scores.locked}
                    {r.scores.revised > 0 && <span className="font-normal text-slate-500"> · {r.scores.revised} revised</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Grade changes recorded</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{r.grades.changes}</dd>
                </div>
              </dl>
              {v.checkedCheckpoints.length > 0 && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer text-slate-600 hover:text-slate-900">
                    Checkpoints compared ({v.checkedCheckpoints.length})
                  </summary>
                  <ul className="mt-2 max-h-56 space-y-1 overflow-auto text-xs">
                    {v.checkedCheckpoints.map((c) => (
                      <li key={c.seq} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span className={c.matches ? "font-semibold text-emerald-700" : "font-semibold text-red-700"}>
                          {c.matches ? "Match" : "MISMATCH"}
                        </span>
                        <span className="text-slate-700">Record {c.seq}</span>
                        <span className="text-slate-500">{fmt(c.anchoredAt, timeZone)}</span>
                        <span className="font-mono text-slate-400" title={c.txId}>
                          tx {c.txId.slice(0, 16)}…
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <p className="mt-3 text-xs text-slate-500">Checked {fmt(state.checkedAt, timeZone)} against the Health Authority&apos;s ledger.</p>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
