import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';

const cli = resolve('dist/cli.mjs');
const env = { ...process.env, NO_COLOR: '1' };

for (const command of ['scan', 'compare']) {
  const result = spawnSync(process.execPath, [cli, command, '--help'], {
    encoding: 'utf8',
    env,
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`viewportable ${command}`));
}

async function verifyStdio(args) {
  const child = spawn(process.execPath, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let stderr = '';
  let initialized = false;
  let listed = false;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  function send(message) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  try {
    await new Promise((done, fail) => {
      const timer = setTimeout(() => {
        fail(new Error(`MCP stdio timed out: ${stderr}`));
        child.kill();
      }, 10_000);
      child.once('error', fail);
      child.stdin.on('error', fail);
      child.once('close', (code) => {
        clearTimeout(timer);
        try {
          assert.equal(code, 0, stderr);
          assert.ok(initialized && listed, 'MCP initialize and tools/list must complete');
          done();
        } catch (error) {
          fail(error);
        }
      });
      lines.on('line', (line) => {
        try {
          const message = JSON.parse(line);
          assert.equal(message.jsonrpc, '2.0');
          if (message.id === 1) {
            assert.ok(message.result?.protocolVersion, line);
            initialized = true;
            send({ method: 'notifications/initialized' });
            send({ id: 2, method: 'tools/list', params: {} });
          } else if (message.id === 2) {
            const names = message.result?.tools?.map((tool) => tool.name);
            assert.ok(names?.includes('viewportable_scan'), line);
            assert.ok(names?.includes('viewportable_compare'), line);
            listed = true;
            child.stdin.end();
          } else {
            assert.equal(typeof message.method, 'string', line);
          }
        } catch (error) {
          clearTimeout(timer);
          fail(error);
          child.kill();
        }
      });
      send({
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'viewportable-stdio-smoke', version: '1.0.0' },
        },
      });
    });
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

await verifyStdio([cli, 'mcp']);
await verifyStdio([resolve('dist/mcp.mjs')]);
process.stdout.write('CLI help and both MCP stdio entry points OK\n');
