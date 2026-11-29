"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BatteryInfo, PlatformBadge, ScopeBadges } from "@/components/domain";
import { IconPlus } from "@/components/icons";
import { PairingDialog } from "@/components/pairing-dialog";
import { Button, Card, EmptyState, ErrorState, OnlineDot, PageHeader, Select, SkeletonRows, Table, Td, Th } from "@/components/ui";
import { formatDateTime, formatRelative } from "@/lib/format";
import { useDevices } from "@/lib/queries";
import type { DeviceStatus, Platform } from "@/lib/types";

export default function DevicesPage() {
  const { data, isPending, isError, error, refetch } = useDevices();
  const [pairing, setPairing] = useState(false);
  const [status, setStatus] = useState<DeviceStatus | "">("");
  const [platform, setPlatform] = useState<Platform | "">("");

  const devices = useMemo(
    () => (data ?? []).filter((d) => (!status || d.status === status) && (!platform || d.platform === platform)),
    [data, status, platform],
  );

  return (
    <>
      <PageHeader
        title="Dispozitive"
        description="Dispozitivele înrolate cu acordul utilizatorului lor."
        actions={
          <Button variant="primary" onClick={() => setPairing(true)}>
            <IconPlus /> Adaugă dispozitiv
          </Button>
        }
      />
      <PairingDialog open={pairing} onClose={() => setPairing(false)} />

      <div className="mb-4 flex flex-wrap gap-3">
        <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
          <label htmlFor="f-status" className="sr-only">
            Stare
          </label>
          <Select id="f-status" value={status} onChange={(e) => setStatus(e.target.value as DeviceStatus | "")}>
            <option value="">Toate stările</option>
            <option value="ACTIVE">Active</option>
            <option value="REVOKED">Revocate</option>
          </Select>
        </div>
        <div className="min-w-0 flex-1 sm:w-44 sm:flex-none">
          <label htmlFor="f-platform" className="sr-only">
            Platformă
          </label>
          <Select id="f-platform" value={platform} onChange={(e) => setPlatform(e.target.value as Platform | "")}>
            <option value="">Toate platformele</option>
            <option value="ANDROID">Android</option>
            <option value="IOS">iOS</option>
            <option value="WINDOWS">Windows</option>
          </Select>
        </div>
      </div>

      <Card>
        {isPending ? (
          <SkeletonRows rows={5} />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => refetch()} />
        ) : (data?.length ?? 0) === 0 ? (
          <EmptyState
            title="Niciun dispozitiv înrolat"
            description="Generați un cod de asociere și introduceți-l în agentul Custos de pe dispozitiv."
            action={
              <Button variant="primary" onClick={() => setPairing(true)}>
                <IconPlus /> Adaugă dispozitiv
              </Button>
            }
          />
        ) : devices.length === 0 ? (
          <EmptyState title="Niciun dispozitiv nu corespunde filtrelor" />
        ) : (
          <Table label="Dispozitive">
            <thead>
              <tr>
                <Th>Nume</Th>
                <Th>Platformă</Th>
                <Th>Stare</Th>
                <Th>Baterie</Th>
                <Th>Văzut ultima dată</Th>
                <Th className="hidden md:table-cell">Consimțământ</Th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className="hover:bg-surface-2/60">
                  <Td>
                    <Link href={`/devices/${d.id}`} className="font-medium hover:text-accent hover:underline">
                      {d.name}
                    </Link>
                    <p className="text-xs text-muted">{[d.model, d.osVersion].filter(Boolean).join(" · ")}</p>
                  </Td>
                  <Td>
                    <PlatformBadge platform={d.platform} />
                  </Td>
                  <Td>
                    <OnlineDot online={d.online} revoked={d.status === "REVOKED"} />
                  </Td>
                  <Td>
                    <BatteryInfo battery={d.battery} />
                  </Td>
                  <Td>
                    <span title={formatDateTime(d.lastSeenAt)}>{formatRelative(d.lastSeenAt)}</span>
                  </Td>
                  <Td className="hidden md:table-cell">
                    <ScopeBadges scopes={d.consentedScopes} max={3} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
