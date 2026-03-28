import type { ConnectionStatus } from '../types/market';

/** User may submit orders only when WS is live (or test mode bypasses). */
export function isTradingLive(status: ConnectionStatus, testMode: boolean): boolean {
  return testMode || status === 'connected';
}

/** Full-screen overlay when the socket is down after a session exists (not while first connecting). */
export function showDisconnectOverlay(
  status: ConnectionStatus,
  testMode: boolean,
  authenticated: boolean,
): boolean {
  if (!authenticated || testMode) return false;
  return status === 'disconnected' || status === 'error';
}
