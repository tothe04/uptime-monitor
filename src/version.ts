import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

/** Identifies the running build; GIT_SHA is baked into the image. */
export const buildInfo = { version: manifest.version, revision: process.env.GIT_SHA || 'unknown' };
