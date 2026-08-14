/**
 * Consolidated Scope Types
 *
 * Shared type definitions for scope objects used by config cards,
 * LogicFilterBuilder, and the operators module.
 *
 * Previously these were defined inline in:
 * - LogicFilterBuilder.tsx (CurrentScope)
 * - ActiveLeadLogicCard.tsx (CurrentScope, LeadScopePayload)
 * - ActiveDealLogicCard.tsx (PipelineScopeItem, DealCurrentScope, DealScopePayload)
 * - InlinePipelineScope.tsx (PipelineScope)
 */

import type { DateFilter, CustomFilter } from './index';

// ============================================================================
// LEAD SCOPE TYPES
// ============================================================================

/** Scope for ActiveLeadLogicCard and LogicFilterBuilder (lead context) */
export interface LeadCurrentScope {
  active_statuses?: string[];
  date_filters?: DateFilter[];
  custom_filters?: CustomFilter[];
}

/** Payload shape sent from ActiveLeadLogicCard to parent */
export interface LeadScopePayload {
  active_statuses: string[];
  date_filters: DateFilter[];
  custom_filters: CustomFilter[];
}

// ============================================================================
// DEAL / PIPELINE SCOPE TYPES
// ============================================================================

/** Pipeline-specific scope item (used by deal cards and InlinePipelineScope) */
export interface PipelineScopeItem {
  pipeline_id: string;
  label?: string;
  is_active?: boolean;
  active_stages?: string[];
  date_filters?: DateFilter[];
  custom_filters?: CustomFilter[];
}

/** Top-level deal scope containing pipeline-specific rules */
export interface DealCurrentScope {
  pipelines?: PipelineScopeItem[];
  date_filters?: DateFilter[];
  custom_filters?: CustomFilter[];
}

/** Payload shape sent from ActiveDealLogicCard to parent */
export interface DealScopePayload {
  pipeline_id: string;
  is_active: boolean;
  active_stages: string[];
  date_filters: DateFilter[];
  custom_filters: CustomFilter[];
}
