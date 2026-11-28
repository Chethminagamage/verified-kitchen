import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { EmptyState, PageHeader, Pill } from "@/modules/admin/view/components/ui";

import { formatDay, gradeTone, type InspectorKitchenSummary } from "../model/inspector.model";

/** The kitchens assigned to the signed-in inspector. */
export default function KitchensListView({ kitchens, today }: { kitchens: InspectorKitchenSummary[]; today: string }) {
  return (
    <div>
      <PageHeader
        eyebrow="Public health inspection"
        title="My kitchens"
        description="Kitchens assigned to you. Opening a kitchen is recorded in its access log, which the kitchen's operator can see."
      />

      {kitchens.length === 0 ? (
        <EmptyState>
          No kitchens are assigned to you yet. Ask the Verified Kitchen administrator to assign the kitchens in your area.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3">Kitchen</th>
                <th className="px-5 py-3">Licence</th>
                <th className="px-5 py-3">Public grade</th>
                <th className="px-5 py-3">Open violations</th>
                <th className="px-5 py-3">Last inspection</th>
                <th className="px-5 py-3">Blockchain</th>
                <th className="px-5 py-3" aria-label="Open" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {kitchens.map((k) => {
                const followUpDue = k.followUpOn !== null && k.followUpOn <= today;
                return (
                  <tr key={k.id} className="group hover:bg-slate-50">
                    <td className="px-5 py-4">
                      <Link href={`/inspector/kitchens/${k.id}`} className="font-medium text-slate-900 group-hover:text-accent-700">
                        {k.name}
                      </Link>
                      <p className="text-xs text-slate-500">{[k.code, k.location].filter(Boolean).join(" · ")}</p>
                    </td>
                    <td className="px-5 py-4 font-mono text-xs text-slate-700">
                      {k.licenceNumber ?? <span className="font-sans text-amber-700">Not recorded</span>}
                    </td>
                    <td className="px-5 py-4">
                      {k.grade ? (
                        <Pill tone={gradeTone(k.grade)}>
                          {k.grade}
                          {k.rating !== null && <span className="font-normal"> · {Math.round(k.rating)}</span>}
                        </Pill>
                      ) : (
                        <span className="text-xs text-slate-500">{k.isPublic ? "No grade yet" : "Not in the app"}</span>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <span className={`font-semibold tabular-nums ${k.openViolations > 0 ? "text-red-700" : "text-slate-900"}`}>
                        {k.openViolations}
                      </span>
                      <span className="ml-1 text-xs text-slate-500">· {k.violations30d} in 30 days</span>
                    </td>
                    <td className="px-5 py-4">
                      {k.lastInspectedOn ? (
                        <>
                          <span className="text-slate-900">{formatDay(k.lastInspectedOn)}</span>
                          {k.lastInspectionGrade && <span className="ml-1.5 text-xs font-semibold text-slate-600">Grade {k.lastInspectionGrade}</span>}
                          {k.followUpOn && (
                            <p className={`text-xs ${followUpDue ? "font-medium text-red-700" : "text-slate-500"}`}>
                              Follow-up {followUpDue ? "due" : "on"} {formatDay(k.followUpOn)}
                            </p>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-slate-500">Never inspected</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-xs text-slate-600">
                      {k.auditRecords === 0
                        ? "No records yet"
                        : k.auditPending === 0
                          ? `${k.auditRecords} records anchored`
                          : `${k.auditRecords - k.auditPending} of ${k.auditRecords} anchored`}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Link href={`/inspector/kitchens/${k.id}`} aria-label={`Open ${k.name}`}>
                        <ArrowRight className="ml-auto h-4 w-4 text-slate-300 group-hover:text-accent-600" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
