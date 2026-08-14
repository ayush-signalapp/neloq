/**
 * Types for the Trigger Resurrection Run wizard
 */

export type ResurrectionAgentType = 'phoenix' | 'ember';

export type CohortYAxisType = 'stages' | 'values' | 'employee_count';
export type CohortGroupByType = 'months' | 'quarters' | 'years';
export type CohortDateRangeType = '3' | '4' | '5' | '6' | '7' | '8' | '10' | '12';
export type CohortXAxisType = 'created_date' | 'last_interaction';

export interface CohortSnapshotConfig {
  yAxis: CohortYAxisType;
  xAxis: CohortXAxisType;
  groupBy: CohortGroupByType;
  dateRange: CohortDateRangeType;
  pipelineId?: string | null;
}

export interface CohortSelection {
  segment: string; // e.g., "Budget Constraints"
  period: string; // e.g., "Q2 2024"
  count: number; // Number of deals/leads
  totalValue: number; // Total value in the cohort
  avgValue: number; // Average value per item
  pipeline?: string; // Phoenix only - pipeline name
  segmentId?: string; // Segment ID (CRM value)
  segmentLabel?: string; // Display label (if different from segment)
  pipelineId?: string | null; // Phoenix only - pipeline ID
  pipelineLabel?: string; // Phoenix only - pipeline label
  snapshotId?: string | null; // cohort_snapshot ID used for this selection
  snapshotDate?: string | null; // snapshot_date for reproducibility
  snapshotConfig?: CohortSnapshotConfig;
  previewRecords?: PreviewRecord[];
}

export interface SegmentDefinition {
  id: string;
  label: string;
  color: string;
}

export interface SegmentMetadata {
  segments: SegmentDefinition[];
}

export interface CohortCount {
  period: string;
  segment: string;
  segmentLabel?: string;
  count: number;
  totalValue: number;
}

export interface CohortSnapshotResponse {
  id?: string | null;
  counts: CohortCount[];
  preview_records: Record<string, PreviewRecord[]>;
  segment_metadata: SegmentMetadata;
  value_percentiles?: { p25: number; p50: number; p75: number } | null;
  snapshot_date: string | null;
  generation_status: string;
  message?: string;
}

export interface CohortRecommendation {
  segment: string;
  segmentLabel?: string;
  period: string;
  pipelineId?: string;
  pipelineLabel?: string;
  count: number;
  totalValue: number;
  score?: number;
  reasoningBullets?: string[];
}

export interface CohortRecommendationResponse {
  cohort: CohortRecommendation | null;
  suggested_rule_sets: Array<{ ruleSetId: string; matchScore: number; matchReason: string }>;
  queue_position: number;
  queue_total: number;
  snapshot_date?: string | null;
  message?: string;
}

export interface PresetRuleSet {
  id: string;
  name: string;
  description: string;
  matchPercent: number; // 0-100, calculated based on cohort
}

export interface SelectedRuleSet {
  id: string;
  name: string;
}

export interface CohortChartData {
  period: string;
  segments: Record<string, number>;
  values: Record<string, number>;
}

export interface PreviewRecord {
  id: string;
  name: string;
  company?: string;
  value?: number;
  date: string;
  crmId: string;
}

export interface CohortSummary {
  count: number;
  totalValue: number;
  avgValue: number;
  topOwners: Array<{ name: string; count: number }>;
  valueDistribution: Array<{ range: string; count: number }>;
}
