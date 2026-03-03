#!/usr/bin/env node

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PolymarketClient } from './client.js';
import { createServer } from './server.js';
import { CLOB_HOST, POLYGON_CHAIN_ID } from './types.js';
import type { PolymarketConfig } from './types.js';

function env(key: string): string | undefined {
  return process.env[key];
}

function buildConfig(): PolymarketConfig {
  return {
    host: env('POLYMARKET_HOST') ?? CLOB_HOST,
    chainId: POLYGON_CHAIN_ID,
    privateKey: env('POLYMARKET_PRIVATE_KEY'),
    rpcUrl: env('POLYMARKET_RPC_URL'),
    funderAddress: env('POLYMARKET_FUNDER'),
    signatureType: env('POLYMARKET_SIGNATURE_TYPE')
      ? parseInt(env('POLYMARKET_SIGNATURE_TYPE')!, 10)
      : 0,
  };
}

async function main() {
  const config = buildConfig();
  const client = new PolymarketClient(config);
  const server = createServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error('Fatal error starting paean-polymarket-mcp:', error);
  process.exit(1);
});
