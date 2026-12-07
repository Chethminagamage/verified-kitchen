"use client";

import { LineChart as LineChartIcon } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

import { ChartTooltipCard, SeriesRow } from "@/shared/components/charts/ChartTooltipCard";
import {
  ACTIVE_DOT,
  AXIS_TICK,
  BAR_CURSOR,
  BAR_RADIUS,
  CHART_MARGIN,
  CURSOR,
  GRID_STROKE,
  LINE_WIDTH,
  SERIES_COLORS,
  SINGLE_SERIES_COLOR,
} from "@/shared/components/charts/chart-theme";
import EmptyState from "@/shared/components/ui/EmptyState";

import { dayLedgerLabel, formatDay, type DailyScore } from "../../model/inspector.model";

const VIOLATION_COLOR = "#64748b";
const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const score = (v: number | null) => (v === null ? "No data" : `${v}/100`);

function DayTooltip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  const d = payload?.[0]?.payload as DailyScore | undefined;
  if (!active || !d) return null;
  return (
    <ChartTooltipCard title={formatDay(d.day)}>
      <SeriesRow color={SINGLE_SERIES_COLOR} label="Hygiene score" value={score(d.overall)} />
      <SeriesRow color={SERIES_COLORS.personal} label="Personal hygiene" value={score(d.personal)} />
      <SeriesRow color={SERIES_COLORS.food_prep} label="Food preparation" value={score(d.foodPrep)} />
      <SeriesRow color={SERIES_COLORS.environmental} label="Environment" value={score(d.environmental)} />
      <SeriesRow color={VIOLATION_COLOR} label="Violations" value={d.violations} />
    </ChartTooltipCard>
  );
}

/** A day with no neighbours would be invisible without a dot; only those get one. */
function isolatedDot(data: DailyScore[]) {
  return function Dot(props: { cx?: number; cy?: number; index?: number }) {
    const { cx, cy, index = 0 } = props;
    const alone = data[index]?.overall !== null && data[index - 1]?.overall == null && data[index + 1]?.overall == null;
    if (!alone || cx === undefined || cy === undefined) return <g key={index} />;
    return <circle key={index} cx={cx} cy={cy} r={4} fill={SINGLE_SERIES_COLOR} stroke="#ffffff" strokeWidth={2} />;
  };
}

/** Daily hygiene score (kitchen-local days) and violations per day, with a table view. */
export default function HygieneTimeline({ data }: { data: DailyScore[] }) {
  const hasScores = data.some((d) => d.overall !== null);
  const hasViolations = data.some((d) => d.violations > 0);

  if (!hasScores && !hasViolations) {
    return (
      <EmptyState icon={LineChartIcon} title="No monitoring data in this period">
        Daily scores appear once the kitchen&apos;s camera and sensors have been running.
      </EmptyState>
    );
  }

  return (
    <div>
      <p className="text-sm font-medium text-slate-900">Daily hygiene score</p>
      <div className="mt-2 h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={CHART_MARGIN}>
            <CartesianGrid vertical={false} stroke={GRID_STROKE} />
            <XAxis dataKey="day" tickFormatter={shortDay} tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={AXIS_TICK} tickLine={false} axisLine={false} width={48} />
            <Tooltip cursor={CURSOR} content={<DayTooltip />} />
            <Line
              type="monotone"
              dataKey="overall"
              name="Hygiene score"
              stroke={SINGLE_SERIES_COLOR}
              strokeWidth={LINE_WIDTH}
              strokeLinecap="round"
              dot={isolatedDot(data)}
              activeDot={ACTIVE_DOT}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <p className="mt-6 text-sm font-medium text-slate-900">Violations per day</p>
      <div className="mt-2 h-28 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={CHART_MARGIN}>
            <CartesianGrid vertical={false} stroke={GRID_STROKE} />
            <XAxis dataKey="day" tickFormatter={shortDay} tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} width={48} />
            <Tooltip cursor={BAR_CURSOR} content={<DayTooltip />} />
            <Bar dataKey="violations" name="Violations" fill={VIOLATION_COLOR} radius={BAR_RADIUS} maxBarSize={14} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-slate-500 hover:text-slate-700">Show daily table</summary>
        <div className="mt-3 max-h-80 overflow-auto">
          <table className="w-full min-w-[44rem] text-left text-xs">
            <thead className="sticky top-0 bg-white text-slate-500">
              <tr>
                <th className="py-1.5 pr-4 font-medium">Day</th>
                <th className="py-1.5 pr-4 text-right font-medium">Overall</th>
                <th className="py-1.5 pr-4 text-right font-medium">Personal</th>
                <th className="py-1.5 pr-4 text-right font-medium">Food prep</th>
                <th className="py-1.5 pr-4 text-right font-medium">Environment</th>
                <th className="py-1.5 pr-4 text-right font-medium">Violations</th>
                <th className="py-1.5 font-medium" title="Each day's figures are recorded on the audit chain once the day is over">
                  Blockchain
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums text-slate-700">
              {[...data].reverse().map((d) => (
                <tr key={d.day}>
                  <td className="py-1.5 pr-4">{formatDay(d.day)}</td>
                  <td className="py-1.5 pr-4 text-right font-medium">{d.overall ?? "—"}</td>
                  <td className="py-1.5 pr-4 text-right">{d.personal ?? "—"}</td>
                  <td className="py-1.5 pr-4 text-right">{d.foodPrep ?? "—"}</td>
                  <td className="py-1.5 pr-4 text-right">{d.environmental ?? "—"}</td>
                  <td className="py-1.5 pr-4 text-right">{d.violations}</td>
                  <td className={d.ledgerStatus === "verified" ? "py-1.5 text-emerald-700" : "py-1.5 text-slate-500"}>{dayLedgerLabel(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
