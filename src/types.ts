export interface PolymarketConfig {
  host: string;
  chainId: number;
  privateKey?: string;
  rpcUrl?: string;
  funderAddress?: string;
  signatureType: number;
}

export const CLOB_HOST = 'https://clob.polymarket.com';
export const GAMMA_API = 'https://gamma-api.polymarket.com';
export const DATA_API = 'https://data-api.polymarket.com';
export const POLYGON_CHAIN_ID = 137;

export const POLYGON_EXPLORER = 'https://polygonscan.com';
