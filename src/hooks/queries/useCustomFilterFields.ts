import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import type { FilterFieldType } from '../../../api/_lib/findings/filter-types';

export type CustomFilterField = {
  key: string;
  attribute_schema_key: string;
  label: string;
  description: string | null;
  group: 'Deal Custom Fields' | 'Lead Custom Fields' | 'Owner';
  type: FilterFieldType;
  entity_type: 'deal' | 'lead';
  options: Array<{ label: string; value: string }> | null;
};

type CustomFilterFieldsResponse = {
  fields: CustomFilterField[];
};

export function useCustomFilterFields() {
  return useQuery({
    queryKey: queryKeys.findings.customFilterFields(),
    queryFn: () => apiGet<CustomFilterFieldsResponse>('/api/findings/custom-filter-fields'),
    staleTime: 5 * 60 * 1000,
  });
}

export function useAvailableColumnFields() {
  return useQuery({
    queryKey: queryKeys.findings.columnFields(),
    queryFn: () =>
      apiGet<CustomFilterFieldsResponse>('/api/findings/custom-filter-fields?purpose=column'),
    staleTime: 5 * 60 * 1000,
  });
}
