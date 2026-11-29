"use client";

import Link from "next/link";
import { activitySummary, formatBattery, formatDateTime, formatRelative } from "@/lib/format";
import { ACTIVITY_LABEL, label, NOTIFICATION_LABEL, PLATFORM_LABEL, SCOPE_LABEL, SEVERITY_LABEL } from "@/lib/labels";
import type { Activity, Battery, ConsentScope, Notification, Platform } from "@/lib/types";
import { IconBattery } from "./icons";
import { Badge, cx } from "./ui";

export function PlatformBadge({ platform }: { platform: Platform }) {
  return <Badge>{label(PLATFORM_LABEL, platform)}</Badge>;
}

export function ScopeBadges({ scopes, max }: { scopes: ConsentScope[] | undefined; max?: number }) {
  const list = scopes ?? [];
  if (list.length === 0) return <span className="text-xs text-muted">—</span>;
  const shown = max ? list.slice(0, max) : list;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((s) => (
        <Badge key={s} tone="accent">
          {label(SCOPE_LABEL, s)}
        </Badge>
      ))}
      {max && list.length > max && <Badge>+{list.length - max}</Badge>}
    </span>
  );
}

export function BatteryInfo({ battery }: { battery: Battery | null | undefined }) {
  if (!battery || battery.level === null || battery.level === undefined) return <span className="text-muted">—</span>;
  const low = battery.level <= 0.15 && !battery.charging;
  return (
    <span className={cx("inline-flex items-center gap-1 tabular-nums", low && "text-danger")}>
      <IconBattery width={16} height={16} />
      {formatBattery(battery.level)}
      {battery.charging && <span className="text-xs text-muted">(se încarcă)</span>}
    </span>
  );
}

export function severityTone(s: string) {
  return s === "CRITICAL" ? "danger" : s === "WARNING" ? "warning" : "neutral";
}

export function isUnread(n: Notification) {
  return n.read === false || (n.read === undefined && !n.readAt);
}

export function NotificationItem({
  n,
  onMarkRead,
  compact,
}: {
  n: Notification;
  onMarkRead?: (id: string) => void;
  compact?: boolean;
}) {
  const unread = isUnread(n);
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <span
        aria-hidden="true"
        className={cx("mt-1.5 size-2 shrink-0 rounded-full", unread ? "bg-accent" : "bg-transparent")}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={cx("text-sm", unread && "font-medium")}>{n.title || label(NOTIFICATION_LABEL, n.type)}</p>
          {n.severity !== "INFO" && (
            <Badge tone={severityTone(n.severity) as "danger" | "warning"}>{label(SEVERITY_LABEL, n.severity)}</Badge>
          )}
        </div>
        {!compact && (n.body || n.message) && <p className="mt-0.5 break-words text-sm text-muted">{n.body || n.message}</p>}
        <p className="mt-0.5 text-xs text-muted">
          <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
            {formatRelative(n.createdAt)}
          </time>
          {(n.device?.id || n.deviceId) && (
            <>
              {" · "}
              <Link className="hover:text-fg hover:underline" href={`/devices/${n.device?.id ?? n.deviceId}`}>
                {n.device?.name || n.deviceName || "dispozitiv"}
              </Link>
            </>
          )}
          {!compact && <> · {label(NOTIFICATION_LABEL, n.type)}</>}
        </p>
      </div>
      {onMarkRead && unread && (
        <button
          type="button"
          onClick={() => onMarkRead(n.id)}
          className="shrink-0 rounded-md px-2 py-1 text-xs text-accent hover:bg-accent-soft"
        >
          Marchează citită
        </button>
      )}
    </li>
  );
}

export function ActivityRow({ a, showDevice }: { a: Activity; showDevice?: boolean }) {
  return (
    <li className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-medium">{label(ACTIVITY_LABEL, a.type)}</span>
          <span className="text-muted"> · </span>
          <span className="break-words text-muted">{activitySummary(a.type, a.data)}</span>
        </p>
        <p className="text-xs text-muted">
          <time dateTime={a.occurredAt}>{formatDateTime(a.occurredAt)}</time>
          {showDevice && (a.device?.id || a.deviceId) && (
            <>
              {" · "}
              <Link href={`/devices/${a.device?.id ?? a.deviceId}`} className="hover:text-fg hover:underline">
                {a.device?.name || a.deviceName || "dispozitiv"}
              </Link>
            </>
          )}
        </p>
      </div>
    </li>
  );
}
