import { execFileSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import { loadEnvConfig } from '@next/env';

const STORE_ENV = [
  'REDIS_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN',
];

async function main() {
  if (process.getuid?.() !== 0 || !process.stdout.isTTY) {
    throw new Error('Run as root in an interactive terminal on HostBrr.');
  }
  const pid = execFileSync('systemctl', ['show', 'market-live-web.service', '-p', 'MainPID', '--value'], { encoding: 'utf8' }).trim();
  if (!/^[1-9]\d*$/.test(pid)) throw new Error('Market web service has no running process.');
  const appDir = readlinkSync(`/proc/${pid}/cwd`);
  if (appDir !== process.cwd()) throw new Error('Run from the working directory of market-live-web.service.');

  const runtime = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
  for (const name of STORE_ENV) {
    delete process.env[name];
    const entry = runtime.find((item) => item.startsWith(`${name}=`));
    if (entry) process.env[name] = entry.slice(name.length + 1);
  }
  loadEnvConfig(appDir, false);

  const { resetAdminPassword } = await import('../lib/admin-password');
  const password = await resetAdminPassword();
  process.stdout.write(`New Market administrator password (save it now):\n${password}\n`, () => process.exit(0));
}

main().catch((error: unknown) => {
  // Avoid printing Redis URLs or tokens from underlying errors.
  const message = error instanceof Error ? error.message : '';
  const safe = /^(Run as root|Market web service|Run from|A password change|Persistent Redis)/.test(message);
  process.stderr.write((safe ? message : 'Market administrator password reset failed.') + '\n', () => process.exit(1));
});
