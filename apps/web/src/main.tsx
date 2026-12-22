import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import './styles/globals.css';
import App from './App';

async function start() {
  let banner = null;
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const [{ installDemo }, { DemoBanner }] = await Promise.all([
      import('./demo/install'),
      import('./demo/DemoBanner'),
    ]);
    installDemo();
    banner = <DemoBanner />;
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
      {banner}
    </StrictMode>,
  );
}

void start();
