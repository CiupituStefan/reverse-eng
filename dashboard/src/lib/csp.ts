/**
 * Builds the Content-Security-Policy for the dashboard.
 * Kept free of Next imports so it can be unit-tested.
 */
export function tileOrigins(tileUrl: string | undefined): string[] {
  const url = tileUrl || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  try {
    // "{s}.tile.example.org" → "*.tile.example.org"
    const normalised = url
      .replace(/\{s\}/g, "subdomain-wildcard")
      .replace(/\{[a-z]+\}/gi, "0");
    const u = new URL(normalised);
    const host = u.host.replace("subdomain-wildcard", "*");
    return [`${u.protocol}//${host}`];
  } catch {
    return [];
  }
}

export interface CspOptions {
  nonce: string;
  dev: boolean;
  tileUrl?: string;
  socketUrl?: string;
}

export function buildCsp({ nonce, dev, tileUrl, socketUrl }: CspOptions): string {
  const tiles = tileOrigins(tileUrl).join(" ");
  const connect = ["'self'"];
  if (socketUrl) {
    try {
      const u = new URL(socketUrl);
      connect.push(u.origin, `${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`);
    } catch {
      /* ignore invalid */
    }
  }
  if (dev) connect.push("ws:", "wss:"); // HMR
  const directives: Record<string, string> = {
    "default-src": "'self'",
    "script-src": `'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Leaflet and Recharts position elements with inline style attributes.
    "style-src": "'self' 'unsafe-inline'",
    "img-src": `'self' data: blob: ${tiles}`.trim(),
    "font-src": "'self'",
    "connect-src": connect.join(" "),
    "frame-ancestors": "'none'",
    "form-action": "'self'",
    "base-uri": "'self'",
    "object-src": "'none'",
    "worker-src": "'self' blob:",
  };
  return Object.entries(directives)
    .map(([k, v]) => (v ? `${k} ${v}` : k))
    .join("; ");
}
