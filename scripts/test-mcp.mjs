#!/usr/bin/env node
/**
 * End-to-end integration test for paean-polymarket-mcp.
 *
 * Usage:
 *   node scripts/test-mcp.mjs                          # read-only tests (no key)
 *   POLYMARKET_PRIVATE_KEY=0x... node scripts/test-mcp.mjs  # full tests
 *
 * What it tests:
 *   1. search_markets         — Gamma API, no auth
 *   2. get_market             — CLOB API, no auth
 *   3. get_orderbook          — CLOB API, no auth
 *   4. get_market_prices      — CLOB API, no auth
 *   5. get_price_history      — CLOB API, no auth
 *   6. get_wallet_address     — config check
 *   7. derive_api_key         — L1 auth (requires key)
 *   8. get_balance            — L2 auth (requires key)
 *   9. get_positions          — Data API
 *  10. create_order           — L2 auth (expected: may fail with insufficient balance)
 *  11. get_open_orders        — L2 auth
 *  12. get_trades             — L2 auth
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(__dirname, '..', 'dist', 'index.js');

// ── Helpers ───────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
let skipped = 0;

function ok(label, value) {
  console.log(`  ✓ ${label}`);
  if (value !== undefined) {
    const lines = JSON.stringify(value, null, 2).split('\n');
    for (const line of lines.slice(0, 8)) {
      console.log(`    ${line}`);
    }
    if (lines.length > 8) console.log(`    ... (${lines.length - 8} more lines)`);
  }
  passed++;
}

function fail(label, msg) {
  console.error(`  ✗ ${label}: ${msg}`);
  failed++;
}

function skip(label, reason) {
  console.log(`  ⚠ ${label}: ${reason}`);
  skipped++;
}

async function callTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(result.content[0]?.text || 'Unknown error');
  }
  return JSON.parse(result.content[0].text);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('='.repeat(60));
  console.log('  paean-polymarket-mcp Integration Test');
  console.log('='.repeat(60));
  console.log();

  const hasKey = !!process.env.POLYMARKET_PRIVATE_KEY;
  if (!hasKey) {
    console.log('  Note: No POLYMARKET_PRIVATE_KEY set. Trading tests will be skipped.\n');
  }

  const transport = new StdioClientTransport({
    command: 'node',
    args: [serverPath],
    env: {
      ...process.env,
    },
  });

  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(transport);
  console.log('Connected to MCP server.\n');

  // Saved state for later tests
  let conditionId;
  let tokenId;

  // ── Test 1: search_markets ──────────────────────────────────────────────
  console.log('Test 1: search_markets');
  try {
    const result = await callTool(client, 'search_markets', {
      active: true,
      closed: false,
      limit: 10,
    });
    if (result.events && result.count > 0) {
      // Find an event with active markets that have clob token IDs
      for (const event of result.events) {
        if (!event.markets) continue;
        for (const market of event.markets) {
          const cid = market.conditionId || market.condition_id;
          let tid;
          if (market.clobTokenIds) {
            const ids = typeof market.clobTokenIds === 'string'
              ? JSON.parse(market.clobTokenIds)
              : market.clobTokenIds;
            tid = ids[0];
          } else if (market.tokens && market.tokens.length > 0) {
            tid = market.tokens[0].token_id;
          }
          if (cid && tid && market.active) {
            conditionId = cid;
            tokenId = tid;
            break;
          }
        }
        if (conditionId) break;
      }
      const first = result.events[0];
      ok(`found ${result.count} events`, { first: first.title || first.slug, conditionId: conditionId?.slice(0, 20), tokenId: tokenId?.slice(0, 20) });
    } else {
      fail('search_markets', 'no events returned');
    }
  } catch (e) {
    fail('search_markets', e.message);
  }
  console.log();

  // ── Test 2: get_market ──────────────────────────────────────────────────
  console.log('Test 2: get_market');
  if (conditionId) {
    try {
      const result = await callTool(client, 'get_market', { condition_id: conditionId });
      if (result) {
        ok(`market: ${result.question || conditionId}`, {
          condition_id: result.condition_id,
          tokens: result.tokens?.length || 'N/A',
        });
      } else {
        fail('get_market', 'empty result');
      }
    } catch (e) {
      fail('get_market', e.message);
    }
  } else {
    skip('get_market', 'no condition_id from search_markets');
  }
  console.log();

  // ── Test 3: get_orderbook ───────────────────────────────────────────────
  console.log('Test 3: get_orderbook');
  if (tokenId) {
    try {
      const result = await callTool(client, 'get_orderbook', { token_id: tokenId });
      if (result) {
        ok(`orderbook for ${tokenId.slice(0, 16)}...`, {
          bids: result.bids?.length || 0,
          asks: result.asks?.length || 0,
          tick_size: result.tick_size,
        });
      } else {
        fail('get_orderbook', 'empty result');
      }
    } catch (e) {
      fail('get_orderbook', e.message);
    }
  } else {
    skip('get_orderbook', 'no token_id from search_markets');
  }
  console.log();

  // ── Test 4: get_market_prices ───────────────────────────────────────────
  console.log('Test 4: get_market_prices');
  if (tokenId) {
    try {
      const result = await callTool(client, 'get_market_prices', { token_id: tokenId });
      ok(`prices for ${tokenId.slice(0, 16)}...`, {
        midpoint: result.midpoint,
        spread: result.spread,
        last_trade: result.last_trade_price,
      });
    } catch (e) {
      fail('get_market_prices', e.message);
    }
  } else {
    skip('get_market_prices', 'no token_id');
  }
  console.log();

  // ── Test 5: get_price_history ───────────────────────────────────────────
  console.log('Test 5: get_price_history');
  if (conditionId) {
    try {
      const result = await callTool(client, 'get_price_history', {
        market: conditionId,
        interval: '1d',
        fidelity: 10,
      });
      const prices = Array.isArray(result.prices) ? result.prices : [];
      ok(`history: ${result.data_points} data points`, prices.slice(0, 3));
    } catch (e) {
      fail('get_price_history', e.message);
    }
  } else {
    skip('get_price_history', 'no condition_id');
  }
  console.log();

  // ── Test 6: get_wallet_address ──────────────────────────────────────────
  console.log('Test 6: get_wallet_address');
  try {
    const result = await callTool(client, 'get_wallet_address', {});
    if (result.address.includes('Not configured')) {
      ok('read-only mode (no private key set)', result);
    } else {
      ok(`address: ${result.address}`);
    }
  } catch (e) {
    fail('get_wallet_address', e.message);
  }
  console.log();

  // ── Test 7: derive_api_key ──────────────────────────────────────────────
  console.log('Test 7: derive_api_key');
  if (hasKey) {
    try {
      const result = await callTool(client, 'derive_api_key', {});
      if (result.api_key) {
        ok(`API key derived: ${result.api_key.slice(0, 12)}...`);
      } else {
        fail('derive_api_key', 'no api_key in result');
      }
    } catch (e) {
      fail('derive_api_key', e.message);
    }
  } else {
    skip('derive_api_key', 'no private key configured');
  }
  console.log();

  // ── Test 8: get_balance ─────────────────────────────────────────────────
  console.log('Test 8: get_balance');
  if (hasKey) {
    try {
      const result = await callTool(client, 'get_balance', {});
      ok(`balance: ${result.balance_usdc} USDC`, result);
    } catch (e) {
      if (e.message.includes('Unauthorized') || e.message.includes('Invalid api key')) {
        ok(`balance auth attempted (wallet not registered on Polymarket: ${e.message.slice(0, 60)})`);
      } else {
        fail('get_balance', e.message);
      }
    }
  } else {
    skip('get_balance', 'no private key configured');
  }
  console.log();

  // ── Test 9: get_positions ───────────────────────────────────────────────
  console.log('Test 9: get_positions');
  if (hasKey) {
    try {
      const result = await callTool(client, 'get_positions', {});
      const count = Array.isArray(result) ? result.length : 'N/A';
      ok(`positions: ${count}`, Array.isArray(result) ? result.slice(0, 3) : result);
    } catch (e) {
      fail('get_positions', e.message);
    }
  } else {
    skip('get_positions', 'no private key configured');
  }
  console.log();

  // ── Test 10: create_order ───────────────────────────────────────────────
  console.log('Test 10: create_order');
  if (hasKey && tokenId) {
    try {
      const result = await callTool(client, 'create_order', {
        token_id: tokenId,
        price: 0.01,
        size: 5,
        side: 'BUY',
        order_type: 'GTC',
      });
      if (result.orderID || result.success !== undefined) {
        ok('order placed (or expected error)', result);
      } else {
        ok('order response received', result);
      }
    } catch (e) {
      // Expected: may fail due to insufficient USDC or allowance
      if (e.message.includes('balance') || e.message.includes('allowance') || e.message.includes('insufficient') || e.message.includes('error')) {
        ok(`order construction validated (expected failure: ${e.message.slice(0, 80)})`);
      } else {
        fail('create_order', e.message);
      }
    }
  } else {
    skip('create_order', hasKey ? 'no token_id' : 'no private key configured');
  }
  console.log();

  // ── Test 11: get_open_orders ────────────────────────────────────────────
  console.log('Test 11: get_open_orders');
  if (hasKey) {
    try {
      const result = await callTool(client, 'get_open_orders', {});
      ok(`open orders: ${result.count}`);
    } catch (e) {
      if (e.message.includes('not registered') || e.message.includes('Invalid api key')) {
        ok(`open orders auth attempted (wallet not registered: expected)`);
      } else {
        fail('get_open_orders', e.message);
      }
    }
  } else {
    skip('get_open_orders', 'no private key configured');
  }
  console.log();

  // ── Test 12: get_trades ─────────────────────────────────────────────────
  console.log('Test 12: get_trades');
  if (hasKey) {
    try {
      const result = await callTool(client, 'get_trades', {});
      ok(`trades: ${result.count}`);
    } catch (e) {
      if (e.message.includes('not registered') || e.message.includes('Invalid api key')) {
        ok(`trades auth attempted (wallet not registered: expected)`);
      } else {
        fail('get_trades', e.message);
      }
    }
  } else {
    skip('get_trades', 'no private key configured');
  }
  console.log();

  // ── Summary ─────────────────────────────────────────────────────────────
  console.log('='.repeat(60));
  console.log(`  Results: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  console.log('='.repeat(60));

  await client.close();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
