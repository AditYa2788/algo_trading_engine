/**
 * Normalise FastAPI / axios error payloads for display and toasts.
 */

import axios from 'axios';

export function formatApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    if (data && typeof data === 'object' && data !== null && 'detail' in data) {
      return formatDetail((data as { detail: unknown }).detail);
    }
    if (typeof data === 'string') return data;
    if (err.response?.status) return `HTTP ${err.response.status}`;
    return err.message || 'Network error';
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

function formatDetail(detail: unknown): string {
  if (detail == null) return 'Request failed';
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (item && typeof item === 'object' && 'msg' in item) {
          return String((item as { msg: unknown }).msg);
        }
        return JSON.stringify(item);
      })
      .join('; ');
  }
  if (typeof detail === 'object' && detail !== null) {
    const d = detail as Record<string, unknown>;
    if (typeof d.message === 'string' && 'available' in d && 'required_hold' in d) {
      const a = Number(d.available);
      const r = Number(d.required_hold);
      if (!Number.isNaN(a) && !Number.isNaN(r)) {
        return `${d.message} (available $${a.toFixed(2)}, required hold $${r.toFixed(4)})`;
      }
    }
    return JSON.stringify(detail);
  }
  return String(detail);
}
