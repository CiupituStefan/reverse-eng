"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Notice, SkeletonRows, Table, Td, Textarea, Th } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { COMMAND_LABEL, COMMAND_STATUS_LABEL, label } from "@/lib/labels";
import { PLATFORM_NOTES } from "@/lib/platform-notes";
import { qk, useCommands, usePolicy } from "@/lib/queries";
import type { Command, CommandStatus, CommandType, DeviceDetail } from "@/lib/types";

const statusTone: Record<CommandStatus, "neutral" | "accent" | "success" | "danger" | "warning"> = {
  PENDING: "neutral",
  DELIVERED: "accent",
  SUCCEEDED: "success",
  FAILED: "danger",
  EXPIRED: "warning",
};

/** Contract §4.3 + backend: Windows, SCREENSHOTS consent, active, and policy.screenshotOnDemand enabled. */
export function canCaptureScreenshot(
  device: Pick<DeviceDetail, "platform" | "consentedScopes" | "status">,
  screenshotOnDemand: boolean | undefined,
): boolean {
  return (
    device.status === "ACTIVE" &&
    device.platform === "WINDOWS" &&
    (device.consentedScopes ?? []).includes("SCREENSHOTS") &&
    screenshotOnDemand === true
  );
}

export function CommandsTab({ device }: { device: DeviceDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useCommands(device.id);
  const [msgTitle, setMsgTitle] = useState("");
  const [msgBody, setMsgBody] = useState("");
  const revoked = device.status === "REVOKED";
  const policy = usePolicy(device.id);
  const hasScreenshotConsent = (device.consentedScopes ?? []).includes("SCREENSHOTS");
  const screenshotAllowed = canCaptureScreenshot(device, policy.data?.screenshotOnDemand);

  const send = useMutation({
    mutationFn: (v: { type: CommandType; payload?: Record<string, unknown> }) =>
      api<Command>(`/devices/${device.id}/commands`, { method: "POST", body: v }),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: qk.commands(device.id) });
      toast(`Comanda „${COMMAND_LABEL[v.type]}” a fost trimisă.`, "success");
      if (v.type === "SHOW_MESSAGE") {
        setMsgTitle("");
        setMsgBody("");
      }
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const pendingType = send.isPending ? send.variables?.type : undefined;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader title="Trimite o comandă" description="Comenzile expiră după 24 h dacă dispozitivul nu le preia." />
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            {revoked && <Notice tone="warning">Dispozitivul este revocat; nu mai acceptă comenzi.</Notice>}
            <Button disabled={revoked} loading={pendingType === "SYNC_NOW"} onClick={() => send.mutate({ type: "SYNC_NOW" })}>
              Sincronizează acum
            </Button>
            <Button
              disabled={revoked || !device.consentedScopes?.includes("LOCATION")}
              loading={pendingType === "LOCATE_NOW"}
              onClick={() => send.mutate({ type: "LOCATE_NOW" })}
            >
              Localizează acum
            </Button>
            {!device.consentedScopes?.includes("LOCATION") && (
              <p className="text-xs text-muted">„Localizează acum” necesită consimțământ pentru localizare.</p>
            )}
            {device.platform === "WINDOWS" && (
              <>
                <Button
                  disabled={!screenshotAllowed}
                  loading={pendingType === "CAPTURE_SCREENSHOT"}
                  onClick={() => send.mutate({ type: "CAPTURE_SCREENSHOT" })}
                >
                  Captură de ecran
                </Button>
                {!revoked && !hasScreenshotConsent && (
                  <p className="text-xs text-muted">Necesită consimțământ pentru „Capturi de ecran”.</p>
                )}
                {!revoked && hasScreenshotConsent && policy.data && !policy.data.screenshotOnDemand && (
                  <p className="text-xs text-muted">Activați „Permite capturi de ecran la cerere” în fila Reguli.</p>
                )}
              </>
            )}
            {device.platform !== "WINDOWS" && <p className="text-xs text-muted">{PLATFORM_NOTES.screenshots}</p>}
          </div>
        </Card>

        <Card>
          <CardHeader title="Afișează un mesaj" description="Apare ca notificare pe dispozitiv." />
          <form
            className="flex flex-col gap-3 p-4 sm:p-5"
            onSubmit={(e) => {
              e.preventDefault();
              send.mutate({ type: "SHOW_MESSAGE", payload: { title: msgTitle.trim(), body: msgBody.trim() } });
            }}
          >
            <Field label="Titlu" htmlFor="msg-title">
              <Input id="msg-title" value={msgTitle} maxLength={100} required onChange={(e) => setMsgTitle(e.target.value)} disabled={revoked} />
            </Field>
            <Field label="Mesaj" htmlFor="msg-body">
              <Textarea id="msg-body" value={msgBody} maxLength={1000} required onChange={(e) => setMsgBody(e.target.value)} disabled={revoked} />
            </Field>
            <Button
              type="submit"
              variant="primary"
              disabled={revoked || !msgTitle.trim() || !msgBody.trim()}
              loading={pendingType === "SHOW_MESSAGE"}
            >
              Trimite mesajul
            </Button>
          </form>
        </Card>
      </div>

      <Card className="lg:col-span-2">
        <CardHeader title="Comenzi recente" />
        {q.isPending ? (
          <SkeletonRows rows={5} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (q.data?.length ?? 0) === 0 ? (
          <EmptyState title="Nicio comandă trimisă" />
        ) : (
          <Table label="Comenzi">
            <thead>
              <tr>
                <Th>Comandă</Th>
                <Th>Stare</Th>
                <Th>Creată</Th>
                <Th>Rezultat</Th>
              </tr>
            </thead>
            <tbody>
              {q.data!.map((c) => (
                <tr key={c.id}>
                  <Td>
                    {label(COMMAND_LABEL, c.type)}
                    {c.type === "SHOW_MESSAGE" && typeof c.payload?.title === "string" && (
                      <p className="text-xs text-muted">„{c.payload.title}”</p>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={statusTone[c.status] ?? "neutral"}>{label(COMMAND_STATUS_LABEL, c.status)}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-muted">{formatDateTime(c.createdAt)}</Td>
                  <Td className="max-w-xs break-words text-muted">
                    {c.resultMessage || c.message || (c.completedAt ? formatDateTime(c.completedAt) : "—")}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
