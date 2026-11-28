import { ClipboardCheck, Eye } from "lucide-react";

import { Panel, PanelHeader } from "@/shared/components/ui/Panel";
import { formatDateTime } from "@/shared/utils/time";

import { INSPECTOR_ACTION_LABELS, type InspectorActivity } from "../../model/audit.model";

const day = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Official inspections of this kitchen and every time an inspector opened its records. */
export default function InspectorActivityPanel({ data, timezone }: { data: InspectorActivity; timezone: string }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel>
        <PanelHeader
          icon={ClipboardCheck}
          tone="info"
          title="Health inspections"
          description="Official inspections recorded by Public Health Inspectors. They are part of the audit trail and cannot be changed."
        />
        {data.inspections.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No inspection has been recorded yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {data.inspections.map((i) => (
              <li key={i.id} className="py-3 first:pt-0">
                <p className="text-sm text-slate-900">
                  <span className="font-semibold">Grade {i.grade}</span> · {i.score}/100 · {day(i.inspectedOn)}
                  <span className="text-slate-500"> · {i.inspectorName}</span>
                </p>
                {i.actionsRequired && <p className="mt-1 text-sm text-slate-700">Actions required: {i.actionsRequired}</p>}
                {i.followUpOn && <p className="mt-0.5 text-xs text-slate-500">Follow-up inspection on {day(i.followUpOn)}</p>}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel>
        <PanelHeader
          icon={Eye}
          title="Inspector access"
          description="Every time a Public Health Inspector opened your kitchen's records, verified them or recorded an inspection."
        />
        {data.access.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No inspector has opened your records yet.</p>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {data.access.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="text-slate-700">
                  <span className="font-medium text-slate-900">{a.inspectorName}</span> {INSPECTOR_ACTION_LABELS[a.action] ?? a.action}
                </span>
                <span className="text-xs text-slate-500">{formatDateTime(a.createdAt, timezone)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
