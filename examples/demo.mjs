import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { exampleSite } from './site.mjs';

const { server, origin } = await exampleSite();
try {
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const options = process.argv.slice(2);
  if (!options.includes('--json')) console.log('This sample site serves two formats. Look for the missing cache header.\n');
  const proc = spawn(process.execPath, [cli, 'audit', origin, ...options], { stdio: 'inherit' });
  const [code] = await once(proc, 'exit');
  process.exitCode = code ?? 2;
} finally {
  server.close();
}
