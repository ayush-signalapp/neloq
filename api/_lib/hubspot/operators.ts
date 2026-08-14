/**
 * Get supported operators for a HubSpot field (full set for product use)
 */
export function getOperatorsForField(key: string, dataType: string): string[] {
  const dateFields = [
    'createdate',
    'hs_lastmodifieddate',
    'closedate',
    'notes_last_updated',
    'lastmodifieddate',
  ];
  const dropdownFields = [
    'hubspot_owner_id',
    'dealstage',
    'pipeline',
    'hs_lead_status',
    'lifecyclestage',
    'numemployees',
  ];
  const stringFields = [
    'email',
    'phone',
    'firstname',
    'lastname',
    'company',
    'dealname',
    'full_name',
  ];
  const idFields = ['hs_object_id'];

  if (dateFields.includes(key)) {
    return [
      'last_30_days',
      'last_60_days',
      'last_90_days',
      'last_n_days',
      'current_month',
      'last_month',
      'current_quarter',
      'is_between',
      'is_before',
      'is_after',
      'is_on',
    ];
  }

  if (idFields.includes(key)) {
    return ['is'];
  }

  if (key === 'amount') {
    return ['gt', 'gte', 'lt', 'lte', 'eq', 'is_known', 'is_unknown'];
  }

  if (dropdownFields.includes(key)) {
    return ['is_any_of', 'is_none_of', 'is_known', 'is_unknown'];
  }

  if (stringFields.includes(key)) {
    return [
      'contains',
      'does_not_contain',
      'is',
      'is_not',
      'starts_with',
      'is_known',
      'is_unknown',
    ];
  }

  if (dataType === 'number') {
    return ['gte', 'lte', 'eq'];
  }

  if (dataType === 'string') {
    return ['contains', 'is', 'is_not'];
  }

  return ['eq'];
}

/**
 * Get simplified operators for onboarding flow (limited set for better UX)
 * Based on data type only - simpler logic for onboarding
 */
export function getOnboardingOperatorsForField(key: string, dataType: string): string[] {
  const dateFields = [
    'createdate',
    'hs_lastmodifieddate',
    'closedate',
    'notes_last_updated',
    'lastmodifieddate',
  ];
  const idFields = ['hs_object_id'];

  // Date fields: simplified date operators
  if (dateFields.includes(key) || dataType === 'datetime' || dataType === 'date') {
    return ['last_n_days', 'current_month', 'current_quarter'];
  }

  // ID fields
  if (idFields.includes(key)) {
    return ['is'];
  }

  // Number fields (including amount)
  if (dataType === 'number') {
    return ['gte', 'lte'];
  }

  // Enumeration/dropdown fields
  if (dataType === 'enumeration') {
    return ['is_any_of', 'is_none_of'];
  }

  // String fields
  if (dataType === 'string') {
    return ['contains', 'does_not_contain'];
  }

  // Any other data_type: fallback
  return ['is_known', 'is_unknown'];
}
