"use client";

import { useState } from "react";
import { UsageByAppChart, UsageByDayChart } from "@/components/charts-lazy";
import { DateRange, defaultRange } from "@/components/date-range";
import { IconDownload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Card, CardHeader, EmptyState, ErrorState, Notice, Skeleton, Table, Td, Th } from "@/components/ui";
import { apiBlob, errorMessage, saveBlob } from "@/lib/api";
import { formatDuration, rangeToIso } from "@/lib/format";
import { noteFor, PLATFORM_NOTES } from "@/lib/platform-notes";
import { useUsage } from "@/lib/queries";
import type { DeviceDetail } from "@/lib/types";

export function UsageTab({ device }: { device: DeviceDetail }) {
  const toast = useToast();
  const [range, setRange] = useState(() => defaultRange(7));
  const iso = rangeToIso(range.from, range.to);
  const q = useUsage(device.id, iso.from, iso.to);
  const [downloading, setDownloading] = useState(false);
  const note = noteFor(PLATFORM_NOTES.usage, device.platform);
  const consented = device.consentedScopes?.includes("APP_USAGE");

  async function downloadCsv() {
    setDownloading(true);
    try {
      const blob = await apiBlob("/reports/usage", { query: { deviceId: device.id, from: iso.from, to: iso.to, format: "csv" } }, "text/csv");
      saveBlob(blob, `custos-utilizare-${range.from}_${range.to}.csv`);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setDownloading(false);
    }
  }

  const data = q.data;
  const empty = !data || (data.totalSec === 0 && data.byApp.length === 0);

  return (
    <div className="flex flex-col gap-6">
      {note && <Notice tone="warning">{note}</Notice>}
      {!consented && (
        <Notice>Utilizatorul dispozitivului nu a acceptat categoria „Utilizare aplicații”; aceste date nu sunt colectate.</Notice>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DateRange from={range.from} to={range.to} onChange={setRange} />
        <Button onClick={downloadCsv} loading={downloading}>
          <IconDownload /> Raport CSV
        </Button>
      </div>

      {q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader
              title="Timp de utilizare pe zi"
              description={data ? `Total în interval: ${formatDuration(data.totalSec)}` : undefined}
            />
            <div className="p-4">
              {q.isPending ? <Skeleton className="h-56 w-full" /> : empty ? <EmptyState title="Nicio utilizare înregistrată în acest interval" /> : <UsageByDayChart data={data.byDay} />}
            </div>
          </Card>
          <Card>
            <CardHeader title="Pe aplicație" />
            {q.isPending ? (
              <div className="p-4">
                <Skeleton className="h-40 w-full" />
              </div>
            ) : empty ? (
              <EmptyState title="Nicio aplicație" />
            ) : (
              <>
                <div className="p-4">
                  <UsageByAppChart data={data.byApp.map((a) => ({ label: a.appName || a.packageName, totalSec: a.totalSec }))} />
                </div>
                <Table label="Utilizare pe aplicație">
                  <thead>
                    <tr>
                      <Th>Aplicație</Th>
                      <Th>Identificator</Th>
                      <Th className="text-right">Timp</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byApp.map((a) => (
                      <tr key={a.packageName}>
                        <Td>{a.appName || "—"}</Td>
                        <Td className="font-mono text-xs text-muted">{a.packageName}</Td>
                        <Td className="text-right tabular-nums">{formatDuration(a.totalSec)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
