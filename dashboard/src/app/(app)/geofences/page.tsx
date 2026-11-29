"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { IconPlus, IconTrash } from "@/components/icons";
import { MapView } from "@/components/map-lazy";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, cx, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, SkeletonRows, Switch } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { qk, useDevices, useGeofences } from "@/lib/queries";
import { EMPTY_GEOFENCE as EMPTY, RADIUS_MAX, RADIUS_MIN, validateGeofence, type GeofenceDraft as Draft } from "@/lib/geofence";
import type { Geofence } from "@/lib/types";

export default function GeofencesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const geofences = useGeofences();
  const devices = useDevices();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [toDelete, setToDelete] = useState<Geofence | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        name: d.name.trim(),
        latitude: d.latitude,
        longitude: d.longitude,
        radiusM: Math.round(d.radiusM),
        notifyOnEnter: d.notifyOnEnter,
        notifyOnExit: d.notifyOnExit,
        deviceIds: d.deviceIds,
      };
      return d.id ? api<Geofence>(`/geofences/${d.id}`, { method: "PATCH", body }) : api<Geofence>("/geofences", { method: "POST", body });
    },
    onSuccess: (_r, d) => {
      void qc.invalidateQueries({ queryKey: qk.geofences });
      void qc.invalidateQueries({ queryKey: ["device"] });
      toast(d.id ? "Zona a fost actualizată." : "Zona a fost creată.", "success");
      setDraft(null);
    },
    onError: (e) => setFormError(errorMessage(e)),
  });

  const del = useMutation({
    mutationFn: (g: Geofence) => api(`/geofences/${g.id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.geofences });
      void qc.invalidateQueries({ queryKey: ["device"] });
      toast("Zona a fost ștearsă.", "success");
      setToDelete(null);
      setDraft(null);
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const circles = useMemo(
    () =>
      (geofences.data ?? [])
        .filter((g) => g.id !== draft?.id)
        .map((g) => ({ id: g.id, name: g.name, latitude: g.latitude, longitude: g.longitude, radiusM: g.radiusM })),
    [geofences.data, draft?.id],
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const err = validateGeofence(draft);
    setFormError(err);
    if (!err) save.mutate(draft);
  }

  const activeDevices = (devices.data ?? []).filter((d) => d.status === "ACTIVE");

  return (
    <>
      <PageHeader
        title="Zone geografice"
        description="Zone circulare pentru alerte de intrare/ieșire. Se aplică doar dispozitivelor cu consimțământ pentru localizare."
        actions={
          !draft && (
            <Button variant="primary" onClick={() => { setFormError(null); setDraft({ ...EMPTY }); }}>
              <IconPlus /> Zonă nouă
            </Button>
          )
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card className="p-3">
            {draft && (
              <p className="mb-2 text-sm text-muted" aria-live="polite">
                {draft.latitude === null ? "Faceți clic pe hartă pentru a plasa centrul zonei." : "Faceți clic din nou pentru a muta centrul."}
              </p>
            )}
            <MapView
              circles={circles}
              draft={draft && draft.latitude !== null && draft.longitude !== null ? { latitude: draft.latitude, longitude: draft.longitude, radiusM: draft.radiusM } : null}
              onMapClick={draft ? (lat, lng) => setDraft({ ...draft, latitude: lat, longitude: lng }) : undefined}
              className={cx("h-[360px] sm:h-[520px]", draft && "cursor-crosshair")}
              ariaLabel="Hartă zone geografice"
            />
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          {draft ? (
            <Card>
              <CardHeader title={draft.id ? "Editează zona" : "Zonă nouă"} />
              <form className="flex flex-col gap-4 p-4 sm:p-5" onSubmit={submit} noValidate>
                <Field label="Nume" htmlFor="gf-name">
                  <Input id="gf-name" value={draft.name} maxLength={100} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Latitudine" htmlFor="gf-lat">
                    <Input id="gf-lat" type="number" step="0.000001" min={-90} max={90} value={draft.latitude ?? ""} onChange={(e) => setDraft({ ...draft, latitude: e.target.value === "" ? null : e.target.valueAsNumber })} />
                  </Field>
                  <Field label="Longitudine" htmlFor="gf-lng">
                    <Input id="gf-lng" type="number" step="0.000001" min={-180} max={180} value={draft.longitude ?? ""} onChange={(e) => setDraft({ ...draft, longitude: e.target.value === "" ? null : e.target.valueAsNumber })} />
                  </Field>
                </div>
                <Field label={`Rază: ${Math.round(draft.radiusM)} m`} htmlFor="gf-radius" hint={`${RADIUS_MIN}–${RADIUS_MAX} m`}>
                  <input
                    id="gf-radius"
                    type="range"
                    min={RADIUS_MIN}
                    max={5000}
                    step={5}
                    value={Math.min(draft.radiusM, 5000)}
                    onChange={(e) => setDraft({ ...draft, radiusM: e.target.valueAsNumber })}
                    className="w-full accent-[var(--accent)]"
                  />
                  <Input
                    aria-label="Rază în metri"
                    type="number"
                    min={RADIUS_MIN}
                    max={RADIUS_MAX}
                    value={Number.isFinite(draft.radiusM) ? draft.radiusM : ""}
                    onChange={(e) => setDraft({ ...draft, radiusM: e.target.valueAsNumber })}
                  />
                </Field>
                <Switch checked={draft.notifyOnEnter} onChange={(v) => setDraft({ ...draft, notifyOnEnter: v })} label="Notifică la intrare" />
                <Switch checked={draft.notifyOnExit} onChange={(v) => setDraft({ ...draft, notifyOnExit: v })} label="Notifică la ieșire" />
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Dispozitive</legend>
                  {activeDevices.length === 0 ? (
                    <p className="text-sm text-muted">Niciun dispozitiv activ.</p>
                  ) : (
                    activeDevices.map((d) => {
                      const checked = draft.deviceIds.includes(d.id);
                      const noLoc = !d.consentedScopes?.includes("LOCATION");
                      return (
                        <label key={d.id} className="flex items-center gap-3 text-sm">
                          <input
                            type="checkbox"
                            className="size-4 accent-[var(--accent)]"
                            checked={checked}
                            onChange={() =>
                              setDraft({ ...draft, deviceIds: checked ? draft.deviceIds.filter((x) => x !== d.id) : [...draft.deviceIds, d.id] })
                            }
                          />
                          <span>{d.name}</span>
                          {noLoc && <Badge>fără localizare</Badge>}
                        </label>
                      );
                    })
                  )}
                </fieldset>
                {formError && (
                  <p role="alert" className="text-sm text-danger">
                    {formError}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="primary" loading={save.isPending}>
                    Salvează
                  </Button>
                  <Button variant="ghost" onClick={() => setDraft(null)}>
                    Anulează
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Zone definite" />
            {geofences.isPending ? (
              <SkeletonRows rows={3} />
            ) : geofences.isError ? (
              <ErrorState error={geofences.error} onRetry={() => geofences.refetch()} />
            ) : (geofences.data?.length ?? 0) === 0 ? (
              <EmptyState title="Nicio zonă" description="Creați o zonă și plasați-o pe hartă." />
            ) : (
              <ul className="divide-y divide-border">
                {geofences.data!.map((g) => (
                  <li key={g.id} className="flex items-center gap-2 px-4 py-3">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        setFormError(null);
                        setDraft({
                          id: g.id,
                          name: g.name,
                          latitude: g.latitude,
                          longitude: g.longitude,
                          radiusM: g.radiusM,
                          notifyOnEnter: g.notifyOnEnter ?? true,
                          notifyOnExit: g.notifyOnExit ?? true,
                          deviceIds: g.deviceIds ?? [],
                        });
                      }}
                    >
                      <p className="truncate text-sm font-medium hover:text-accent">{g.name}</p>
                      <p className="text-xs text-muted">
                        {g.radiusM} m · {(g.deviceIds?.length ?? 0) === 1 ? "1 dispozitiv" : `${g.deviceIds?.length ?? 0} dispozitive`}
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label={`Șterge zona ${g.name}`}
                      title="Șterge"
                      onClick={() => setToDelete(g)}
                      className="inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-danger"
                    >
                      <IconTrash />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Dialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        title="Ștergi zona?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setToDelete(null)}>
              Anulează
            </Button>
            <Button variant="danger" loading={del.isPending} onClick={() => toDelete && del.mutate(toDelete)}>
              Șterge „{toDelete?.name}”
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">Zona va fi eliminată și din regulile tuturor dispozitivelor cărora le era atribuită.</p>
      </Dialog>
    </>
  );
}
