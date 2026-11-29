"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { qk } from "@/lib/queries";

export const MIN_PASSWORD = 12;

export function validatePasswordChange(current: string, next: string, confirm: string): string | null {
  if (!current) return "Introduceți parola curentă.";
  if (next.length < MIN_PASSWORD) return `Parola nouă trebuie să aibă cel puțin ${MIN_PASSWORD} caractere.`;
  if (next === current) return "Parola nouă trebuie să difere de cea curentă.";
  if (next !== confirm) return "Parolele nu coincid.";
  return null;
}

export function PasswordSettings() {
  const toast = useToast();
  const qc = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => api("/auth/password", { method: "POST", body: { currentPassword: current, newPassword: next } }),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
      void qc.invalidateQueries({ queryKey: qk.sessions });
      toast("Parola a fost schimbată. Celelalte sesiuni au fost închise.", "success");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Card>
      <CardHeader title="Schimbă parola" description={`Minimum ${MIN_PASSWORD} caractere. Celelalte sesiuni vor fi închise.`} />
      <form
        className="flex flex-col gap-4 p-4 sm:p-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const err = validatePasswordChange(current, next, confirm);
          setError(err);
          if (!err) change.mutate();
        }}
      >
        <Field label="Parola curentă" htmlFor="pw-cur">
          <Input id="pw-cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="Parola nouă" htmlFor="pw-new">
          <Input id="pw-new" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirmă parola nouă" htmlFor="pw-confirm">
          <Input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div>
          <Button type="submit" variant="primary" loading={change.isPending}>
            Schimbă parola
          </Button>
        </div>
      </form>
    </Card>
  );
}
