import React from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { seedStoreState, StoreSeedPayload } from './context/StoreContext';

export function render(url: string, seedData?: StoreSeedPayload): string {
  if (seedData) {
    seedStoreState(seedData);
  }
  return renderToString(<App ssrLocation={url} />);
}
