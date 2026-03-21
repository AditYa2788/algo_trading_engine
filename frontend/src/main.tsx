import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// StrictMode is intentionally omitted: it double-invokes effects in dev,
// which creates orphaned WebSocket connections and noisy duplicate logs.
createRoot(document.getElementById('root')!).render(<App />)
