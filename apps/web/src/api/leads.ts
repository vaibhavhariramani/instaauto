import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LeadDto } from '@instaauto/shared';
import { apiClient } from './client';
import { downloadCsv } from './downloadCsv';
import { queryKeys } from '@/constants/queryKeys';

export function useLeads() {
  return useQuery({
    queryKey: queryKeys.leads,
    queryFn: async () => {
      const { data } = await apiClient.get<LeadDto[]>('/leads');
      return data;
    },
  });
}

export function useDeleteLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/leads/${id}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.leads }),
  });
}

export function useExportLeads() {
  return useMutation({ mutationFn: () => downloadCsv('/leads/export', 'instaauto-leads') });
}
