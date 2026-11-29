"use client";

import { useState } from "react";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Select, SkeletonRows, Table, Td, Th } from "@/components/ui";
import { activitySummary, formatDateTime, formatDuration } from "@/lib/format";
import { ACTIVITY_LABEL, ACTIVITY_TYPES, label } from "@/lib/labels";
import { useActivity } from "@/lib/queries";
import type { DeviceDetail } from "@/lib/types";

export function ActivityTab({ device }: { device: DeviceDetail }) {
  const [type, setType] = useState("");
  const q = useActivity(device.id, type || undefined);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Card>
      <CardHeader
        title="Activitate"
        description="Evenimente raportate de agent, doar pentru categoriile consimțite."
        action={
          <div className="w-52">
            <label htmlFor="act-type" className="sr-only">
              Tip
            </label>
            <Select id="act-type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Toate tipurile</option>
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ACTIVITY_LABEL[t]}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      {q.isPending ? (
        <SkeletonRows rows={8} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="Nicio activitate" description={type ? "Încercați alt tip de eveniment." : undefined} />
      ) : (
        <>
          <Table label="Activitate">
            <thead>
              <tr>
                <Th>Momentul</Th>
                <Th>Tip</Th>
                <Th>Detalii</Th>
                <Th>Durată</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <Td className="whitespace-nowrap text-muted">{formatDateTime(a.occurredAt)}</Td>
                  <Td>
                    <Badge>{label(ACTIVITY_LABEL, a.type)}</Badge>
                  </Td>
                  <Td className="max-w-md break-words">{activitySummary(a.type, a.data)}</Td>
                  <Td className="whitespace-nowrap text-muted">
                    {a.endedAt ? formatDuration((new Date(a.endedAt).getTime() - new Date(a.occurredAt).getTime()) / 1000) : "—"}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="flex justify-center p-4">
            {q.hasNextPage ? (
              <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
                Încarcă mai multe
              </Button>
            ) : (
              <p className="text-xs text-muted">Sfârșitul listei · {items.length} evenimente</p>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
