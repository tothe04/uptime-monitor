// Runs OpenTofu and kubectl for the local cluster inside a toolbox container (the host only needs Docker).
//   node scripts/infra.ts up              create the cluster, Argo CD and the secrets (idempotent)
//   node scripts/infra.ts plan            show what `up` would change
//   node scripts/infra.ts down            destroy everything, including the cluster
//   node scripts/infra.ts tofu <args...>  any other OpenTofu command, e.g. `tofu output -raw staging_api_token`
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const image = 'uptime-monitor-toolbox:1';
const [command, ...rest] = process.argv.slice(2);

function docker(args: string[], quiet = false): void {
  const result = spawnSync('docker', args, { stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function tofu(args: string[]): void {
  mkdirSync(resolve(root, 'infra/.kube'), { recursive: true });
  const user = process.getuid && process.getgid ? ['-e', `LOCAL_UID=${process.getuid()}`, '-e', `LOCAL_GID=${process.getgid()}`] : [];
  docker([
    'run', '--rm', '--network', 'host',
    '-v', '/var/run/docker.sock:/var/run/docker.sock',
    '-v', `${root}:/work`, '-w', '/work/infra/tofu',
    ...user,
    image, 'tofu', ...args,
  ]);
}

if (!command || !['up', 'plan', 'down', 'tofu'].includes(command)) {
  console.error('usage: node scripts/infra.ts <up|plan|down|tofu <args...>>');
  process.exit(2);
}

docker(['build', '-q', '-t', image, resolve(root, 'infra/toolbox')], true);
if (command === 'up') {
  tofu(['init', '-input=false']);
  tofu(['apply', '-input=false', '-auto-approve']);
} else if (command === 'plan') {
  tofu(['init', '-input=false']);
  tofu(['plan', '-input=false']);
} else if (command === 'down') {
  tofu(['destroy', '-input=false', '-auto-approve']);
} else {
  tofu(rest);
}
