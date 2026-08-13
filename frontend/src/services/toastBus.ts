/**
 * Tiny pub/sub for non-blocking UI toasts. UI layer subscribes in ToastStack;
 * stores/services emit without importing React.
 */

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: string;
  title: string;
  variant: ToastVariant;
}

type Listener = (t: ToastMessage) => void;

let seq = 0;
const listeners = new Set<Listener>();

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitToast(title: string, variant: ToastVariant = 'info'): void {
  const msg: ToastMessage = { id: `t-${++seq}`, title, variant };
  listeners.forEach((fn) => {
    try {
      fn(msg);
    } catch {
      /* ignore subscriber errors */
    }
  });
}
