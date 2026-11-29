/* eslint-disable no-console */
/**
 * Creates (or resets the password of) the single administrator account.
 *
 *   npm run admin:create -- --email you@example.com --name "Your Name"
 *
 * The password is read from the CUSTOS_ADMIN_PASSWORD environment variable or,
 * if absent, prompted for interactively (input hidden). It is never logged.
 */
import { PrismaClient } from '@prisma/client';
import * as readline from 'readline';
import { AuthService } from '../auth/auth.service';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    out._writeToOutput = (s: string) => {
      if (s.includes(question)) out.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

export async function createAdmin(prisma: PrismaClient, opts: { email: string; name: string; password: string; organization?: string; reset?: boolean }) {
  if (opts.password.length < 12) throw new Error('Password must be at least 12 characters');
  const email = opts.email.trim().toLowerCase();
  const passwordHash = await AuthService.hashPassword(opts.password);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (!opts.reset) throw new Error(`User ${email} already exists (use --reset to set a new password)`);
    await prisma.$transaction([
      prisma.user.update({ where: { id: existing.id }, data: { passwordHash, failedLogins: 0, lockedUntil: null, passwordChangedAt: new Date() } }),
      prisma.session.updateMany({ where: { userId: existing.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await prisma.auditLog.create({ data: { organizationId: existing.organizationId, actorType: 'SYSTEM', actorId: existing.id, action: 'admin.password_reset_cli' } });
    return { userId: existing.id, created: false };
  }
  const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (adminCount > 0 && !opts.reset) {
    throw new Error('An administrator already exists. Custos is single-admin; use --reset with that e-mail to recover access.');
  }
  const org = (await prisma.organization.findFirst()) ?? (await prisma.organization.create({ data: { name: opts.organization ?? 'Custos', settings: { create: {} } } }));
  const user = await prisma.user.create({ data: { organizationId: org.id, email, displayName: opts.name, passwordHash, role: 'ADMIN' } });
  await prisma.auditLog.create({ data: { organizationId: org.id, actorType: 'SYSTEM', actorId: user.id, action: 'admin.created_cli' } });
  return { userId: user.id, created: true };
}

async function main() {
  const email = arg('email');
  const name = arg('name') ?? 'Administrator';
  const reset = process.argv.includes('--reset');
  if (!email) {
    console.error('Usage: npm run admin:create -- --email <email> [--name "<name>"] [--org "<organisation>"] [--reset]');
    process.exit(2);
  }
  let password = process.env.CUSTOS_ADMIN_PASSWORD ?? '';
  if (!password) {
    password = await promptHidden('Password (min 12 chars): ');
    const again = await promptHidden('Repeat password: ');
    if (password !== again) {
      console.error('Passwords do not match');
      process.exit(1);
    }
  }
  const prisma = new PrismaClient();
  try {
    const r = await createAdmin(prisma, { email, name, password, organization: arg('org'), reset });
    console.log(r.created ? `Administrator ${email} created.` : `Password for ${email} reset; all sessions revoked.`);
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) void main();
