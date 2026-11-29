"use client";

import { useMemo, useState } from "react";
import { Badge, Card, CardHeader, EmptyState, ErrorState, Input, Notice, SkeletonRows, Switch, Table, Td, Th } from "@/components/ui";
import { noteFor, PLATFORM_NOTES } from "@/lib/platform-notes";
import { useApplications } from "@/lib/queries";
import type { DeviceDetail } from "@/lib/types";

export function ApplicationsTab({ device }: { device: DeviceDetail }) {
  const q = useApplications(device.id);
  const [search, setSearch] = useState("");
  const [showSystem, setShowSystem] = useState(false);
  const note = noteFor(PLATFORM_NOTES.applications, device.platform);
  const consented = device.consentedScopes?.includes("APP_INVENTORY");

  const apps = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? [])
      .filter((a) => showSystem || !a.isSystem)
      .filter((a) => !s || a.packageName.toLowerCase().includes(s) || (a.appName ?? "").toLowerCase().includes(s))
      .sort((a, b) => (a.appName || a.packageName).localeCompare(b.appName || b.packageName, "ro"));
  }, [q.data, search, showSystem]);

  return (
    <div className="flex flex-col gap-4">
      {note && <Notice tone="warning">{note}</Notice>}
      {!consented && <Notice>Categoria „Aplicații instalate” nu este consimțită; inventarul nu este colectat.</Notice>}
      <Card>
        <CardHeader
          title="Aplicații instalate"
          description={q.data ? `${q.data.length} în total` : undefined}
          action={
            <div className="flex flex-wrap items-center gap-4">
              <div className="w-56">
                <label htmlFor="app-search" className="sr-only">
                  Caută
                </label>
                <Input id="app-search" placeholder="Caută aplicație…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <Switch checked={showSystem} onChange={setShowSystem} label="Aplicații de sistem" />
            </div>
          }
        />
        {q.isPending ? (
          <SkeletonRows rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : apps.length === 0 ? (
          <EmptyState title={(q.data?.length ?? 0) === 0 ? "Inventarul nu a fost încă raportat" : "Nicio aplicație nu corespunde"} />
        ) : (
          <Table label="Aplicații instalate">
            <thead>
              <tr>
                <Th>Aplicație</Th>
                <Th>Identificator</Th>
                <Th>Versiune</Th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.packageName}>
                  <Td>
                    {a.appName || "—"} {a.isSystem && <Badge className="ml-1">sistem</Badge>}
                  </Td>
                  <Td className="font-mono text-xs text-muted">{a.packageName}</Td>
                  <Td className="text-muted">{a.version || "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
