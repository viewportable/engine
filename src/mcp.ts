#!/usr/bin/env node
import { mcpLogger } from './mcp-diagnostics.js';

// Reserve stdout for the MCP transport, including accidental console.log calls.
globalThis.console = mcpLogger();
const { serveStdio } = await import('@modelcontextprotocol/server/stdio');
const { createViewportableMcpServer } = await import('./mcp-server.js');

console.info('Viewportable Engine MCP server running on stdio');
void serveStdio(() => createViewportableMcpServer());
