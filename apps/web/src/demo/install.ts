import axios from 'axios';
import { apiClient } from '@/api/client';
import { ROUTES } from '@/constants/routes';
import { demoAdapter } from './server';

/** Points every request at the in-browser server and opens the dashboard first. */
export function installDemo(): void {
  axios.defaults.adapter = demoAdapter;
  apiClient.defaults.adapter = demoAdapter;

  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  // GitHub Pages can't serve deep links, so its 404 page sends them here as ?to=/path.
  const target = new URLSearchParams(window.location.search).get('to');
  if (target?.startsWith('/') && !target.startsWith('//')) {
    window.history.replaceState(null, '', base + target);
  } else if (window.location.pathname.replace(/\/$/, '') === base) {
    window.history.replaceState(null, '', base + ROUTES.dashboard);
  }
}
