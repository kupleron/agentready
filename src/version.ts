import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const packageJsonUrl = new URL('../package.json', import.meta.url);
const packageJson = JSON.parse(await readFile(fileURLToPath(packageJsonUrl), 'utf8')) as { version: string };

export const version = packageJson.version;
