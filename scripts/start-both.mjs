import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

function loadEnv() {
  const envPath = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [key, ...rest] = trimmed.split('=');
    if (!key) continue;
    const value = rest.join('=').trim();
    if (value && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnv();

const env = {
  ...process.env,
  CLIENT_PORT: process.env.CLIENT_PORT || '3232',
  API_PORT: process.env.API_PORT || '3233',
  API_ORIGIN: process.env.API_ORIGIN || `http://localhost:${process.env.API_PORT || '3233'}`,
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || `http://localhost:${process.env.CLIENT_PORT || '3232'}`,
  ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN || process.env.CLIENT_ORIGIN || `http://localhost:${process.env.CLIENT_PORT || '3232'}`,
};

function run(name, script) {
  const child = spawn(process.execPath, [script], {
    stdio: 'inherit',
    env,
  });
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else if (code && code !== 0) process.exit(code);
  });
  return child;
}

const server = run('server', 'server/index.js');
const client = run('client', 'client/server.js');

function shutdown() {
  server.kill('SIGTERM');
  client.kill('SIGTERM');
  setTimeout(() => process.exit(0), 150);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
