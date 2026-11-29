"use client";

import { useEffect, useState } from "react";
import { Button, Card, EmptyState, ErrorState, Input, PageHeader, SkeletonRows, Table, Td, Th } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useAudit } from "@/lib/queries";

export default function AuditPage() {
  const [actionInput, setActionInput] = useState("");
  const [action, setAction] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setAction(actionInput.trim()), 350);
    return () => clearTimeout(t);
  }, [actionInput]);
  const q = useAudit(action || undefined);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title="Jurnal de audit" description="Toate acțiunile administrative și accesările de date sensibile." />
      <div className="mb-4 w-full max-w-xs">
        <label htmlFor="audit-action" className="sr-only">
          Filtrează după acțiune
        </label>
        <Input id="audit-action" placeholder="Filtrează după acțiune, ex. device.delete" value={actionInput} onChange={(e) => setActionInput(e.target.value)} />
      </div>
      <Card>
        {q.isPending ? (
          <SkeletonRows rows={8} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title="Nicio înregistrare" />
        ) : (
          <>
            <Table label="Jurnal de audit">
              <thead>
                <tr>
                  <Th>Momentul</Th>
                  <Th>Acțiune</Th>
                  <Th>Autor</Th>
                  <Th>Țintă</Th>
                  <Th>IP</Th>
                  <Th>Detalii</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.id}>
                    <Td className="whitespace-nowrap text-muted">{formatDateTime(a.createdAt)}</Td>
                    <Td className="font-mono text-xs">{a.action}</Td>
                    <Td className="text-muted">{a.actorEmail || a.actor || actorLabel(a.actorType)}</Td>
                    <Td className="text-muted">
                      {a.targetType ? `${a.targetType}${a.targetId ? ` · ${a.targetId.slice(0, 8)}` : ""}` : "—"}
                    </Td>
                    <Td className="font-mono text-xs text-muted">{a.ip || "—"}</Td>
                    <Td className="max-w-xs">
                      {a.metadata && Object.keys(a.metadata).length > 0 ? (
                        <code className="block truncate text-xs text-muted" title={JSON.stringify(a.metadata)}>
                          {JSON.stringify(a.metadata)}
                        </code>
                      ) : (
                        "—"
                      )}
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
                <p className="text-xs text-muted">Sfârșitul jurnalului</p>
              )}
            </div>
          </>
        )}
      </Card>
    </>
  );
}

function actorLabel(t: string | null | undefined): string {
  if (t === "USER") return "Administrator";
  if (t === "DEVICE") return "Dispozitiv";
  return "Sistem";
}
