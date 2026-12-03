import { Console } from 'node:console';

export const MCP_DIAGNOSTIC_LIMIT = 16_384;

export function createMcpDiagnostics(limit = MCP_DIAGNOSTIC_LIMIT) {
  let captured = '';
  let truncated = false;
  return {
    append(chunk: string) {
      const remaining = limit - captured.length;
      if (chunk.length > remaining) truncated = true;
      captured += chunk.slice(0, remaining);
    },
    text() {
      return captured.trim() + (truncated ? '\n[diagnostics truncated]' : '');
    },
  };
}

export function mcpLogger(): Console {
  return new Console({ stdout: process.stderr, stderr: process.stderr });
}
