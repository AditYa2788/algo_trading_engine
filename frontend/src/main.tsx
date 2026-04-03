import { createRoot } from 'react-dom/client'
import './index.css'
import './store/orderStore'
import App from './App.tsx'
import { applyThemeCSSVars } from './theme'

// Write all design tokens as CSS custom properties on <html> before
// React mounts, so keyframe animations and plain CSS can reference them.
applyThemeCSSVars()

// StrictMode is intentionally omitted: it double-invokes effects in dev.
createRoot(document.getElementById('root')!).render(<App />)
