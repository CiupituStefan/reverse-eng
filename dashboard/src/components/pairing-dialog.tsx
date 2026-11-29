"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { formatCountdown, formatPairingCode } from "@/lib/format";
import { qk } from "@/lib/queries";
import type { PairingCode, Platform } from "@/lib/types";
import { QrImage } from "./qr";
import { Button, Dialog, Field, Input, Notice, Select } from "./ui";

export function useCountdown(expiresAt: string | null | undefined): number {
  const target = expiresAt ? new Date(expiresAt).getTime() : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  return target ? Math.max(0, target - now) : 0;
}

export function PairingDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [labelText, setLabelText] = useState("");
  const [platform, setPlatform] = useState<Platform | "">("");
  const [result, setResult] = useState<PairingCode | null>(null);
  const remaining = useCountdown(result?.expiresAt);
  const expired = !!result && remaining <= 0;

  const create = useMutation({
    mutationFn: () =>
      api<PairingCode>("/pairing-codes", {
        method: "POST",
        body: { label: labelText.trim() || undefined, platform: platform || undefined },
      }),
    onSuccess: setResult,
  });

  function close() {
    if (result) void qc.invalidateQueries({ queryKey: qk.devices });
    setResult(null);
    setLabelText("");
    setPlatform("");
    create.reset();
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Adaugă dispozitiv"
      footer={
        result ? (
          <>
            {expired && (
              <Button onClick={() => create.mutate()} loading={create.isPending}>
                Generează alt cod
              </Button>
            )}
            <Button variant="primary" onClick={close}>
              Gata
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>
              Anulează
            </Button>
            <Button variant="primary" onClick={() => create.mutate()} loading={create.isPending}>
              Generează cod
            </Button>
          </>
        )
      }
    >
      {!result ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            Se generează un cod de asociere de unică folosință, valabil 15 minute. Pe dispozitiv, utilizatorul instalează
            agentul Custos, citește notificarea de transparență și își dă acordul pentru fiecare categorie de date înainte
            de înrolare.
          </p>
          <Field label="Etichetă (opțional)" htmlFor="pair-label" hint="Doar pentru evidența dvs.">
            <Input id="pair-label" value={labelText} maxLength={100} onChange={(e) => setLabelText(e.target.value)} />
          </Field>
          <Field label="Platformă (opțional)" htmlFor="pair-platform">
            <Select id="pair-platform" value={platform} onChange={(e) => setPlatform(e.target.value as Platform | "")}>
              <option value="">Oricare</option>
              <option value="ANDROID">Android</option>
              <option value="IOS">iOS</option>
              <option value="WINDOWS">Windows</option>
            </Select>
          </Field>
          {create.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(create.error)}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 text-center">
          <div className={expired ? "opacity-30" : undefined}>
            <QrImage value={result.enrollUrl} size={208} label={`Cod QR pentru înrolare cu codul ${result.code}`} />
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Cod de asociere</p>
            <p className="font-mono text-3xl font-semibold tracking-[0.2em]" data-testid="pairing-code">
              {formatPairingCode(result.code)}
            </p>
          </div>
          <p className="text-sm" aria-live="polite">
            {expired ? (
              <span className="text-danger">Codul a expirat.</span>
            ) : (
              <>
                Expiră în <span className="font-mono tabular-nums">{formatCountdown(remaining)}</span>
              </>
            )}
          </p>
          <Notice className="text-left">
            Scanați codul QR din aplicația Custos (Android/iOS) sau introduceți manual codul în agentul Windows. Codul poate fi
            folosit o singură dată.
          </Notice>
          <p className="w-full break-all rounded-md bg-surface-2 px-2 py-1 text-left font-mono text-xs text-muted">
            {result.enrollUrl}
          </p>
        </div>
      )}
    </Dialog>
  );
}
