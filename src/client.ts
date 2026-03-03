import { Wallet } from '@ethersproject/wallet';
import {
  ClobClient,
  Side,
  OrderType,
  AssetType,
} from '@polymarket/clob-client';
import type {
  ApiKeyCreds,
  OrderBookSummary,
  OpenOrder,
  Trade,
  MarketPrice,
  BalanceAllowanceResponse,
  PriceHistoryInterval,
} from '@polymarket/clob-client';
import type { PolymarketConfig } from './types.js';
import { GAMMA_API, DATA_API } from './types.js';

export class PolymarketClient {
  private readonly config: PolymarketConfig;
  private readonly signer?: Wallet;
  private l1Client: ClobClient;
  private l2Client?: ClobClient;
  private apiCreds?: ApiKeyCreds;

  constructor(config: PolymarketConfig) {
    this.config = config;

    if (config.privateKey) {
      this.signer = new Wallet(config.privateKey);
    }

    this.l1Client = new ClobClient(
      config.host,
      config.chainId,
      this.signer,
    );
  }

  // ── Auth ─────────────────────────────────────────────────────────────────

  async ensureL2Client(): Promise<ClobClient> {
    if (this.l2Client) return this.l2Client;
    if (!this.signer) {
      throw new Error(
        'No private key configured. Set POLYMARKET_PRIVATE_KEY for trading operations.',
      );
    }

    this.apiCreds = await this.l1Client.createOrDeriveApiKey();
    this.l2Client = new ClobClient(
      this.config.host,
      this.config.chainId,
      this.signer,
      this.apiCreds,
      this.config.signatureType,
      this.config.funderAddress,
    );
    return this.l2Client;
  }

  async deriveApiKey(): Promise<ApiKeyCreds> {
    if (!this.signer) {
      throw new Error('No private key configured. Cannot derive API key.');
    }
    this.apiCreds = await this.l1Client.createOrDeriveApiKey();
    this.l2Client = new ClobClient(
      this.config.host,
      this.config.chainId,
      this.signer,
      this.apiCreds,
      this.config.signatureType,
      this.config.funderAddress,
    );
    return this.apiCreds;
  }

  // ── Wallet ───────────────────────────────────────────────────────────────

  getWalletAddress(): string | undefined {
    return this.signer?.address;
  }

  getFunderAddress(): string | undefined {
    return this.config.funderAddress;
  }

  // ── Market Data (public, no auth) ────────────────────────────────────────

  async searchMarkets(params: {
    query?: string;
    active?: boolean;
    closed?: boolean;
    limit?: number;
    offset?: number;
    tag?: string;
    end_date_min?: string;
    end_date_max?: string;
  }): Promise<unknown[]> {
    const url = new URL(`${GAMMA_API}/events`);
    if (params.query) url.searchParams.set('title', params.query);
    if (params.active !== undefined) url.searchParams.set('active', String(params.active));
    if (params.closed !== undefined) url.searchParams.set('closed', String(params.closed));
    if (params.limit) url.searchParams.set('limit', String(params.limit));
    if (params.offset) url.searchParams.set('offset', String(params.offset));
    if (params.tag) url.searchParams.set('tag', params.tag);
    if (params.end_date_min) url.searchParams.set('end_date_min', params.end_date_min);
    if (params.end_date_max) url.searchParams.set('end_date_max', params.end_date_max);

    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`Gamma API error: ${res.status} ${res.statusText}`);
    return res.json() as Promise<unknown[]>;
  }

  async getMarket(conditionId: string): Promise<unknown> {
    return this.l1Client.getMarket(conditionId);
  }

  async getOrderBook(tokenId: string): Promise<OrderBookSummary> {
    return this.l1Client.getOrderBook(tokenId);
  }

  async getMidpoint(tokenId: string): Promise<unknown> {
    return this.l1Client.getMidpoint(tokenId);
  }

  async getSpread(tokenId: string): Promise<unknown> {
    return this.l1Client.getSpread(tokenId);
  }

  async getPrice(tokenId: string, side: 'BUY' | 'SELL'): Promise<unknown> {
    return this.l1Client.getPrice(tokenId, side);
  }

  async getLastTradePrice(tokenId: string): Promise<unknown> {
    return this.l1Client.getLastTradePrice(tokenId);
  }

  async getPriceHistory(params: {
    market?: string;
    startTs?: number;
    endTs?: number;
    fidelity?: number;
    interval?: string;
  }): Promise<MarketPrice[]> {
    return this.l1Client.getPricesHistory({
      market: params.market,
      startTs: params.startTs,
      endTs: params.endTs,
      fidelity: params.fidelity,
      interval: params.interval as PriceHistoryInterval | undefined,
    });
  }

  async getMarkets(nextCursor?: string): Promise<unknown> {
    return this.l1Client.getMarkets(nextCursor);
  }

  // ── Trading (L2 auth required) ───────────────────────────────────────────

  async getBalance(): Promise<BalanceAllowanceResponse> {
    const client = await this.ensureL2Client();
    const result = await client.getBalanceAllowance({ asset_type: AssetType.COLLATERAL });
    if (result && typeof result === 'object' && 'error' in result) {
      throw new Error((result as unknown as { error: string }).error);
    }
    return result;
  }

  async getPositions(address?: string): Promise<unknown> {
    const wallet = address ?? this.getWalletAddress();
    if (!wallet) throw new Error('No wallet address available.');
    const funder = this.getFunderAddress();
    const queryAddr = funder ?? wallet;

    const url = new URL(`${DATA_API}/positions`);
    url.searchParams.set('user', queryAddr);
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`Data API error: ${res.status} ${res.statusText}`);
    return res.json();
  }

  async createOrder(params: {
    tokenId: string;
    price: number;
    size: number;
    side: 'BUY' | 'SELL';
    orderType?: string;
    expiration?: number;
  }): Promise<unknown> {
    const client = await this.ensureL2Client();
    const side = params.side === 'BUY' ? Side.BUY : Side.SELL;

    const tickSize = await client.getTickSize(params.tokenId);
    const negRisk = await client.getNegRisk(params.tokenId);

    const orderType = (params.orderType ?? 'GTC') as keyof typeof OrderType;
    const ot = OrderType[orderType] ?? OrderType.GTC;

    if (ot === OrderType.FOK || ot === OrderType.FAK) {
      return client.createAndPostMarketOrder(
        {
          tokenID: params.tokenId,
          amount: params.size,
          side,
          price: params.price,
        },
        { tickSize, negRisk },
        ot as OrderType.FOK | OrderType.FAK,
      );
    }

    return client.createAndPostOrder(
      {
        tokenID: params.tokenId,
        price: params.price,
        size: params.size,
        side,
        expiration: params.expiration,
      },
      { tickSize, negRisk },
      ot as OrderType.GTC | OrderType.GTD,
    );
  }

  async cancelOrder(orderId: string): Promise<unknown> {
    const client = await this.ensureL2Client();
    return client.cancelOrder({ orderID: orderId });
  }

  async cancelAll(): Promise<unknown> {
    const client = await this.ensureL2Client();
    return client.cancelAll();
  }

  async getOpenOrders(params?: {
    market?: string;
    asset_id?: string;
  }): Promise<OpenOrder[]> {
    const client = await this.ensureL2Client();
    try {
      const result = await client.getOpenOrders(params);
      if (!Array.isArray(result)) {
        if (result && typeof result === 'object' && 'error' in result) {
          throw new Error((result as unknown as { error: string }).error);
        }
        return [];
      }
      return result;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('not iterable') || msg.includes('Unauthorized')) {
        throw new Error('Cannot fetch open orders. The API key may be invalid or the account is not registered on Polymarket.');
      }
      throw e;
    }
  }

  async getTrades(params?: {
    market?: string;
    asset_id?: string;
    before?: string;
    after?: string;
  }): Promise<Trade[]> {
    const client = await this.ensureL2Client();
    try {
      const result = await client.getTrades(params);
      if (!Array.isArray(result)) {
        if (result && typeof result === 'object' && 'error' in result) {
          throw new Error((result as unknown as { error: string }).error);
        }
        return [];
      }
      return result;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('not iterable') || msg.includes('Unauthorized')) {
        throw new Error('Cannot fetch trades. The API key may be invalid or the account is not registered on Polymarket.');
      }
      throw e;
    }
  }

  async getOrder(orderId: string): Promise<OpenOrder> {
    const client = await this.ensureL2Client();
    return client.getOrder(orderId);
  }
}
