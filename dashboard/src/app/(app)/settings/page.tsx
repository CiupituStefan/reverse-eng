"use client";

import { GeneralSettings } from "./general";
import { MfaSettings } from "./mfa";
import { PasswordSettings } from "./password";
import { SessionsSettings } from "./sessions";
import { PageHeader } from "@/components/ui";

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Setări" description="Retenția datelor, alerte și securitatea contului de administrator." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <GeneralSettings />
        <div className="flex flex-col gap-6">
          <PasswordSettings />
          <MfaSettings />
        </div>
        <div className="xl:col-span-2">
          <SessionsSettings />
        </div>
      </div>
    </>
  );
}
