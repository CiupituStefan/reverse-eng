"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDayShort, formatDuration, formatNumber } from "@/lib/format";

const axis = { fontSize: 11, fill: "var(--muted)" };

const tooltipStyle = {
  contentStyle: {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    fontSize: 12,
    color: "var(--text)",
  },
  labelStyle: { color: "var(--muted)" },
  cursor: { fill: "var(--surface-2)" },
};

export function EventsByDayChart({ data }: { data: { date: string; count: number }[] }) {
  return (
    <div className="h-56 w-full" role="img" aria-label="Evenimente pe zi, ultimele 14 zile">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="date" tickFormatter={formatDayShort} tick={axis} tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} width={48} />
          <Tooltip
            {...tooltipStyle}
            labelFormatter={(l) => formatDayShort(String(l))}
            formatter={(v) => [formatNumber(Number(v)), "Evenimente"]}
          />
          <Bar dataKey="count" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function UsageByDayChart({ data }: { data: { date: string; totalSec: number }[] }) {
  const rows = data.map((d) => ({ ...d, minutes: Math.round(d.totalSec / 60) }));
  return (
    <div className="h-56 w-full" role="img" aria-label="Timp de utilizare pe zi">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="date" tickFormatter={formatDayShort} tick={axis} tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={48} unit=" m" />
          <Tooltip
            {...tooltipStyle}
            labelFormatter={(l) => formatDayShort(String(l))}
            formatter={(_v, _n, item) => [formatDuration((item.payload as { totalSec: number }).totalSec), "Utilizare"]}
          />
          <Bar dataKey="minutes" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function UsageByAppChart({ data }: { data: { label: string; totalSec: number }[] }) {
  const rows = data.slice(0, 10).map((d) => ({ ...d, minutes: Math.round(d.totalSec / 60) }));
  return (
    <div className="w-full" style={{ height: Math.max(120, rows.length * 34 + 20) }} role="img" aria-label="Top aplicații după timp de utilizare">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
          <XAxis type="number" tick={axis} tickLine={false} axisLine={false} unit=" m" />
          <YAxis type="category" dataKey="label" tick={axis} tickLine={false} axisLine={false} width={120} />
          <Tooltip
            {...tooltipStyle}
            formatter={(_v, _n, item) => [formatDuration((item.payload as { totalSec: number }).totalSec), "Utilizare"]}
          />
          <Bar dataKey="minutes" fill="var(--chart-1)" radius={[0, 4, 4, 0]} maxBarSize={20} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
