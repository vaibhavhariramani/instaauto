import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MessageDto, PaginatedResult } from '@instaauto/shared';
import { apiClient } from './client';
import { queryKeys } from '@/constants/queryKeys';

export interface MessagesFilters {
  page: number;
  pageSize: number;
  status: 'ALL' | 'PENDING' | 'SENT' | 'DELIVERED' | 'FAILED' | 'RETRYING';
  search?: string;
}

export function useMessages(filters: MessagesFilters) {
  return useQuery({
    queryKey: queryKeys.messages(filters),
    queryFn: async () => {
      const { data } = await apiClient.get<PaginatedResult<MessageDto>>('/messages', {
        params: filters,
      });
      return data;
    },
    placeholderData: (prev) => prev,
  });
}

export function useRetryMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.post(`/messages/${id}/retry`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['messages'] }),
  });
}

/** Downloads the automation log as CSV, using the same filters as the list. */
export function useExportMessages() {
  return useMutation({
    mutationFn: async (filters: Pick<MessagesFilters, 'status' | 'search'>) => {
      try {
        const { data } = await apiClient.get<Blob>('/messages/export', {
          params: filters,
          responseType: 'blob',
        });
        const url = URL.createObjectURL(data);
        const link = document.createElement('a');
        link.href = url;
        link.download = `instaauto-messages-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        // Errors arrive as a blob too on this request - decode so the real message can be shown.
        if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
          err.response.data = JSON.parse(await err.response.data.text());
        }
        throw err;
      }
    },
  });
}
