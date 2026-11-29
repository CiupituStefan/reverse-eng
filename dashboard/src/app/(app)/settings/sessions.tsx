"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, SkeletonRows, Table, Td, Th } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import { qk, useSessions } from "@/lib/queries";
import type { Session } from "@/lib/types";

/** Very small UA summariser — enough to tell sessions apart. */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return "Necunoscut";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : /curl|node|axios|python/i.test(ua)
            ? "Client API"
            : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad|iOS/.test(ua)
        ? "iOS"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} pe ${os}` : browser;
}

export function SessionsSettings() {
  const q = useSessions();
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const revoke = useMutation({
    mutationFn: (s: Session) => api(`/auth/sessions/${s.id}`, { method: "DELETE" }),
    onSuccess: (_r, s) => {
      if (s.current) {
        qc.clear();
        router.replace("/login");
        return;
      }
      void qc.invalidateQueries({ queryKey: qk.sessions });
      toast("Sesiunea a fost închisă.", "success");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  return (
    <Card>
      <CardHeader title="Sesiuni active" description="Închideți orice sesiune pe care nu o recunoașteți." />
      {q.isPending ? (
        <SkeletonRows rows={3} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (q.data?.length ?? 0) === 0 ? (
        <EmptyState title="Nicio sesiune" />
      ) : (
        <Table label="Sesiuni active">
          <thead>
            <tr>
              <Th>Dispozitiv</Th>
              <Th>IP</Th>
              <Th>Creată</Th>
              <Th>Ultima folosire</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {q.data!.map((s) => (
              <tr key={s.id}>
                <Td>
                  <span title={s.userAgent ?? undefined}>{describeUserAgent(s.userAgent)}</span>{" "}
                  {s.current && <Badge tone="accent">Sesiunea curentă</Badge>}
                </Td>
                <Td className="font-mono text-xs text-muted">{s.ip || "—"}</Td>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(s.createdAt)}</Td>
                <Td className="whitespace-nowrap text-muted">{formatRelative(s.lastUsedAt)}</Td>
                <Td className="text-right">
                  <Button
                    size="sm"
                    variant={s.current ? "ghost" : "secondary"}
                    loading={revoke.isPending && revoke.variables?.id === s.id}
                    onClick={() => revoke.mutate(s)}
                  >
                    {s.current ? "Deconectează-mă" : "Închide"}
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
