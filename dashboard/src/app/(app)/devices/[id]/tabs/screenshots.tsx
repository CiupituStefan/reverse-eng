"use client";

import { useEffect, useState } from "react";
import { Card, CardHeader, Dialog, EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui";
import { apiBlob } from "@/lib/api";
import { formatBytes, formatDateTime } from "@/lib/format";
import { PLATFORM_NOTES } from "@/lib/platform-notes";
import { useScreenshots } from "@/lib/queries";
import type { DeviceDetail, Screenshot } from "@/lib/types";

/** Loads the decrypted image through the API client (so expired sessions refresh) as an object URL. */
function useImageUrl(id: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    apiBlob(`/screenshots/${id}/image`, {}, "image/*")
      .then((b) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(b);
        setUrl(objectUrl);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  return { url, failed };
}

function Thumb({ s, onOpen }: { s: Screenshot; onOpen: () => void }) {
  const { url, failed } = useImageUrl(s.id);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group overflow-hidden rounded-lg border border-border bg-surface-2 text-left hover:border-accent"
    >
      <div className="aspect-video w-full">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={`Captură din ${formatDateTime(s.capturedAt)}`} className="h-full w-full object-cover" />
        ) : failed ? (
          <div className="flex h-full items-center justify-center text-xs text-muted">Imagine indisponibilă</div>
        ) : (
          <Skeleton className="h-full w-full rounded-none" />
        )}
      </div>
      <p className="px-3 py-2 text-xs text-muted">
        {formatDateTime(s.capturedAt)}
        {s.sizeBytes ? ` · ${formatBytes(s.sizeBytes)}` : ""}
      </p>
    </button>
  );
}

function FullImage({ id }: { id: string }) {
  const { url, failed } = useImageUrl(id);
  if (failed) return <p className="text-sm text-danger">Imaginea nu a putut fi încărcată.</p>;
  if (!url) return <Skeleton className="aspect-video w-full" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="Captură de ecran" className="w-full rounded-md" />;
}

export function ScreenshotsTab({ device }: { device: DeviceDetail }) {
  const isWindows = device.platform === "WINDOWS";
  const q = useScreenshots(device.id, isWindows);
  const [open, setOpen] = useState<Screenshot | null>(null);

  if (!isWindows) {
    return (
      <Card>
        <EmptyState title="Indisponibil pe această platformă" description={PLATFORM_NOTES.screenshots} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Notice>
        {PLATFORM_NOTES.screenshots} Fiecare vizualizare a unei imagini este înregistrată în jurnalul de audit.
      </Notice>
      <Card>
        <CardHeader title="Capturi de ecran" description={q.data ? `${q.data.length} capturi` : undefined} />
        <div className="p-4">
          {q.isPending ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="aspect-video w-full" />
              ))}
            </div>
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (q.data?.length ?? 0) === 0 ? (
            <EmptyState title="Nicio captură" description="Trimiteți comanda „Captură de ecran” din fila Comenzi." />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {q.data!.map((s) => (
                <Thumb key={s.id} s={s} onOpen={() => setOpen(s)} />
              ))}
            </div>
          )}
        </div>
      </Card>
      <Dialog open={!!open} onClose={() => setOpen(null)} title={open ? `Captură · ${formatDateTime(open.capturedAt)}` : ""} wide>
        {open && <FullImage id={open.id} />}
      </Dialog>
    </div>
  );
}
