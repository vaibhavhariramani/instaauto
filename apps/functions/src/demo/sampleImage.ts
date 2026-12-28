import { config } from '../config/env';

/** Illustrations for the mock Instagram account, served by the web app from public/sample. */
export function sampleImage(name: string): string {
  return `${config.FRONTEND_URL.replace(/\/$/, '')}/sample/${name}.svg`;
}
