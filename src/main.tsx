import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { seedStoreState, StoreSeedPayload } from './context/StoreContext';

// Seed StoreContext synchronously from SSR payload before hydrating to prevent hydration mismatch
const stateEl = document.getElementById('__INITIAL_STATE__');
if (stateEl?.textContent) {
  try {
    const initialState = JSON.parse(stateEl.textContent) as StoreSeedPayload;
    seedStoreState(initialState);
  } catch (err) {
    console.warn('[Hydration] Failed to parse __INITIAL_STATE__:', err);
  }
}

const rootEl = document.getElementById('root')!;
const appTree = (
  <StrictMode>
    <App />
  </StrictMode>
);

if (rootEl.hasChildNodes() && !rootEl.innerHTML.trim().startsWith('<!--')) {
  hydrateRoot(rootEl, appTree);
} else {
  createRoot(rootEl).render(appTree);
}
