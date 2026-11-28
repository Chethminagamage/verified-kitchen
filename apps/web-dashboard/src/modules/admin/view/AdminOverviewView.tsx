import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Plus, Radio, ShieldAlert, ShieldCheck, UserPlus } from "lucide-react";

import ActivityList from "@/modules/admin-activity/view/ActivityList";
import { displayName } from "@/modules/admin-accounts/model/accounts.model";
import { PLATFORM_TIMEZONE } from "@/modules/admin/model/admin.model";
import {
  GRADE_BUCKETS,
  monitoringState,
  ratingChangeDirection,
  ratingChangeLabel,
} from "@/modules/admin/model/overview.model";
import type { AdminOverview } from "@/modules/admin/service/overview.service";
import { buttonClass } from "@/shared/components/form/button-styles";
import { formatLkr } from "@/shared/utils/money";
import { formatDateTime } from "@/shared/utils/time";

import KitchenAvatar from "./components/KitchenAvatar";
import { Card, PageHeader, Pill, StatTile } from "./components/ui";

const BAR_TONES: Record<(typeof GRADE_BUCKETS)[number]["tone"], string> = {
  positive: "bg-emerald-500",
  good: "bg-lime-500",
  warning: "bg-amber-500",
  critical: "bg-red-500",
  neutral: "bg-slate-300",
};

const linkClass = "text-sm font-medium text-accent-700 hover:underline";

export default function AdminOverviewView({ data }: { data: AdminOverview }) {
  const now = new Date(data.generatedAt);
  const p = data.platform;
  const graded = GRADE_BUCKETS.reduce((n, b) => n + p.grades[b.key], 0);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Platform"
        title="Overview"
        description="Kitchens, customers and orders on the platform, how hygiene stands across kitchens, and whether monitoring is running."
        actions={
          <>
            <Link href="/admin/kitchens/new" className={buttonClass("primary")}>
              <Plus className="h-4 w-4" aria-hidden /> Add kitchen
            </Link>
            <Link href="/admin/accounts/invite" className={buttonClass("outline")}>
              <UserPlus className="h-4 w-4" aria-hidden /> Invite staff
            </Link>
          </>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Live kitchens"
          value={data.kitchens.live}
          hint={data.kitchens.hidden ? `${data.kitchens.hidden} being set up` : "All kitchens are in the app"}
        />
        <StatTile label="Customers" value={p.customers.total} hint={`${p.customers.new7d} new in the last 7 days`} />
        <StatTile
          label="Orders today"
          value={p.orders.today}
          hint={`${p.orders.last7d} in 7 days · ${p.orders.cancelled7d} cancelled`}
        />
        <StatTile
          label="Hygiene concerns (7 days)"
          value={data.hygieneReports7d}
          hint="Reported by customers"
          tone={data.hygieneReports7d > 0 ? "red" : "slate"}
        />
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card title="Monitoring" description="Each monitored kitchen's sensors and camera, as the scoring service sees them.">
          {data.monitoredKitchens.length === 0 ? (
            <p className="text-sm text-slate-500">No monitored kitchens yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.monitoredKitchens.map((k) => {
                const m = p.monitoring.find((x) => x.kitchenId === k.id);
                const state = monitoringState(m?.lastScoreAt ?? null, now);
                return (
                  <li key={k.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Link href={`/admin/kitchens/${k.id}`} className="flex items-center gap-2.5 truncate text-sm font-medium text-slate-900 hover:text-accent-700">
                        <KitchenAvatar name={k.name} bannerUrl={k.bannerUrl} size={28} /> {k.name}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {k.devicesTotal === 0
                          ? "No devices registered"
                          : `${k.devicesReporting} of ${k.devicesTotal} devices reporting`}
                      </p>
                    </div>
                    <Pill tone={state.live ? "green" : "amber"}>
                      <Radio className="h-3 w-3" aria-hidden /> {state.label}
                    </Pill>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Hygiene grades" description="Public grades of the kitchens customers can order from.">
          {graded === 0 ? (
            <p className="text-sm text-slate-500">No live kitchens yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {GRADE_BUCKETS.map((b) => {
                const n = p.grades[b.key];
                return (
                  <li key={b.key} className="grid grid-cols-[9.5rem_minmax(0,1fr)_2rem] items-center gap-3 text-sm">
                    <span className="text-slate-600">{b.label}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                      <span className={`block h-full rounded-full ${BAR_TONES[b.tone]}`} style={{ width: `${(n / graded) * 100}%` }} />
                    </span>
                    <span className="text-right font-semibold tabular-nums text-slate-900">{n}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Rating changes (7 days)" description="When a kitchen's public grade or verification changed.">
          {p.ratingChanges.length === 0 ? (
            <p className="text-sm text-slate-500">No grade changes this week.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {p.ratingChanges.map((c, i) => {
                const dir = ratingChangeDirection(c);
                const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : ShieldCheck;
                const color = dir === "up" ? "text-emerald-600" : dir === "down" ? "text-red-600" : "text-slate-500";
                return (
                  <li key={`${c.kitchenId}-${c.changedAt}-${i}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <Link href={`/admin/kitchens/${c.kitchenId}`} className="min-w-0 truncate font-medium text-slate-900 hover:text-accent-700">
                      {c.name}
                    </Link>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className={`flex items-center gap-1 font-semibold ${color}`}>
                        <Icon className="h-4 w-4" aria-hidden /> {ratingChangeLabel(c)}
                      </span>
                      <span className="text-xs text-slate-400">{formatDateTime(c.changedAt, PLATFORM_TIMEZONE)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Orders this week">
          <dl className="grid grid-cols-3 gap-4">
            <div>
              <dt className="text-xs text-slate-500">Orders</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums text-slate-950">{p.orders.last7d}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Cancelled</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums text-slate-950">{p.orders.cancelled7d}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Delivered value</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums text-slate-950">{formatLkr(p.orders.deliveredValue7d)}</dd>
            </div>
          </dl>
          <p className="mt-5 text-sm font-medium text-slate-900">Busiest kitchens</p>
          {p.busiest.length === 0 ? (
            <p className="mt-1 text-sm text-slate-500">No orders in the last 7 days.</p>
          ) : (
            <ol className="mt-2 space-y-1.5 text-sm">
              {p.busiest.map((b, i) => (
                <li key={b.kitchenId} className="flex items-center justify-between gap-3">
                  <Link href={`/admin/kitchens/${b.kitchenId}`} className="min-w-0 truncate text-slate-700 hover:text-accent-700">
                    {i + 1}. {b.name}
                  </Link>
                  <span className="shrink-0 tabular-nums text-slate-500">
                    {b.orders} {b.orders === 1 ? "order" : "orders"}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title="Needs attention" description="Kitchens being set up, or whose monitoring is not complete.">
          {data.attention.length === 0 ? (
            <p className="text-sm text-slate-500">All monitored kitchens are reporting.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.attention.map(({ kitchen, reason }) => (
                <li key={kitchen.id}>
                  <Link href={`/admin/kitchens/${kitchen.id}`} className="group flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-900 group-hover:text-accent-700">
                        {kitchen.name}
                      </span>
                      <span className="text-xs text-slate-500">{reason}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-accent-600" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {data.pendingInvites.length > 0 && (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <p className="text-sm font-medium text-slate-900">Invitations not yet accepted</p>
              <ul className="mt-2 space-y-1 text-sm text-slate-600">
                {data.pendingInvites.map((a) => (
                  <li key={a.userId}>
                    {displayName(a)} <span className="text-slate-400">· {a.kitchens.map((k) => k.name).join(", ") || "admin"}</span>
                  </li>
                ))}
              </ul>
              <Link href="/admin/accounts" className={`mt-2 inline-block ${linkClass}`}>
                Send a new link
              </Link>
            </div>
          )}
        </Card>

        <Card title="Latest hygiene concerns" actions={<Link href="/admin/reports" className={linkClass}>All reports</Link>}>
          {data.latestReports.length === 0 ? (
            <p className="text-sm text-slate-500">No hygiene concerns in the last 30 days.</p>
          ) : (
            <ul className="space-y-3">
              {data.latestReports.map((r) => (
                <li key={r.orderId} className="flex items-start gap-3">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-slate-900">
                      {r.kitchenName} <span className="font-mono text-xs font-normal text-slate-400">{r.orderReference}</span>
                    </p>
                    {r.comment && <p className="truncate text-slate-600">“{r.comment}”</p>}
                    <p className="text-xs text-slate-400">{formatDateTime(r.createdAt, PLATFORM_TIMEZONE)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Recent admin activity" className="mt-6" actions={<Link href="/admin/activity" className={linkClass}>Full log</Link>}>
        <ActivityList entries={data.activity} />
      </Card>

      <p className="mt-6 text-xs text-slate-400">
        <Pill tone="slate">Updated {formatDateTime(data.generatedAt, PLATFORM_TIMEZONE)}</Pill>
      </p>
    </div>
  );
}
