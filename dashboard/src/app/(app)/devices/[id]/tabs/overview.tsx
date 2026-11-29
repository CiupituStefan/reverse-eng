"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BatteryInfo, ScopeBadges } from "@/components/domain";
import { IconDownload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, Field, Input, Notice, Table, Td, Textarea, Th } from "@/components/ui";
import { api, apiBlob, errorMessage, saveBlob } from "@/lib/api";
import { formatDateTime, formatNumber, formatRelative } from "@/lib/format";
import { label, PERMISSION_STATE_LABEL, PLATFORM_LABEL, SCOPE_LABEL } from "@/lib/labels";
import { qk } from "@/lib/queries";
import type { DeviceDetail, PermissionState } from "@/lib/types";

const permTone: Record<PermissionState, "success" | "danger" | "neutral" | "warning"> = {
  GRANTED: "success",
  DENIED: "danger",
  NOT_REQUESTED: "neutral",
  RESTRICTED: "warning",
  UNAVAILABLE: "neutral",
};

export function OverviewTab({ device }: { device: DeviceDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(device.name);
  const [notes, setNotes] = useState(device.notes ?? "");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typedName, setTypedName] = useState("");
  const [exporting, setExporting] = useState(false);
  const revoked = device.status === "REVOKED";

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: qk.device(device.id) });
    void qc.invalidateQueries({ queryKey: qk.devices });
    void qc.invalidateQueries({ queryKey: qk.summary });
  };

  const patch = useMutation({
    mutationFn: () =>
      api(`/devices/${device.id}`, { method: "PATCH", body: { name: name.trim(), notes: notes.trim() || null } }),
    onSuccess: () => {
      invalidate();
      setEditing(false);
      toast("Modificările au fost salvate.", "success");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const revoke = useMutation({
    mutationFn: () => api(`/devices/${device.id}/revoke`, { method: "POST" }),
    onSuccess: () => {
      invalidate();
      setConfirmRevoke(false);
      toast("Dispozitivul a fost revocat. Datele existente sunt păstrate.", "success");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const del = useMutation({
    mutationFn: () => api(`/devices/${device.id}`, { method: "DELETE", query: { purge: "true" } }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["device", device.id] });
      void qc.invalidateQueries({ queryKey: qk.devices });
      void qc.invalidateQueries({ queryKey: qk.summary });
      toast("Dispozitivul și toate datele lui au fost șterse.", "success");
      router.replace("/devices");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  async function exportJson() {
    setExporting(true);
    try {
      const blob = await apiBlob(`/devices/${device.id}/export`, {}, "application/json");
      const safe = device.name.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60) || "dispozitiv";
      saveBlob(blob, `custos-export-${safe}-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setExporting(false);
    }
  }

  const consent = device.activeConsent;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="flex flex-col gap-6 lg:col-span-2">
        {revoked && (
          <Notice tone="warning" title="Dispozitiv revocat">
            Agentul nu mai poate trimite date. Datele colectate anterior rămân disponibile până la ștergere sau expirarea
            perioadei de retenție.
          </Notice>
        )}
        <Card>
          <CardHeader
            title="Informații"
            action={
              !editing && (
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                  Editează
                </Button>
              )
            }
          />
          {editing ? (
            <form
              className="flex flex-col gap-4 p-4 sm:p-5"
              onSubmit={(e) => {
                e.preventDefault();
                patch.mutate();
              }}
            >
              <Field label="Nume" htmlFor="dev-name">
                <Input id="dev-name" value={name} required maxLength={100} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Note" htmlFor="dev-notes">
                <Textarea id="dev-notes" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" variant="primary" loading={patch.isPending} disabled={!name.trim()}>
                  Salvează
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditing(false);
                    setName(device.name);
                    setNotes(device.notes ?? "");
                  }}
                >
                  Anulează
                </Button>
              </div>
            </form>
          ) : (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2 sm:p-5">
              <Item k="Platformă" v={label(PLATFORM_LABEL, device.platform)} />
              <Item k="Model" v={device.model} />
              <Item k="Sistem de operare" v={device.osVersion} />
              <Item k="Versiune agent" v={device.agentVersion} />
              <Item k="Baterie" v={<BatteryInfo battery={device.battery} />} />
              <Item k="Rețea" v={device.network} />
              <Item k="Văzut ultima dată" v={`${formatRelative(device.lastSeenAt)} · ${formatDateTime(device.lastSeenAt)}`} />
              <Item k="Înrolat" v={formatDateTime(device.createdAt)} />
              <Item k="Evenimente (24 h)" v={formatNumber(device.stats?.events24h ?? device.stats?.eventsLast24h)} />
              <Item
                k="Ultima locație"
                v={
                  device.stats?.lastLocation
                    ? `${device.stats.lastLocation.latitude.toFixed(5)}, ${device.stats.lastLocation.longitude.toFixed(5)} · ${formatRelative(device.stats.lastLocation.recordedAt)}`
                    : "—"
                }
              />
              {device.notes && <Item k="Note" v={<span className="whitespace-pre-wrap">{device.notes}</span>} wide />}
            </dl>
          )}
        </Card>

        <Card>
          <CardHeader title="Permisiuni pe dispozitiv" description="Raportate de agent la fiecare heartbeat." />
          {device.permissions?.length ? (
            <Table label="Permisiuni">
              <thead>
                <tr>
                  <Th>Permisiune</Th>
                  <Th>Stare</Th>
                  <Th>Actualizat</Th>
                </tr>
              </thead>
              <tbody>
                {device.permissions.map((p) => (
                  <tr key={p.name}>
                    <Td className="font-mono text-xs">{p.name}</Td>
                    <Td>
                      <Badge tone={permTone[p.state] ?? "neutral"}>{label(PERMISSION_STATE_LABEL, p.state)}</Badge>
                    </Td>
                    <Td className="text-muted">{formatDateTime(p.updatedAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="Nicio permisiune raportată încă" />
          )}
        </Card>
      </div>

      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader title="Consimțământ activ" />
          {consent ? (
            <div className="space-y-3 p-4 text-sm sm:p-5">
              <dl className="space-y-2">
                <Item k="Acceptat de" v={consent.acceptedBy} />
                <Item k="Data acceptării" v={formatDateTime(consent.acceptedAt)} />
                <Item k="Versiune politică" v={<span className="font-mono text-xs">{consent.policyVersion}</span>} />
              </dl>
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted">Categorii acceptate</p>
                <ScopeBadges scopes={consent.scopes} />
              </div>
              <p className="text-xs text-muted">
                Categoriile neacceptate ({Object.keys(SCOPE_LABEL).length - consent.scopes.length}) nu sunt colectate.
                Utilizatorul își poate modifica sau retrage acordul oricând din agent.
              </p>
            </div>
          ) : (
            <EmptyState title="Niciun consimțământ activ" />
          )}
        </Card>

        <Card>
          <CardHeader title="Date și acces" />
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            <Button onClick={exportJson} loading={exporting}>
              <IconDownload /> Exportă datele (JSON)
            </Button>
            <p className="text-xs text-muted">Export complet al datelor deținute pentru acest dispozitiv (drept de acces/portabilitate).</p>
            {!revoked && (
              <Button variant="secondary" onClick={() => setConfirmRevoke(true)}>
                Revocă accesul
              </Button>
            )}
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              Șterge dispozitivul și datele
            </Button>
          </div>
        </Card>
      </div>

      <Dialog
        open={confirmRevoke}
        onClose={() => setConfirmRevoke(false)}
        title="Revoci accesul dispozitivului?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRevoke(false)}>
              Anulează
            </Button>
            <Button variant="danger" loading={revoke.isPending} onClick={() => revoke.mutate()}>
              Revocă „{device.name}”
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Tokenul dispozitivului va fi invalidat imediat; agentul se oprește și afișează ecranul „Dispozitiv deconectat”.
          Datele deja colectate sunt păstrate. Pentru a-l reconecta este necesară o nouă înrolare.
        </p>
      </Dialog>

      <Dialog
        open={confirmDelete}
        onClose={() => {
          setConfirmDelete(false);
          setTypedName("");
        }}
        title="Ștergere definitivă"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Anulează
            </Button>
            <Button
              variant="danger"
              disabled={typedName !== device.name}
              loading={del.isPending}
              onClick={() => del.mutate()}
            >
              Șterge definitiv
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted">
            Dispozitivul și <strong className="text-fg">toate datele</strong> asociate (activitate, locații, capturi,
            aplicații, comenzi, consimțăminte) vor fi șterse ireversibil. Acțiunea este înregistrată în jurnalul de audit.
          </p>
          <Field label={<>Scrieți numele dispozitivului pentru confirmare: <span className="font-mono">{device.name}</span></>} htmlFor="confirm-name">
            <Input id="confirm-name" value={typedName} autoComplete="off" onChange={(e) => setTypedName(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}

function Item({ k, v, wide }: { k: string; v: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="mt-0.5 break-words">{v === null || v === undefined || v === "" ? "—" : v}</dd>
    </div>
  );
}
