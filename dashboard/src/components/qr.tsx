"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Skeleton } from "./ui";

/** Renders a QR code client-side as a data: URL image (no third-party service). */
export function QrImage({ value, size = 200, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
    };
  }, [value, size]);
  if (err) return <p className="text-sm text-danger">Nu am putut genera codul QR.</p>;
  if (!src) return <Skeleton className="rounded-lg" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} width={size} height={size} alt={label} className="rounded-lg border border-border bg-white p-2" />
  );
}
