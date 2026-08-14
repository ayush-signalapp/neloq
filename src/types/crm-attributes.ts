export interface CrmAttributeOption {
  label: string;
  value: string;
  displayOrder?: number;
  hidden?: boolean;
  description?: string;
  // For deal stages
  is_closed?: boolean;
  pipeline_id?: string;
  pipeline_label?: string;
}

export interface CrmAttribute {
  id: string;
  workspace_id: string;
  resource_type: 'contact' | 'deal' | 'call' | 'meeting' | 'email' | 'note';
  attribute_label: string;
  attribute_schema_key: string;
  data_type: 'string' | 'number' | 'datetime' | 'enumeration' | 'jsonb' | 'nested';
  supported_operators: string[] | null;
  onboarding_operators?: string[] | null;
  options: CrmAttributeOption[] | null;
  is_filterable: boolean | null;
  is_scope_filterable?: boolean;
  integration_name: string;
  created_at: string | null;
  // For nested attribute groups (e.g., associated_contacts)
  nested_attributes?: CrmAttribute[];
}
