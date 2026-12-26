import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { getSettings, requestPersistentStorage } from './db/db';
import { setSoundMode } from './workout/alerts';
import './styles.css';
import { registerServiceWorker } from './pwa';

void requestPersistentStorage();
void getSettings().then((s) => setSoundMode(s.soundMode ?? 'mix'));
registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
