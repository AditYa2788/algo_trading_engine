/** Aggressor side for tape coloring (engine: taker on the match). */
export type TradeTakerSide = 'BUY' | 'SELL';

export interface TradeEvent {
  event: 'TRADE';
  price: number;
  volume: number;
  buyer_id?: string;
  seller_id?: string;
  ts?: number;
  taker_side?: TradeTakerSide;
}

export interface DepthEvent {
  event: 'DEPTH';
  bids: [number, number][];
  asks: [number, number][];
}

export interface CancelEvent {
  event: 'CANCELED';
  order_id: string;
}

/** One raw trade entry inside a HISTORY frame (oldest → newest). */
export interface HistoryTradeEntry {
  price: number;
  volume: number;
  ts: number;
  taker_side?: TradeTakerSide;
}

export interface HistoryEvent {
  event: 'HISTORY';
  trades: HistoryTradeEntry[];
}

/** Emitted by the engine when an order is completely consumed by matching. */
export interface FilledEvent {
  event: 'FILLED';
  order_id: string;
  user_id?: string;
  side?: string;
}

/** Emitted by the portfolio service after updating a user's portfolio. */
export interface PortfolioEvent {
  event: 'PORTFOLIO';
  user_id: string;
  cash: number;
  position: number;
  avg_cost: number;
  realized_pnl: number;
  held: number;
}

export type MarketEvent =
  | TradeEvent
  | DepthEvent
  | CancelEvent
  | HistoryEvent
  | FilledEvent
  | PortfolioEvent;

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

export type ChartResolution = '1s' | '5s' | '15s' | '1m' | '5m' | '15m' | '1h';

export interface OhlcvCandle {
  t: number; o: number; h: number; l: number; c: number; v: number;
}

export interface HistoryApiResponse {
  symbol:     string;
  resolution: string;
  start:      number;
  end:        number;
  count:      number;
  data:       OhlcvCandle[];
}
