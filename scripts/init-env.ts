// Creates .env with random local secrets. Never overwrites an existing file.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const secret = () => randomBytes(24).toString('hex');
try {
  writeFileSync('.env', `POSTGRES_PASSWORD=${secret()}\nAPI_TOKEN=${secret()}\n`, { flag: 'wx' });
  console.log('.env created');
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  console.log('.env already exists, left unchanged');
}
