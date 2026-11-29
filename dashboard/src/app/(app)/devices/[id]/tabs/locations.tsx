"use client";

import { useMemo, useState } from "react";
import { DateRange, defaultRange } from "@/components/date-range";
import { MapView } from "@/components/map-lazy";
import { useToast } from "@/components/toast";
import { Button, Card, CardHeader, EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime, rangeToIso } from "@/lib/format";
import { noteFor, PLATFORM_NOTES } from "@/lib/platform-notes";
import { policyGeofenceIds } from "@/lib/policy-form";
import { useGeofences, useLocations, usePolicy } from "@/lib/queries";
import type { DeviceDetail } from "@/lib/types";

export function LocationsTab({ device }: { device: DeviceDetail }) {
  const toast = useToast();
  const [range, setRange] = useState(() => defaultRange(1));
  const iso = rangeToIso(range.from, range.to);
  const q = useLocations(device.id, iso.from, iso.to);
  const policy = usePolicy(device.id);
  const [locating, setLocating] = useState(false);
  const consented = device.consentedScopes?.includes("LOCATION");
  const note = noteFor(PLATFORM_NOTES.location, device.platform);
  const points = useMemo(() => q.data ?? [], [q.data]);
  const allGeofences = useGeofences();
  const circles = useMemo(() => {
    if (!policy.data) return [];
    if (policy.data.geofences) return policy.data.geofences.map((g) => ({ ...g }));
    const ids = new Set(policyGeofenceIds(policy.data));
    return (allGeofences.data ?? []).filter((g) => ids.has(g.id));
  }, [policy.data, allGeofences.data]);
  const last = points[points.length - 1];

  async function locateNow() {
    setLocating(true);
    try {
      await api(`/devices/${device.id}/commands`, { method: "POST", body: { type: "LOCATE_NOW" } });
      toast("Comanda „Localizează acum” a fost trimisă. Poziția apare când dispozitivul răspunde.", "success");
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setLocating(false);
    }
  }

  if (!consented) {
    return (
      <Card>
        <EmptyState
          title="Localizarea nu este consimțită"
          description="Utilizatorul dispozitivului nu a acceptat categoria „Localizare”. Nu se colectează poziții și nu se evaluează zonele geografice."
        />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {note && <Notice>{note}</Notice>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DateRange from={range.from} to={range.to} onChange={setRange} />
        <Button onClick={locateNow} loading={locating} disabled={device.status === "REVOKED"}>
          Localizează acum
        </Button>
      </div>
      <Card>
        <CardHeader
          title="Istoric locații"
          description={
            q.data
              ? `${points.length} ${points.length === 1 ? "punct" : "puncte"}${last ? ` · ultimul la ${formatDateTime(last.recordedAt)}` : ""}${points.length >= 1000 ? " · afișate primele 1000; restrângeți intervalul" : ""}`
              : undefined
          }
        />
        <div className="p-3">
          {q.isPending ? (
            <Skeleton className="h-[420px] w-full" />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <>
              {points.length === 0 && (
                <p className="mb-3 text-sm text-muted">Nicio poziție în intervalul selectat.</p>
              )}
              <MapView points={points} circles={circles} ariaLabel="Hartă cu istoricul locațiilor" />
              {circles.length > 0 && (
                <p className="mt-2 text-xs text-muted">Cercurile reprezintă zonele geografice atribuite acestui dispozitiv.</p>
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
