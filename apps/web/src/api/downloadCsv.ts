import axios from 'axios';
import { apiClient } from './client';

/** Fetches a CSV with the session's auth header and saves it as `<name>-<date>.csv`. */
export async function downloadCsv(path: string, name: string, params?: object): Promise<void> {
  try {
    const { data } = await apiClient.get<Blob>(path, { params, responseType: 'blob' });
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    // Errors arrive as a blob too on this request - decode so the real message can be shown.
    if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
      err.response.data = JSON.parse(await err.response.data.text());
    }
    throw err;
  }
}
