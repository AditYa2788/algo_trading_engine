export interface TradeEvent {
  event: 'TRADE';
  price: number;
  volume: number;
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
  ts: number; // Unix timestamp (seconds, float)
}

export interface HistoryEvent {
  event: 'HISTORY';
  trades: HistoryTradeEntry[];
}

export type MarketEvent = TradeEvent | DepthEvent | CancelEvent | HistoryEvent;

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'error';
