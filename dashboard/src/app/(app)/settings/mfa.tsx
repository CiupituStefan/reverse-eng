"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { QrImage } from "@/components/qr";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, Field, Input, Notice, Skeleton } from "@/components/ui";
import { api, errorMessage, saveBlob } from "@/lib/api";
import { qk, useMe } from "@/lib/queries";
import type { MfaSetup, User } from "@/lib/types";

export function MfaSettings() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [disablePw, setDisablePw] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const setMfa = (enabled: boolean) => qc.setQueryData<User>(qk.me, (u) => (u ? { ...u, mfaEnabled: enabled } : u));

  const start = useMutation({
    mutationFn: () => api<MfaSetup>("/auth/mfa/setup", { method: "POST" }),
    onSuccess: (s) => {
      setError(null);
      setSetup(s);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const enable = useMutation({
    mutationFn: () => api<{ mfaEnabled: boolean; recoveryCodes: string[] }>("/auth/mfa/enable", { method: "POST", body: { code: code.replace(/\s/g, "") } }),
    onSuccess: (r) => {
      setRecovery(r.recoveryCodes ?? []);
      setSetup(null);
      setCode("");
      setError(null);
      setMfa(true);
      toast("Autentificarea în doi pași este activă.", "success");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const disable = useMutation({
    mutationFn: () => api("/auth/mfa/disable", { method: "POST", body: { password: disablePw, code: disableCode.trim() } }),
    onSuccess: () => {
      setDisablePw("");
      setDisableCode("");
      setError(null);
      setMfa(false);
      toast("Autentificarea în doi pași a fost dezactivată.", "success");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const enabled = me.data?.mfaEnabled;

  return (
    <Card>
      <CardHeader
        title="Autentificare în doi pași (TOTP)"
        action={me.data ? enabled ? <Badge tone="success">Activă</Badge> : <Badge tone="warning">Inactivă</Badge> : null}
      />
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {me.isPending ? (
          <Skeleton className="h-10 w-40" />
        ) : recovery ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warning" title="Salvați codurile de recuperare acum">
              Fiecare cod poate fi folosit o singură dată în locul codului din aplicație. Nu vor mai fi afișate.
            </Notice>
            <ul className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-surface-2 p-3 font-mono text-sm" aria-label="Coduri de recuperare">
              {recovery.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => saveBlob(new Blob([`Custos — coduri de recuperare\n\n${recovery.join("\n")}\n`], { type: "text/plain" }), "custos-coduri-recuperare.txt")}
              >
                Descarcă .txt
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(recovery.join("\n")).then(() => toast("Copiat.", "success"));
                }}
              >
                Copiază
              </Button>
              <Button size="sm" variant="primary" onClick={() => setRecovery(null)}>
                Le-am salvat
              </Button>
            </div>
          </div>
        ) : enabled ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              disable.mutate();
            }}
          >
            <p className="text-sm text-muted">Pentru a dezactiva, confirmați parola și un cod curent (sau un cod de recuperare).</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Parolă" htmlFor="mfa-dis-pw">
                <Input id="mfa-dis-pw" type="password" autoComplete="current-password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} />
              </Field>
              <Field label="Cod" htmlFor="mfa-dis-code">
                <Input id="mfa-dis-code" autoComplete="one-time-code" value={disableCode} onChange={(e) => setDisableCode(e.target.value)} className="font-mono" />
              </Field>
            </div>
            <div>
              <Button type="submit" variant="danger" loading={disable.isPending} disabled={!disablePw || !disableCode.trim()}>
                Dezactivează
              </Button>
            </div>
          </form>
        ) : setup ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              enable.mutate();
            }}
          >
            <p className="text-sm text-muted">
              1. Scanați codul QR cu o aplicație de autentificare (Aegis, 2FAS, Google Authenticator etc.).
            </p>
            <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-start sm:gap-4">
              <QrImage value={setup.otpauthUrl} size={176} label="Cod QR pentru aplicația de autentificare" />
              <div className="min-w-0 text-sm">
                <p className="text-muted">Sau introduceți manual cheia:</p>
                <p className="mt-1 break-all font-mono text-xs" data-testid="mfa-secret">
                  {setup.secret}
                </p>
              </div>
            </div>
            <Field label="2. Introduceți codul de 6 cifre afișat" htmlFor="mfa-code">
              <Input id="mfa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="w-40 font-mono tracking-widest" />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={enable.isPending} disabled={code.replace(/\s/g, "").length < 6}>
                Activează
              </Button>
              <Button variant="ghost" onClick={() => setSetup(null)}>
                Anulează
              </Button>
            </div>
          </form>
        ) : (
          <>
            <p className="text-sm text-muted">Adaugă un cod generat de o aplicație de autentificare la fiecare conectare.</p>
            <div>
              <Button variant="primary" onClick={() => start.mutate()} loading={start.isPending}>
                Configurează
              </Button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}
