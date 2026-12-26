import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const script = fileURLToPath(new URL('../serve.py', import.meta.url));

test('server prints its address and suggests another port on a second launch', async (t) => {
  const server = spawn(python, [script, '0']);
  t.after(() => server.kill());
  const lines = createInterface({ input: server.stdout });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) });
  const address = new URL(line);
  assert.equal(address.hostname, '127.0.0.1');
  assert.ok(Number(address.port) > 0);
  const response = await fetch(address, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  await response.body.cancel();

  const second = spawnSync(python, [script, address.port], { encoding: 'utf8', timeout: 5000 });
  assert.equal(second.status, 1);
  assert.equal(second.stdout, '');
  assert.match(second.stderr.trim(), /^Port \d+ is in use, so try python3? serve\.py \d+\.$/);
  assert.ok(second.stderr.startsWith('Port ' + address.port + ' '));
});
