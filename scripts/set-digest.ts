// Reads or changes the image digest of a Kustomize overlay; used by the release automation.
//   node scripts/set-digest.ts <overlay-dir> --show
//   node scripts/set-digest.ts <overlay-dir> sha256:<64 hex>
//   node scripts/set-digest.ts <overlay-dir> --from <other-overlay-dir>    (promotion)
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const line = /^(\s+digest: )(sha256:[0-9a-f]{64})$/m;
export const isDigest = (value: string): boolean => /^sha256:[0-9a-f]{64}$/.test(value);

export function readDigest(kustomization: string): string {
  const match = line.exec(kustomization);
  if (!match) throw new Error('no image digest found');
  return match[2]!;
}

export function writeDigest(kustomization: string, digest: string): string {
  if (!isDigest(digest)) throw new Error(`not an image digest: ${digest}`);
  readDigest(kustomization); // fails if there is not exactly one digest line to replace
  return kustomization.replace(line, `$1${digest}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [overlay, action, source] = process.argv.slice(2);
  if (!overlay || !action) {
    console.error('usage: node scripts/set-digest.ts <overlay-dir> <--show | sha256:... | --from <overlay-dir>>');
    process.exit(2);
  }
  const file = `${overlay}/kustomization.yaml`;
  const text = readFileSync(file, 'utf8');
  if (action === '--show') {
    console.log(readDigest(text));
  } else {
    const digest = action === '--from' ? readDigest(readFileSync(`${source}/kustomization.yaml`, 'utf8')) : action;
    writeFileSync(file, writeDigest(text, digest));
    console.log(`${file}: ${digest}`);
  }
}
