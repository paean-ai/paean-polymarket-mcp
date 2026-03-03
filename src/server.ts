import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { PolymarketClient } from './client.js';

const SIDE_ENUM = z.enum(['BUY', 'SELL']);
const ORDER_TYPE_ENUM = z.enum(['GTC', 'GTD', 'FOK', 'FAK']);

export function createServer(client: PolymarketClient): McpServer {
  const server = new McpServer({
    name: 'paean-polymarket-mcp',
    version: '0.1.0',
  });

  function ok(data: unknown) {
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    };
  }

  function err(message: string) {
    return {
      content: [{ type: 'text' as const, text: message }],
      isError: true as const,
    };
  }

  // ── Tool 1: search_markets ──────────────────────────────────────────────

  server.tool(
    'search_markets',
    'Search Polymarket prediction markets by keyword. Returns events with their markets, outcomes, prices, and volumes. Use this to discover tradeable markets.',
    {
      query: z.string().optional().describe('Search keyword to filter markets by title.'),
      active: z.boolean().optional().describe('Filter by active status. Default: true.'),
      closed: z.boolean().optional().describe('Filter by closed status. Default: false.'),
      limit: z.number().int().min(1).max(100).optional().describe('Max results to return (1-100). Default: 20.'),
      offset: z.number().int().min(0).optional().describe('Pagination offset.'),
      tag: z.string().optional().describe('Filter by tag (e.g. "politics", "crypto", "sports").'),
    },
    async (args) => {
      try {
        const results = await client.searchMarkets({
          query: args.query,
          active: args.active ?? true,
          closed: args.closed ?? false,
          limit: args.limit ?? 20,
          offset: args.offset,
          tag: args.tag,
        });
        return ok({
          count: Array.isArray(results) ? results.length : 0,
          events: results,
        });
      } catch (e) {
        return err(`Error searching markets: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 2: get_market ──────────────────────────────────────────────────

  server.tool(
    'get_market',
    'Get detailed information about a specific Polymarket market by its condition ID. Returns question, outcomes, token IDs, prices, volume, tick size, and neg risk flag. Use search_markets first to find condition IDs.',
    {
      condition_id: z.string().describe('The condition ID of the market (hex string, e.g. "0x...").'),
    },
    async (args) => {
      try {
        const market = await client.getMarket(args.condition_id);
        return ok(market);
      } catch (e) {
        return err(`Error fetching market: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 3: get_orderbook ───────────────────────────────────────────────

  server.tool(
    'get_orderbook',
    'Get the order book (bids and asks) for a specific outcome token. Returns price levels, sizes, spread, and last trade price. Use get_market to find token IDs.',
    {
      token_id: z.string().describe('The token ID of the outcome token to query.'),
    },
    async (args) => {
      try {
        const book = await client.getOrderBook(args.token_id);
        return ok(book);
      } catch (e) {
        return err(`Error fetching order book: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 4: get_market_prices ───────────────────────────────────────────

  server.tool(
    'get_market_prices',
    'Get the current midpoint price, spread, and last trade price for an outcome token. Useful for quick price checks and arbitrage analysis.',
    {
      token_id: z.string().describe('The token ID of the outcome token.'),
    },
    async (args) => {
      try {
        const [midpoint, spread, lastTrade] = await Promise.all([
          client.getMidpoint(args.token_id),
          client.getSpread(args.token_id),
          client.getLastTradePrice(args.token_id),
        ]);
        return ok({
          token_id: args.token_id,
          midpoint,
          spread,
          last_trade_price: lastTrade,
        });
      } catch (e) {
        return err(`Error fetching prices: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 5: get_price_history ───────────────────────────────────────────

  server.tool(
    'get_price_history',
    'Get historical price data for a market. Useful for trend analysis, backtesting, and identifying arbitrage opportunities. Returns timestamps and prices.',
    {
      market: z.string().optional().describe('Condition ID of the market.'),
      start_ts: z.number().int().optional().describe('Start timestamp (Unix seconds).'),
      end_ts: z.number().int().optional().describe('End timestamp (Unix seconds).'),
      fidelity: z.number().int().optional().describe('Number of data points to return.'),
      interval: z.enum(['max', '1w', '1d', '6h', '1h']).optional().describe('Time interval. Default: "1d".'),
    },
    async (args) => {
      try {
        const history = await client.getPriceHistory({
          market: args.market,
          startTs: args.start_ts,
          endTs: args.end_ts,
          fidelity: args.fidelity,
          interval: args.interval,
        });
        return ok({
          market: args.market,
          interval: args.interval ?? '1d',
          data_points: history.length,
          prices: history,
        });
      } catch (e) {
        return err(`Error fetching price history: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 6: get_wallet_address ──────────────────────────────────────────

  server.tool(
    'get_wallet_address',
    'Get the configured Polygon wallet address used for Polymarket trading. Also returns the funder/proxy address if configured. Addresses are safe to share; private keys are never exposed.',
    {},
    async () => {
      const address = client.getWalletAddress();
      const funder = client.getFunderAddress();
      return ok({
        address: address ?? 'Not configured (no private key set — read-only mode)',
        funder_address: funder ?? 'Not configured (using wallet address directly)',
        chain: 'Polygon',
        chain_id: 137,
      });
    },
  );

  // ── Tool 7: get_balance ─────────────────────────────────────────────────

  server.tool(
    'get_balance',
    'Get the USDC collateral balance and allowance on Polymarket. Requires a configured wallet. Balance is in USDC (6 decimals).',
    {},
    async () => {
      try {
        const result = await client.getBalance();
        const rawBalance = result.balance ?? '0';
        const rawAllowance = result.allowance ?? '0';
        const balanceNum = parseFloat(rawBalance) / 1e6;
        const allowanceNum = parseFloat(rawAllowance) / 1e6;
        return ok({
          balance_raw: rawBalance,
          balance_usdc: isNaN(balanceNum) ? '0.00' : balanceNum.toFixed(2),
          allowance_raw: rawAllowance,
          allowance_usdc: isNaN(allowanceNum) ? '0.00' : allowanceNum.toFixed(2),
        });
      } catch (e) {
        return err(`Error fetching balance: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 8: get_positions ───────────────────────────────────────────────

  server.tool(
    'get_positions',
    'Get current open positions on Polymarket. Returns tokens held, sizes, entry prices, and current values. Uses the Polymarket Data API.',
    {
      address: z.string().optional().describe('Wallet address to query. Defaults to configured wallet.'),
    },
    async (args) => {
      try {
        const positions = await client.getPositions(args.address);
        return ok(positions);
      } catch (e) {
        return err(`Error fetching positions: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 9: create_order ────────────────────────────────────────────────

  server.tool(
    'create_order',
    'Place an order on Polymarket. For limit orders (GTC/GTD), specify price (0-1) and size (number of shares). For market orders (FOK/FAK), specify price and amount in USDC. The order is signed locally and posted to the CLOB. Always check get_orderbook first to see current prices.',
    {
      token_id: z.string().describe('Token ID of the outcome to trade. Get this from get_market.'),
      price: z.number().min(0.001).max(0.999).describe('Order price between 0.001 and 0.999. For YES tokens, 0.6 means 60% probability.'),
      size: z.number().positive().describe('For limit orders: number of shares. For market BUY: USDC amount. For market SELL: shares to sell.'),
      side: SIDE_ENUM.describe('BUY or SELL.'),
      order_type: ORDER_TYPE_ENUM.optional().describe('GTC (Good-Til-Cancelled), GTD (Good-Til-Date), FOK (Fill-Or-Kill), FAK (Fill-And-Kill). Default: GTC.'),
      expiration: z.number().int().optional().describe('Unix timestamp for GTD order expiration.'),
    },
    async (args) => {
      if (!client.getWalletAddress()) {
        return err('No wallet configured. Set POLYMARKET_PRIVATE_KEY to place orders.');
      }
      try {
        const result = await client.createOrder({
          tokenId: args.token_id,
          price: args.price,
          size: args.size,
          side: args.side,
          orderType: args.order_type,
          expiration: args.expiration,
        });
        return ok(result);
      } catch (e) {
        return err(`Order failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 10: cancel_order ───────────────────────────────────────────────

  server.tool(
    'cancel_order',
    'Cancel an open order by its order ID. Use get_open_orders to find order IDs.',
    {
      order_id: z.string().describe('The order ID to cancel.'),
    },
    async (args) => {
      try {
        const result = await client.cancelOrder(args.order_id);
        return ok(result);
      } catch (e) {
        return err(`Cancel failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 11: get_open_orders ────────────────────────────────────────────

  server.tool(
    'get_open_orders',
    'List all open (resting) orders. Optionally filter by market condition ID or token ID.',
    {
      market: z.string().optional().describe('Filter by market condition ID.'),
      asset_id: z.string().optional().describe('Filter by token ID.'),
    },
    async (args) => {
      try {
        const orders = await client.getOpenOrders({
          market: args.market,
          asset_id: args.asset_id,
        });
        return ok({
          count: orders.length,
          orders,
        });
      } catch (e) {
        return err(`Error fetching open orders: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 12: get_trades ─────────────────────────────────────────────────

  server.tool(
    'get_trades',
    'Get trade history for the configured wallet. Returns executed trades with prices, sizes, fees, and timestamps.',
    {
      market: z.string().optional().describe('Filter by market condition ID.'),
      asset_id: z.string().optional().describe('Filter by token ID.'),
      before: z.string().optional().describe('Cursor for pagination (get trades before this ID).'),
      after: z.string().optional().describe('Cursor for pagination (get trades after this ID).'),
    },
    async (args) => {
      try {
        const trades = await client.getTrades({
          market: args.market,
          asset_id: args.asset_id,
          before: args.before,
          after: args.after,
        });
        return ok({
          count: trades.length,
          trades,
        });
      } catch (e) {
        return err(`Error fetching trades: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 13: derive_api_key ─────────────────────────────────────────────

  server.tool(
    'derive_api_key',
    'Derive or create Polymarket CLOB API credentials from the configured wallet. This is typically done automatically on first trading call, but can be used explicitly for debugging or setup verification. Requires a private key.',
    {},
    async () => {
      try {
        const creds = await client.deriveApiKey();
        return ok({
          status: 'API credentials derived successfully',
          api_key: creds.key,
          note: 'Secret and passphrase are stored internally and used automatically for authenticated requests.',
        });
      } catch (e) {
        return err(`Error deriving API key: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  return server;
}
