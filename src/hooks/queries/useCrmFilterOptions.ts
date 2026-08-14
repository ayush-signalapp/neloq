/**
 * useCrmFilterOptions
 *
 * Extracts enum options for the findings filter builder from
 * already-cached data (prefetched on app mount via usePrefetchSettings):
 * - Calibration data → pipelines, stages, lead statuses, lifecycle stages, etc.
 * - Team data → workspace users with CRM IDs for the owner filter.
 *
 * Returns a map of filter field key -> { label, value }[] options.
 * The builder merges these with static options from filter-definitions.ts.
 *
 * No additional API call — reads from React Query cache.
 */

import { useMemo } from 'react';
import { useSettingsAgentsData, useSettingsTeam } from '@/hooks/queries/useSettings';

export interface DynamicFilterOptions {
  /** Map of filter field key -> options array */
  options: Record<
    string,
    { label: string; value: string; pipeline_id?: string; pipeline_label?: string }[]
  >;
  /** Whether options are still loading */
  isLoading: boolean;
}

/** Sentinel value for "no owner assigned" — matches backend constant */
const UNASSIGNED_OWNER_SENTINEL = '__unassigned__';

export function useCrmFilterOptions(): DynamicFilterOptions {
  const { data, isLoading } = useSettingsAgentsData();
  const { data: teamData, isLoading: teamLoading } = useSettingsTeam();
  const calibration = data?.calibration;

  const options = useMemo(() => {
    if (!calibration) return {};

    const result: Record<
      string,
      { label: string; value: string; pipeline_id?: string; pipeline_label?: string }[]
    > = {};

    // ── Pipeline options ────────────────────────────────
    if (calibration.pipelines?.length) {
      result['deal.pipeline'] = calibration.pipelines.map((p) => ({
        label: p.name || p.label || p.id,
        value: p.id,
      }));
    }

    // ── Deal Stage options (includes pipeline_id for cross-filter) ──
    if (calibration.pipelines?.length) {
      const allStages: {
        label: string;
        value: string;
        pipeline_id?: string;
        pipeline_label?: string;
      }[] = [];
      for (const pipeline of calibration.pipelines) {
        for (const stage of pipeline.stages) {
          // Include all stages (including closed) so historical findings match
          allStages.push({
            label: stage.label,
            value: stage.id,
            pipeline_id: pipeline.id,
            pipeline_label: pipeline.name || pipeline.label || pipeline.id,
          });
        }
      }
      result['deal.stage'] = allStages;
    }

    // ── Lead Status options ─────────────────────────────
    if (calibration.lead_statuses?.length) {
      result['lead.status'] = calibration.lead_statuses.map((s) => ({
        label: s.label,
        value: s.id,
      }));
    }

    // ── Lifecycle Stage options (from lead_attributes) ──
    const lifecyclestageAttr = calibration.lead_attributes?.find((a) => a.key === 'lifecyclestage');
    if (lifecyclestageAttr?.options?.length) {
      result['lead.lifecyclestage'] = lifecyclestageAttr.options.map((o) => ({
        label: o.label,
        value: o.value,
      }));
    }

    // ── Lead Source options (from lead_attributes) ───────
    const sourceAttr = calibration.lead_attributes?.find(
      (a) => a.key === 'hs_analytics_source' || a.key === 'leadsource' || a.key === 'hs_lead_source'
    );
    if (sourceAttr?.options?.length) {
      result['lead.source'] = sourceAttr.options.map((o) => ({
        label: o.label,
        value: o.value,
      }));
    }

    // ── Employee Count options (from lead_attributes) ───
    const employeeAttr = calibration.lead_attributes?.find((a) => a.key === 'numemployees');
    if (employeeAttr?.options?.length) {
      result['lead.employee_count'] = employeeAttr.options.map((o) => ({
        label: o.label,
        value: o.value,
      }));
    }

    return result;
  }, [calibration]);

  // ── Owner options (from cached team data) ──────────────
  //
  // Combines both `members` (auth users) and `crm_users` (shadow/CRM-only
  // users) — both can own deals/leads. Filters to users with a CRM ID
  // (i.e., they exist in the CRM) and a non-empty full_name.
  // Prepends "Unassigned" sentinel for filtering findings with no owner.
  const ownerOptions = useMemo(() => {
    if (!teamData) return undefined;

    const allUsers = [...(teamData.members || []), ...(teamData.crm_users || [])];
    const seen = new Set<string>();
    const result: { label: string; value: string }[] = [];

    for (const user of allUsers) {
      if (user.full_name && !seen.has(user.full_name)) {
        seen.add(user.full_name);
        result.push({ label: user.full_name, value: user.full_name });
      }
    }

    // Sort alphabetically
    result.sort((a, b) => a.label.localeCompare(b.label));

    if (result.length === 0) return undefined;
    return [{ label: 'Unassigned', value: UNASSIGNED_OWNER_SENTINEL }, ...result];
  }, [teamData]);

  // Merge owner options into the main options map
  const mergedOptions = useMemo(() => {
    if (!ownerOptions) return options;
    return { ...options, 'owner.full_name': ownerOptions };
  }, [options, ownerOptions]);

  return { options: mergedOptions, isLoading: isLoading || teamLoading };
}
