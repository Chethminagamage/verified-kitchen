import Link from "next/link";
import { ArrowLeft, CircleCheck, ClipboardPlus, Eye, Link2 } from "lucide-react";

import { Card, PageHeader, Pill, StatTile } from "@/modules/admin/view/components/ui";
import { buttonClass } from "@/shared/components/form/button-styles";
import { formatDateTime } from "@/shared/utils/time";

import {
  anchorLabel,
  formatDay,
  gradeTone,
  PILLAR_LABELS,
  SOURCE_LABELS,
  TIMELINE_DAYS,
  type AnchorStatus,
  type DailyScore,
  type Inspection,
  type InspectorKitchen,
  type InspectorViolation,
  type TimelineDays,
} from "../model/inspector.model";

import HygieneTimeline from "./components/HygieneTimeline";
import VerifyPanel from "./components/VerifyPanel";

const SEVERITY_TONE = { critical: "red", high: "red", medium: "amber", low: "slate" } as const;

function AnchorBadge({ status, block }: { status: AnchorStatus; block: number | null }) {
  const tone = status === "verified" ? "text-emerald-700" : status === "failed" ? "text-red-700" : "text-slate-500";
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium ${tone}`}>
      <Link2 className="h-3.5 w-3.5" aria-hidden /> {anchorLabel(status, block)}
    </span>
  );
}

function violationStatus(v: InspectorViolation, tz: string) {
  if (v.status === "resolved") return `Resolved ${v.resolvedAt ? formatDateTime(v.resolvedAt, tz) : ""}`;
  if (v.status === "acknowledged") return `Acknowledged ${v.acknowledgedAt ? formatDateTime(v.acknowledgedAt, tz) : ""}`;
  return "Open";
}

interface KitchenViewProps {
  kitchen: InspectorKitchen;
  timeline: DailyScore[];
  violations: InspectorViolation[];
  inspections: Inspection[];
  days: TimelineDays;
  recorded: boolean;
}

/** One kitchen as the inspector sees it: grade, blockchain check, daily progress, violations and inspections. */
export default function KitchenView({ kitchen: k, timeline, violations, inspections, days, recorded }: KitchenViewProps) {
  const tz = k.timezone;
  const open = violations.filter((v) => v.status !== "resolved").length;
  const last30 = timeline.slice(-30).reduce((n, d) => n + d.violations, 0);

  return (
    <div>
      <Link href="/inspector" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" aria-hidden /> My kitchens
      </Link>
      <PageHeader
        eyebrow={[k.code, k.location].filter(Boolean).join(" · ")}
        title={k.name}
        description={
          <>
            Food business licence:{" "}
            {k.licenceNumber ? <span className="font-mono text-slate-700">{k.licenceNumber}</span> : <span className="text-amber-700">not recorded</span>}
            {k.contactPhone && <> · Contact {k.contactPhone}</>}
          </>
        }
        actions={
          <Link href={`/inspector/kitchens/${k.id}/inspect`} className={buttonClass("primary")}>
            <ClipboardPlus className="h-4 w-4" aria-hidden /> Record inspection
          </Link>
        }
      />

      {recorded && (
        <p role="status" className="mb-6 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Inspection recorded. It is now part of the kitchen&apos;s audit chain and is anchored on the blockchain within a few minutes.
        </p>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Public grade"
          value={k.grade ?? "—"}
          hint={k.grade && k.rating !== null ? `Score ${Math.round(k.rating)}/100 in the app` : k.isPublic ? "No grade yet" : "Not listed in the app"}
        />
        <StatTile label="Open violations" value={open} tone={open > 0 ? "red" : "slate"} hint="Not yet resolved by the kitchen" />
        <StatTile label="Violations (30 days)" value={last30} />
        <StatTile
          label="Monitoring"
          value={k.devices === 0 ? "—" : `${k.devicesReporting}/${k.devices}`}
          hint={
            k.devices === 0
              ? "No devices registered"
              : `devices reporting${k.lastScoreAt ? ` · last score ${formatDateTime(k.lastScoreAt, tz)}` : ""}`
          }
          tone={k.devices > 0 && k.devicesReporting < k.devices ? "amber" : "slate"}
        />
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card
          title="Hygiene progress"
          description={`Daily averages of the monitored hygiene score, last ${days} days (kitchen time).`}
          actions={
            <div className="flex rounded-lg border border-slate-200 p-0.5 text-sm" role="group" aria-label="Period">
              {TIMELINE_DAYS.map((d) => (
                <Link
                  key={d}
                  href={`/inspector/kitchens/${k.id}${d === 30 ? "" : `?days=${d}`}`}
                  aria-current={d === days ? "page" : undefined}
                  className={`rounded-md px-3 py-1 ${d === days ? "bg-accent-50 font-medium text-accent-800" : "text-slate-600 hover:text-slate-900"}`}
                >
                  {d} days
                </Link>
              ))}
            </div>
          }
        >
          <HygieneTimeline data={timeline} />
        </Card>

        <Card title="Blockchain verification">
          <VerifyPanel kitchenId={k.id} timeZone={tz} />
        </Card>
      </div>

      <Card title="Violations" description="Detected by the kitchen's camera and sensors, newest first, with what the kitchen did about them." className="mt-6">
        {violations.length === 0 ? (
          <p className="text-sm text-slate-500">No violations have been recorded for this kitchen.</p>
        ) : (
          <div className="-mx-6 overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="border-y border-slate-100 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-6 py-2.5 font-medium">When</th>
                  <th className="px-3 py-2.5 font-medium">Violation</th>
                  <th className="px-3 py-2.5 font-medium">Severity</th>
                  <th className="px-3 py-2.5 font-medium">Kitchen&apos;s response</th>
                  <th className="px-6 py-2.5 font-medium">Record</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {violations.map((v) => (
                  <tr key={v.id}>
                    <td className="whitespace-nowrap px-6 py-3 text-slate-700">{formatDateTime(v.occurredAt, tz)}</td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-slate-900">{v.title}</p>
                      <p className="text-xs text-slate-500">
                        {PILLAR_LABELS[v.pillar] ?? v.pillar} · {SOURCE_LABELS[v.source] ?? v.source}
                        {v.sensorValue !== null && ` · ${v.sensorValue}${v.sensorUnit ? ` ${v.sensorUnit}` : ""}`}
                        {v.aiConfidence !== null && ` · ${Math.round(v.aiConfidence * 100)}% confidence`}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <Pill tone={SEVERITY_TONE[v.severity]}>{v.severity}</Pill>
                    </td>
                    <td className={`px-3 py-3 text-xs ${v.status === "active" ? "font-medium text-red-700" : "text-slate-600"}`}>
                      {violationStatus(v, tz)}
                    </td>
                    <td className="px-6 py-3">
                      <AnchorBadge status={v.anchorStatus} block={v.fabricBlock} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Inspections" description="Official inspections by Public Health Inspectors. They cannot be changed or deleted." className="mt-6">
        {inspections.length === 0 ? (
          <p className="text-sm text-slate-500">No inspection has been recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {inspections.map((i) => (
              <li key={i.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="font-semibold text-slate-900">{formatDay(i.inspectedOn)}</p>
                  <Pill tone={gradeTone(i.grade)}>Grade {i.grade}</Pill>
                  <span className="text-sm tabular-nums text-slate-600">{i.score}/100</span>
                  <span className="text-sm text-slate-500">by {i.inspectorName}</span>
                  <span className="ml-auto">
                    <AnchorBadge status={i.anchorStatus} block={i.fabricBlock} />
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{i.findings}</p>
                {i.actionsRequired && (
                  <p className="mt-2 whitespace-pre-line text-sm text-slate-700">
                    <span className="font-medium text-slate-900">Actions required: </span>
                    {i.actionsRequired}
                  </p>
                )}
                {i.followUpOn && <p className="mt-1 text-xs text-slate-500">Follow-up inspection on {formatDay(i.followUpOn)}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="mt-6 flex items-center gap-2 text-xs text-slate-500">
        <Eye className="h-3.5 w-3.5" aria-hidden />
        Your visits, verifications and inspections are recorded in this kitchen&apos;s access log, which its operator can see.
      </p>
    </div>
  );
}
