"use client";

import { useActionState } from "react";
import Link from "next/link";
import { CircleAlert, Lock } from "lucide-react";

import { describedBy, Field, inputClass } from "@/shared/components/form/Field";
import SubmitButton from "@/shared/components/form/SubmitButton";
import { buttonClass } from "@/shared/components/form/button-styles";

import { recordInspectionAction, type InspectionFormState } from "../../controller/inspector.actions";
import { GRADES } from "../../model/inspector.model";

interface InspectionFormProps {
  kitchenId: string;
  timeZone: string;
  /** Kitchen-local date, YYYY-MM-DD. */
  today: string;
  minDate: string;
}

/** Records an official inspection. Saved inspections are permanent. */
export default function InspectionForm({ kitchenId, timeZone, today, minDate }: InspectionFormProps) {
  const [state, formAction] = useActionState<InspectionFormState, FormData>(
    recordInspectionAction.bind(null, kitchenId, timeZone),
    null,
  );
  const e = state?.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <p className="flex items-start gap-2 rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-sm text-accent-800">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        Once saved, an inspection cannot be changed or deleted by anyone. It is added to the kitchen&apos;s audit chain and anchored on the
        blockchain. To correct a mistake, record a new inspection.
      </p>

      {state?.message && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {state.message}
        </p>
      )}

      <div className="grid gap-5 sm:grid-cols-3">
        <Field id="inspected_on" label="Inspection date" error={e.inspectedOn}>
          <input id="inspected_on" name="inspected_on" type="date" defaultValue={today} min={minDate} max={today} required
            className={inputClass(e.inspectedOn)} {...describedBy("inspected_on", e.inspectedOn)} />
        </Field>
        <Field id="score" label="Score (0–100)" error={e.score} hint="Total marks on the inspection form">
          <input id="score" name="score" type="number" inputMode="numeric" min={0} max={100} step={1} required
            className={inputClass(e.score)} {...describedBy("score", e.score, "Total marks on the inspection form")} />
        </Field>
        <Field id="grade" label="Grade" error={e.grade}>
          <select id="grade" name="grade" required defaultValue="" className={inputClass(e.grade)} {...describedBy("grade", e.grade)}>
            <option value="" disabled>
              Choose…
            </option>
            {GRADES.map((g) => (
              <option key={g} value={g}>
                Grade {g}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field id="findings" label="Findings" error={e.findings} hint="What you observed: premises, food handling, storage, staff hygiene, records.">
        <textarea id="findings" name="findings" rows={6} maxLength={4000} required
          className={inputClass(e.findings, "py-2.5")}
          {...describedBy("findings", e.findings, "What you observed: premises, food handling, storage, staff hygiene, records.")} />
      </Field>

      <Field id="actions_required" label="Actions required (optional)" error={e.actionsRequired} hint="What the kitchen must correct, and by when.">
        <textarea id="actions_required" name="actions_required" rows={3} maxLength={4000}
          className={inputClass(e.actionsRequired, "py-2.5")}
          {...describedBy("actions_required", e.actionsRequired, "What the kitchen must correct, and by when.")} />
      </Field>

      <Field id="follow_up_on" label="Follow-up inspection (optional)" error={e.followUpOn} className="sm:max-w-xs">
        <input id="follow_up_on" name="follow_up_on" type="date" min={today}
          className={inputClass(e.followUpOn)} {...describedBy("follow_up_on", e.followUpOn)} />
      </Field>

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
        <SubmitButton pendingText="Saving…">Save inspection</SubmitButton>
        <Link href={`/inspector/kitchens/${kitchenId}`} className={buttonClass("outline")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
