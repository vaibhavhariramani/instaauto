import { readFile } from 'node:fs/promises';

const seed = await readFile(
  new URL('../apps/functions/src/demo/seedDemo.ts', import.meta.url),
  'utf8',
);
const read = (name) => seed.match(new RegExp(`export const ${name} = '([^']+)'`))[1];

/** Sign-in details of the sample account, read from the code that creates it. */
export const sampleAccount = { email: read('DEMO_EMAIL'), password: read('DEMO_PASSWORD') };
