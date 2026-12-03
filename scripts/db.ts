// Backup and restore of the PostgreSQL database. See docs/restore.md.
//   node scripts/db.ts backup <compose|staging|production>                 prints the path of the new file
//   node scripts/db.ts restore <compose|staging|production> <file> --yes   replaces the current data
// The dump is passed through file descriptors, not through the shell, so it stays intact on Windows too.
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const [action, target, file, confirmation] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!['backup', 'restore'].includes(action ?? '') || !['compose', 'staging', 'production'].includes(target ?? '')) {
  fail('usage: node scripts/db.ts backup <compose|staging|production>\n       node scripts/db.ts restore <target> <file> --yes');
}

/** Runs a PostgreSQL tool inside the database container of the target. */
function inDatabase(tool: string[], stdin: number | 'ignore', stdout: number | 'inherit'): boolean {
  const [program, args] = target === 'compose'
    ? ['docker', ['compose', 'exec', '-T', 'db', ...tool]]
    : ['kubectl', ['-n', `monitor-${target}`, 'exec', '-i', 'postgres-0', '-c', 'postgres', '--', ...tool]];
  const env = { ...process.env, KUBECONFIG: process.env.KUBECONFIG ?? join(root, 'infra', '.kube', 'config') };
  return spawnSync(program, args, { cwd: root, env, stdio: [stdin, stdout, 'inherit'] }).status === 0;
}

/** Custom-format dumps start with these bytes. */
function isDump(path: string): boolean {
  const header = Buffer.alloc(5);
  const fd = openSync(path, 'r');
  readSync(fd, header, 0, 5, 0);
  closeSync(fd);
  return header.toString() === 'PGDMP';
}

if (action === 'backup') {
  mkdirSync(join(root, 'backups'), { recursive: true }); // git-ignored: dumps contain user data
  const path = join(root, 'backups', `${target}-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
  const fd = openSync(path, 'wx');
  const ok = inDatabase(['pg_dump', '-U', 'monitor', '-d', 'monitor', '--format=custom'], 'ignore', fd);
  closeSync(fd);
  if (!ok || !isDump(path)) {
    rmSync(path);
    fail('backup failed');
  }
  console.error(`${statSync(path).size} bytes written`);
  console.log(relative(root, path));
} else {
  if (!file) fail('restore needs the dump file');
  if (confirmation !== '--yes') fail(`restore replaces all data of "${target}"; add --yes to do it`);
  const path = resolve(root, file);
  if (!isDump(path)) fail(`${file} is not a database dump made by this script`);
  const fd = openSync(path, 'r');
  // One transaction: either the whole dump is restored or nothing changes.
  const ok = inDatabase(
    ['pg_restore', '-U', 'monitor', '-d', 'monitor', '--clean', '--if-exists', '--single-transaction', '--exit-on-error'],
    fd, 'inherit',
  );
  closeSync(fd);
  if (!ok) fail('restore failed; the database was not changed');
  console.error('restore finished');
}
