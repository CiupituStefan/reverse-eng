"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/toast";
import { Button, Card, CardHeader, ErrorState, Field, Input, Select, Skeleton } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { qk, useSettings } from "@/lib/queries";
import type { RetentionDays, Settings } from "@/lib/types";

const RETENTION_FIELDS: { key: keyof RetentionDays; label: string }[] = [
  { key: "activity", label: "Activitate" },
  { key: "locations", label: "Locații" },
  { key: "screenshots", label: "Capturi de ecran" },
  { key: "notifications", label: "Notificări" },
  { key: "auditLogs", label: "Jurnal de audit" },
];

function timezones(current: string): string[] {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    list = [];
  }
  if (!list.includes("UTC")) list = ["UTC", ...list];
  if (current && !list.includes(current)) list = [current, ...list];
  return list;
}

export function validateSettings(s: Settings): string | null {
  for (const f of RETENTION_FIELDS) {
    const v = s.retentionDays[f.key];
    const min = f.key === "auditLogs" ? 30 : 1;
    if (!Number.isInteger(v) || v < min || v > 3650)
      return `Retenția pentru „${f.label}” trebuie să fie între ${min} și 3650 de zile.`;
  }
  if (!Number.isInteger(s.offlineAlertMinutes) || s.offlineAlertMinutes < 5 || s.offlineAlertMinutes > 10080)
    return "Pragul de alertă offline trebuie să fie între 5 și 10080 de minute.";
  if (!s.timezone) return "Alegeți un fus orar.";
  return null;
}

export function GeneralSettings() {
  const q = useSettings();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (q.data && !form) setForm(structuredClone(q.data));
  }, [q.data, form]);
  const tzs = useMemo(() => timezones(form?.timezone ?? ""), [form?.timezone]);

  const save = useMutation({
    // send only the writable fields (the backend rejects unknown properties)
    mutationFn: (s: Settings) =>
      api<Settings>("/settings", {
        method: "PUT",
        body: { retentionDays: s.retentionDays, offlineAlertMinutes: s.offlineAlertMinutes, timezone: s.timezone },
      }),
    onSuccess: (data) => {
      if (data) {
        qc.setQueryData(qk.settings, data);
        setForm(structuredClone(data));
      } else void qc.invalidateQueries({ queryKey: qk.settings });
      toast("Setările au fost salvate.", "success");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Card>
      <CardHeader title="Retenție și alerte" description="Datele mai vechi decât perioada de retenție sunt șterse automat." />
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !form ? (
        <div className="space-y-3 p-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : (
        <form
          className="flex flex-col gap-5 p-4 sm:p-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const err = validateSettings(form);
            setError(err);
            if (!err) save.mutate(form);
          }}
        >
          <fieldset>
            <legend className="mb-3 text-sm font-medium">Retenție (zile)</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {RETENTION_FIELDS.map((f) => (
                <Field key={f.key} label={f.label} htmlFor={`ret-${f.key}`}>
                  <Input
                    id={`ret-${f.key}`}
                    type="number"
                    min={f.key === "auditLogs" ? 30 : 1}
                    max={3650}
                    value={Number.isFinite(form.retentionDays[f.key]) ? form.retentionDays[f.key] : ""}
                    onChange={(e) =>
                      setForm({ ...form, retentionDays: { ...form.retentionDays, [f.key]: e.target.valueAsNumber } })
                    }
                  />
                </Field>
              ))}
            </div>
          </fieldset>
          <Field label="Alertă „dispozitiv offline” după (minute)" htmlFor="offline-min">
            <Input
              id="offline-min"
              type="number"
              min={5}
              max={10080}
              value={Number.isFinite(form.offlineAlertMinutes) ? form.offlineAlertMinutes : ""}
              onChange={(e) => setForm({ ...form, offlineAlertMinutes: e.target.valueAsNumber })}
            />
          </Field>
          <Field label="Fus orar" htmlFor="tz" hint="Folosit pentru rapoarte zilnice și intervalul de odihnă implicit.">
            <Select id="tz" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
              {tzs.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" loading={save.isPending}>
              Salvează setările
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
