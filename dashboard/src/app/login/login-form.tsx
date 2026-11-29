"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { IconShield } from "@/components/icons";
import { Button, Card, Field, Input } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { qk } from "@/lib/queries";
import type { LoginResponse, User } from "@/lib/types";

/** Only same-origin relative paths are allowed as post-login targets. */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/login")) {
    return "/";
  }
  return next;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function done(user: User) {
    qc.setQueryData(qk.me, user);
    router.replace(safeNext(params.get("next")));
  }

  async function submitCredentials(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api<LoginResponse>("/auth/login", { method: "POST", body: { email: email.trim(), password } });
      if (res.mfaRequired) {
        setMfaToken(res.mfaToken);
        setPassword("");
      } else {
        done(res.user);
      }
    } catch (err) {
      setError(errorMessageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitMfa(e: FormEvent) {
    e.preventDefault();
    if (!mfaToken) return;
    setError(null);
    setBusy(true);
    try {
      const clean = useRecovery ? code.trim() : code.replace(/\s/g, "");
      const res = await api<{ user: User }>("/auth/mfa/verify", { method: "POST", body: { mfaToken, code: clean } });
      done(res.user);
    } catch (err) {
      const msg = errorMessageFor(err);
      setError(msg);
      if (/expir/i.test(msg)) {
        setMfaToken(null);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <span className="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-fg">
          <IconShield width={22} height={22} />
        </span>
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Custos</h1>
          <p className="text-sm text-muted">Panou de administrare</p>
        </div>
      </div>
      <Card className="p-6">
        {!mfaToken ? (
          <form onSubmit={submitCredentials} className="flex flex-col gap-4" noValidate>
            <Field label="E-mail" htmlFor="email">
              <Input
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoFocus
              />
            </Field>
            <Field label="Parolă" htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" loading={busy} disabled={!email || !password}>
              Autentificare
            </Button>
          </form>
        ) : (
          <form onSubmit={submitMfa} className="flex flex-col gap-4" noValidate>
            <div>
              <h2 className="text-base font-semibold">Verificare în doi pași</h2>
              <p className="mt-1 text-sm text-muted">
                {useRecovery
                  ? "Introduceți unul dintre codurile de recuperare nefolosite."
                  : "Introduceți codul de 6 cifre din aplicația de autentificare."}
              </p>
            </div>
            <Field label={useRecovery ? "Cod de recuperare" : "Cod de verificare"} htmlFor="code">
              <Input
                id="code"
                autoComplete="one-time-code"
                inputMode={useRecovery ? "text" : "numeric"}
                pattern={useRecovery ? undefined : "[0-9 ]*"}
                maxLength={useRecovery ? 32 : 7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
                className="font-mono tracking-widest"
              />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" loading={busy} disabled={!code.trim()}>
              Verifică
            </Button>
            <div className="flex items-center justify-between text-sm">
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => {
                  setUseRecovery((v) => !v);
                  setCode("");
                  setError(null);
                }}
              >
                {useRecovery ? "Folosește codul din aplicație" : "Folosește un cod de recuperare"}
              </button>
              <button
                type="button"
                className="text-muted hover:text-fg"
                onClick={() => {
                  setMfaToken(null);
                  setCode("");
                  setError(null);
                }}
              >
                Înapoi
              </button>
            </div>
          </form>
        )}
      </Card>
      <p className="mt-4 text-center text-xs text-muted">Cont privat de administrator. Înregistrarea publică nu este disponibilă.</p>
    </div>
  );
}

function errorMessageFor(err: unknown): string {
  const msg = errorMessage(err);
  if (/^HTTP 401$/.test(msg) || /unauthori[sz]ed|invalid credentials/i.test(msg)) return "E-mail sau parolă incorecte.";
  return msg;
}
