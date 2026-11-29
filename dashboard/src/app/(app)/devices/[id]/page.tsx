"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PlatformBadge } from "@/components/domain";
import { Card, cx, ErrorState, OnlineDot, PageHeader, Skeleton } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { useDevice } from "@/lib/queries";
import { ActivityTab } from "./tabs/activity";
import { ApplicationsTab } from "./tabs/applications";
import { CommandsTab } from "./tabs/commands";
import { LocationsTab } from "./tabs/locations";
import { OverviewTab } from "./tabs/overview";
import { PolicyTab } from "./tabs/policy";
import { ScreenshotsTab } from "./tabs/screenshots";
import { UsageTab } from "./tabs/usage";

const TABS = [
  { id: "prezentare", label: "Prezentare" },
  { id: "activitate", label: "Activitate" },
  { id: "utilizare", label: "Utilizare" },
  { id: "locatii", label: "Locații" },
  { id: "aplicatii", label: "Aplicații" },
  { id: "comenzi", label: "Comenzi" },
  { id: "capturi", label: "Capturi" },
  { id: "reguli", label: "Reguli" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function DevicePage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <DeviceDetail />
    </Suspense>
  );
}

function DeviceDetail() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const raw = params.get("tab");
  const tab: TabId = TABS.some((t) => t.id === raw) ? (raw as TabId) : "prezentare";
  const { data: device, isPending, isError, error, refetch } = useDevice(id);

  if (isError) {
    return (
      <>
        <PageHeader title="Dispozitiv" back={{ href: "/devices", label: "Dispozitive" }} />
        <Card>
          {error instanceof ApiError && error.status === 404 ? (
            <p className="p-6 text-sm text-muted">Dispozitivul nu există sau a fost șters.</p>
          ) : (
            <ErrorState error={error} onRetry={() => refetch()} />
          )}
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        back={{ href: "/devices", label: "Dispozitive" }}
        title={isPending ? <Skeleton className="h-8 w-48" /> : device.name}
        description={
          device ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <PlatformBadge platform={device.platform} />
              <OnlineDot online={device.online} revoked={device.status === "REVOKED"} />
              <span>· văzut {formatRelative(device.lastSeenAt)}</span>
            </span>
          ) : undefined
        }
      />

      <div className="-mx-4 mb-6 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        <nav aria-label="Secțiuni dispozitiv" className="flex gap-1">
          {TABS.map((t) => (
            <Link
              key={t.id}
              href={`/devices/${id}?tab=${t.id}`}
              scroll={false}
              aria-current={tab === t.id ? "page" : undefined}
              className={cx(
                "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm",
                tab === t.id ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>

      {isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          {tab === "prezentare" && <OverviewTab device={device} />}
          {tab === "activitate" && <ActivityTab device={device} />}
          {tab === "utilizare" && <UsageTab device={device} />}
          {tab === "locatii" && <LocationsTab device={device} />}
          {tab === "aplicatii" && <ApplicationsTab device={device} />}
          {tab === "comenzi" && <CommandsTab device={device} />}
          {tab === "capturi" && <ScreenshotsTab device={device} />}
          {tab === "reguli" && <PolicyTab device={device} />}
        </>
      )}
    </>
  );
}
