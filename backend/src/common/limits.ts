/**
 * Per-route rate limits for sensitive endpoints (login, MFA, enrolment).
 * Read once at startup; override with AUTH_RATE_LIMIT_PER_MINUTE.
 */
export const strictLimit = () => ({ default: { limit: Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE ?? 10), ttl: 60_000 } });
