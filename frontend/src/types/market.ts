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

export type MarketEvent = TradeEvent | DepthEvent | CancelEvent;

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'error';
