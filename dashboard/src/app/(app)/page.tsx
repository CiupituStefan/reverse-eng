"use client";

import Link from "next/link";
import { EventsByDayChart } from "@/components/charts-lazy";
import { ActivityRow, NotificationItem } from "@/components/domain";
import { Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, SkeletonRows, Stat } from "@/components/ui";
import { formatDateTime, formatNumber, formatRelative, formatUptime } from "@/lib/format";
import { PLATFORM_LABEL } from "@/lib/labels";
import { useSummary } from "@/lib/queries";
import type { Platform } from "@/lib/types";

export default function OverviewPage() {
  const { data, isPending, isError, error, refetch } = useSummary();

  if (isError) {
    return (
      <>
        <PageHeader title="Prezentare generală" />
        <Card>
          <ErrorState error={error} onRetry={() => refetch()} />
        </Card>
      </>
    );
  }

  const d = data?.devices;
  const platforms: Platform[] = ["ANDROID", "IOS", "WINDOWS"];
  const platformTotal = data ? platforms.reduce((s, p) => s + (data.byPlatform?.[p] ?? 0), 0) : 0;
  const eventsTotal = data?.eventsByDay?.reduce((s, x) => s + x.count, 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Prezentare generală"
        description={
          data ? (
            <>Ultima sincronizare: {data.lastSyncAt ? `${formatRelative(data.lastSyncAt)} (${formatDateTime(data.lastSyncAt)})` : "niciuna încă"}</>
          ) : (
            "Starea dispozitivelor și a sistemului"
          )
        }
      />

      <section aria-label="Dispozitive" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Total dispozitive" value={formatNumber(d?.total)} loading={isPending} />
        <Stat label="Active" value={formatNumber(d?.active)} loading={isPending} />
        <Stat label="Online acum" value={formatNumber(d?.online)} loading={isPending} />
        <Stat label="Revocate" value={formatNumber(d?.revoked)} loading={isPending} />
        <Stat
          label="Alerte necitite"
          value={
            <Link href="/notifications?unread=1" className="hover:text-accent">
              {formatNumber(data?.unreadNotifications)}
            </Link>
          }
          loading={isPending}
        />
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Evenimente pe zi" description="Ultimele 14 zile, toate dispozitivele" />
          <div className="p-4">
            {isPending ? (
              <Skeleton className="h-56 w-full" />
            ) : eventsTotal === 0 ? (
              <EmptyState title="Niciun eveniment în ultimele 14 zile" description="Datele apar după ce un dispozitiv înrolat trimite activitate." />
            ) : (
              <EventsByDayChart data={data?.eventsByDay ?? []} />
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Pe platformă" />
            <div className="space-y-3 p-4">
              {isPending ? (
                <Skeleton className="h-20 w-full" />
              ) : platformTotal === 0 ? (
                <p className="text-sm text-muted">Niciun dispozitiv înrolat.</p>
              ) : (
                platforms.map((p) => {
                  const n = data?.byPlatform?.[p] ?? 0;
                  const pct = platformTotal ? Math.round((n / platformTotal) * 100) : 0;
                  return (
                    <div key={p}>
                      <div className="flex justify-between text-sm">
                        <span>{PLATFORM_LABEL[p]}</span>
                        <span className="tabular-nums text-muted">{n}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-surface-2" aria-hidden="true">
                        <div className="h-1.5 rounded-full bg-accent" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Starea sistemului" />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 p-4 text-sm">
              <dt className="text-muted">Bază de date</dt>
              <dd>{isPending ? <Skeleton className="h-5 w-12" /> : <StatusBadge value={data?.system?.database} />}</dd>
              <dt className="text-muted">Redis</dt>
              <dd>{isPending ? <Skeleton className="h-5 w-12" /> : <StatusBadge value={data?.system?.redis} />}</dd>
              <dt className="text-muted">Timp de funcționare</dt>
              <dd className="tabular-nums">{isPending ? <Skeleton className="h-5 w-16" /> : formatUptime(data?.system?.uptimeSec)}</dd>
              <dt className="text-muted">Versiune</dt>
              <dd className="font-mono text-xs leading-5">{isPending ? <Skeleton className="h-5 w-16" /> : data?.system?.version ?? "—"}</dd>
            </dl>
          </Card>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Notificări recente"
            action={
              <Link href="/notifications" className="text-sm text-accent hover:underline">
                Toate
              </Link>
            }
          />
          {isPending ? (
            <SkeletonRows rows={4} />
          ) : (data?.recentNotifications?.length ?? 0) === 0 ? (
            <EmptyState title="Nicio notificare" />
          ) : (
            <ul className="divide-y divide-border">
              {data!.recentNotifications.map((n) => (
                <NotificationItem key={n.id} n={n} compact />
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Activitate recentă" />
          {isPending ? (
            <SkeletonRows rows={4} />
          ) : (data?.recentActivity?.length ?? 0) === 0 ? (
            <EmptyState title="Nicio activitate înregistrată" />
          ) : (
            <ul className="divide-y divide-border">
              {data!.recentActivity.map((a) => (
                <ActivityRow key={a.id} a={a} showDevice />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function StatusBadge({ value }: { value: string | undefined }) {
  if (!value) return <span className="text-muted">—</span>;
  if (value === "ok") return <Badge tone="success">Funcțional</Badge>;
  if (value === "unavailable") return <Badge tone="warning">Indisponibil</Badge>;
  return <Badge tone="danger">{value}</Badge>;
}
