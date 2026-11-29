"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { IconPlus, IconTrash } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, ErrorState, Field, IconButton, Input, Notice, Skeleton, Switch } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { noteFor, PLATFORM_NOTES } from "@/lib/platform-notes";
import { formToUpdate, policyToForm, validatePolicyForm, type PolicyForm } from "@/lib/policy-form";
import { useApplications, useGeofences, usePolicy, useSavePolicy, useSettings } from "@/lib/queries";
import type { DeviceDetail } from "@/lib/types";

export function PolicyTab({ device }: { device: DeviceDetail }) {
  const q = usePolicy(device.id);
  const settings = useSettings();
  const [form, setForm] = useState<PolicyForm | null>(null);

  useEffect(() => {
    if (q.data && !form) setForm(policyToForm(q.data, settings.data?.timezone));
  }, [q.data, form, settings.data?.timezone]);

  if (q.isError)
    return (
      <Card>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </Card>
    );
  if (!form || !q.data) return <Skeleton className="h-96 w-full" />;
  return (
    <PolicyEditor
      device={device}
      version={q.data.version}
      form={form}
      setForm={setForm}
      onReset={() => setForm(policyToForm(q.data!, settings.data?.timezone))}
    />
  );
}

function PolicyEditor({
  device,
  version,
  form,
  setForm,
  onReset,
}: {
  device: DeviceDetail;
  version: number;
  form: PolicyForm;
  setForm: (f: PolicyForm) => void;
  onReset: () => void;
}) {
  const toast = useToast();
  const save = useSavePolicy(device.id);
  const apps = useApplications(device.id);
  const geofences = useGeofences();
  const [submitted, setSubmitted] = useState(false);
  const errors = submitted ? validatePolicyForm(form) : {};
  const listId = useId();
  const isWindows = device.platform === "WINDOWS";
  const parental = device.consentedScopes?.includes("PARENTAL_CONTROLS");
  const set = <K extends keyof PolicyForm>(k: K, v: PolicyForm[K]) => setForm({ ...form, [k]: v });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(validatePolicyForm(form)).length) return;
    save.mutate(formToUpdate(form, device.platform), {
      onSuccess: (p) => {
        toast("Regulile au fost salvate; dispozitivul le preia la următoarea sincronizare.", "success");
        setSubmitted(false);
        if (p) setForm(policyToForm(p, form.downtimeTimezone));
      },
      onError: (err) => toast(errorMessage(err), "error"),
    });
  }

  const blockingNote = noteFor(PLATFORM_NOTES.blocking, device.platform);

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Versiunea regulilor: <Badge>v{version}</Badge>
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onReset}>
            Renunță la modificări
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={device.status === "REVOKED"}>
            Salvează regulile
          </Button>
        </div>
      </div>

      {!parental && (
        <Notice tone="warning" title="Control parental neconsimțit">
          Utilizatorul nu a acceptat categoria „Control parental”, deci limitele, blocările și intervalul de odihnă nu vor fi
          aplicate pe dispozitiv. Le puteți configura, dar rămân inactive până la acord.
        </Notice>
      )}
      {blockingNote && <Notice>{blockingNote}</Notice>}

      <datalist id={listId}>
        {(apps.data ?? []).map((a) => (
          <option key={a.packageName} value={a.packageName}>
            {a.appName ?? a.packageName}
          </option>
        ))}
      </datalist>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Limite zilnice pe aplicație" description="Minute pe zi; după atingere, agentul afișează avertizarea." />
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            {form.appLimits.length === 0 && <p className="text-sm text-muted">Nicio limită setată.</p>}
            {form.appLimits.map((l, i) => (
              <div key={i} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`lim-pkg-${i}`}>
                    Aplicație
                  </label>
                  <Input
                    id={`lim-pkg-${i}`}
                    list={listId}
                    placeholder="ex. com.zhiliaoapp.musically"
                    value={l.packageName}
                    aria-invalid={!!errors[`appLimits.${i}`]}
                    onChange={(e) =>
                      set("appLimits", form.appLimits.map((x, j) => (j === i ? { ...x, packageName: e.target.value } : x)))
                    }
                  />
                  <label className="sr-only" htmlFor={`lim-min-${i}`}>
                    Minute pe zi
                  </label>
                  <Input
                    id={`lim-min-${i}`}
                    type="number"
                    min={1}
                    max={1440}
                    className="w-24"
                    value={Number.isFinite(l.dailyMinutes) ? l.dailyMinutes : ""}
                    onChange={(e) =>
                      set("appLimits", form.appLimits.map((x, j) => (j === i ? { ...x, dailyMinutes: e.target.valueAsNumber } : x)))
                    }
                  />
                  <span className="text-xs text-muted">min</span>
                  <IconButton label="Elimină limita" onClick={() => set("appLimits", form.appLimits.filter((_, j) => j !== i))}>
                    <IconTrash />
                  </IconButton>
                </div>
                {errors[`appLimits.${i}`] && <p className="text-xs text-danger">{errors[`appLimits.${i}`]}</p>}
              </div>
            ))}
            <div>
              <Button size="sm" onClick={() => set("appLimits", [...form.appLimits, { packageName: "", dailyMinutes: 60 }])}>
                <IconPlus /> Adaugă limită
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Aplicații blocate" />
          <StringList
            values={form.blockedApps}
            onChange={(v) => set("blockedApps", v)}
            placeholder="ex. com.example.game"
            itemLabel="Aplicație blocată"
            addLabel="Adaugă aplicație"
            list={listId}
            error={errors.blockedApps}
          />
        </Card>

        <Card>
          <CardHeader title="Interval de odihnă" description="În acest interval, aplicațiile (în afara celor esențiale) sunt restricționate." />
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <Switch checked={form.downtimeEnabled} onChange={(v) => set("downtimeEnabled", v)} label="Activează intervalul de odihnă" />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Început" htmlFor="dt-start">
                <Input id="dt-start" type="time" value={form.downtimeStart} disabled={!form.downtimeEnabled} onChange={(e) => set("downtimeStart", e.target.value)} />
              </Field>
              <Field label="Sfârșit" htmlFor="dt-end">
                <Input id="dt-end" type="time" value={form.downtimeEnd} disabled={!form.downtimeEnabled} onChange={(e) => set("downtimeEnd", e.target.value)} />
              </Field>
            </div>
            <Field label="Fus orar" htmlFor="dt-tz" hint="Identificator IANA, ex. Europe/Bucharest">
              <Input id="dt-tz" value={form.downtimeTimezone} disabled={!form.downtimeEnabled} onChange={(e) => set("downtimeTimezone", e.target.value)} />
            </Field>
            {errors.downtime && <p className="text-xs text-danger">{errors.downtime}</p>}
          </div>
        </Card>

        <Card>
          <CardHeader title="Intervale de raportare" />
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <Field label="Heartbeat (secunde)" htmlFor="hb" error={errors.heartbeatIntervalSec} hint="60–86400">
              <Input id="hb" type="number" min={60} max={86400} value={Number.isFinite(form.heartbeatIntervalSec) ? form.heartbeatIntervalSec : ""} onChange={(e) => set("heartbeatIntervalSec", e.target.valueAsNumber)} />
            </Field>
            <Field label="Localizare (secunde)" htmlFor="loc" error={errors.locationIntervalSec} hint="60–86400">
              <Input id="loc" type="number" min={60} max={86400} value={Number.isFinite(form.locationIntervalSec) ? form.locationIntervalSec : ""} onChange={(e) => set("locationIntervalSec", e.target.value ? e.target.valueAsNumber : NaN)} />
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title="Zone geografice atribuite" description="Serverul evaluează intrările și ieșirile la fiecare poziție primită." />
          <div className="flex flex-col gap-2 p-4 sm:p-5">
            {!device.consentedScopes?.includes("LOCATION") && (
              <p className="text-xs text-muted">Localizarea nu este consimțită; zonele nu vor fi evaluate pentru acest dispozitiv.</p>
            )}
            {geofences.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : (geofences.data?.length ?? 0) === 0 ? (
              <p className="text-sm text-muted">
                Nicio zonă definită. Creați zone din pagina <Link href="/geofences" className="text-accent hover:underline">Zone geografice</Link>.
              </p>
            ) : (
              geofences.data!.map((g) => {
                const checked = form.geofenceIds.includes(g.id);
                return (
                  <label key={g.id} className="flex items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--accent)]"
                      checked={checked}
                      onChange={() =>
                        set("geofenceIds", checked ? form.geofenceIds.filter((x) => x !== g.id) : [...form.geofenceIds, g.id])
                      }
                    />
                    <span>{g.name}</span>
                    <span className="text-xs text-muted">{g.radiusM} m</span>
                  </label>
                );
              })
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Doar Windows" description={PLATFORM_NOTES.watchedFolders} />
          {isWindows ? (
            <div className="flex flex-col gap-4 p-4 sm:p-5">
              {!device.consentedScopes?.includes("FILES") && (
                <p className="text-xs text-muted">Categoria „Fișiere” nu este consimțită; folderele nu vor fi monitorizate.</p>
              )}
              <div>
                <p className="mb-2 text-sm font-medium">Foldere monitorizate</p>
                <StringList
                  values={form.watchedFolders}
                  onChange={(v) => set("watchedFolders", v)}
                  placeholder="C:\\Users\\Ana\\Documents"
                  itemLabel="Folder"
                  addLabel="Adaugă folder"
                  error={errors.watchedFolders}
                  bare
                />
              </div>
              <Switch
                checked={form.screenshotOnDemand}
                onChange={(v) => set("screenshotOnDemand", v)}
                label="Permite capturi de ecran la cerere"
                description="Necesită și consimțământul „Capturi de ecran”; utilizatorul este anunțat la fiecare captură."
              />
            </div>
          ) : (
            <p className="p-4 text-sm text-muted sm:p-5">Nu se aplică acestui dispozitiv.</p>
          )}
        </Card>
      </div>
    </form>
  );
}

function StringList({
  values,
  onChange,
  placeholder,
  itemLabel,
  addLabel,
  list,
  error,
  bare,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  itemLabel: string;
  addLabel: string;
  list?: string;
  error?: string;
  bare?: boolean;
}) {
  return (
    <div className={bare ? "flex flex-col gap-2" : "flex flex-col gap-2 p-4 sm:p-5"}>
      {values.length === 0 && <p className="text-sm text-muted">Lista este goală.</p>}
      {values.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label={`${itemLabel} ${i + 1}`}
            list={list}
            value={v}
            placeholder={placeholder}
            onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <IconButton label={`Elimină ${itemLabel.toLowerCase()}`} onClick={() => onChange(values.filter((_, j) => j !== i))}>
            <IconTrash />
          </IconButton>
        </div>
      ))}
      {error && <p className="text-xs text-danger">{error}</p>}
      <div>
        <Button size="sm" onClick={() => onChange([...values, ""])}>
          <IconPlus /> {addLabel}
        </Button>
      </div>
    </div>
  );
}
