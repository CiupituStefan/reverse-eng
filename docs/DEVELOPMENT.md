# Development

## Layout

```text
backend/         NestJS API, Prisma schema + migrations, unit & e2e tests
dashboard/       Next.js admin dashboard
android/         Kotlin/Compose agent (Gradle)
ios/             CustosKit (Swift package, Linux-testable) + App (SwiftUI, XcodeGen)
windows/         .NET 8 solution: Agent.Core (cross-platform) + Agent.Windows (WPF) + tests + installer
infrastructure/  docker-compose, Caddyfile, Dockerfiles
scripts/         audit, secrets, backup/restore
docs/            all documentation (API contract is docs/API_DOCUMENTATION.md)
```

## Backend

Prerequisites: Node 22, PostgreSQL 16, Redis 7 (optional).

```bash
cd backend && npm ci && cp .env.example .env
```

Fill in `.env` (secrets from `../scripts/generate-secrets.sh`, two databases: one for dev, one for tests), then:

```bash
npx prisma migrate deploy && npm run build
```

```bash
CUSTOS_ADMIN_PASSWORD='choose-a-long-password' node dist/cli/create-admin.js --email you@example.ro --name "You"
```

```bash
npm run dev
```

API on `http://localhost:4000/api/v1`, Swagger UI on `http://localhost:4000/api/docs`.

Schema changes: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <change>`; commit the generated migration. Never edit an applied migration.

## Dashboard

```bash
cd dashboard && npm ci && npm run dev
```

Opens on `http://localhost:3000`; `/api/*` is proxied to `BACKEND_URL` (default `http://localhost:4000`). See dashboard/README.md.

## Agents

See `android/README.md`, `ios/README.md`, `windows/README.md`.

All agents require **HTTPS**. The only exception is the Android *debug* build, which allows cleartext to `localhost` and `10.0.2.2` (emulator → host). For a real phone during development either use `adb reverse tcp:4000 tcp:4000` and point the app at `http://localhost:4000`, or run the stack behind Caddy with a real certificate (see INSTALLATION.md). The iOS and Windows agents refuse plain `http://`.

## Conventions

- The API contract (`docs/API_DOCUMENTATION.md`) changes first; then backend, then clients.
- Every new event type needs: a schema in `event-schema.ts`, a scope in `consent.ts`, a line in the contract, and the transparency text in `policy-text.ts` (bump `POLICY_VERSION` if the meaning of a scope changes — devices will be asked to re-consent).
- No feature that hides the agent, intercepts communications, or collects without a consented scope will be accepted.
