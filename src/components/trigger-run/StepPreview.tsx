/**
 * Step 2: Preview Cohort
 *
 * Shows summary statistics and sample records for the selected cohort.
 */

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type {
  ResurrectionAgentType,
  CohortSelection,
  PreviewRecord,
  CohortSnapshotResponse,
  CohortSnapshotConfig,
  CohortGroupByType,
  CohortDateRangeType,
} from './types';
import { formatCurrencyWithZero } from '@/lib/currency';
import { apiGet } from '@/lib/api';
import { useWorkspace } from '@/contexts/WorkspaceContext';

interface StepPreviewProps {
  agentType: ResurrectionAgentType;
  cohort: CohortSelection;
  onBack: () => void;
  onContinue: () => void;
}

const generatePeriods = (groupBy: CohortGroupByType, dateRange: CohortDateRangeType): string[] => {
  const count = parseInt(dateRange);
  const periods: string[] = [];

  if (groupBy === 'months') {
    const monthNames = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    const currentMonth = new Date().getMonth();
    for (let i = count - 1; i >= 0; i--) {
      const monthIndex = (currentMonth - i + 12) % 12;
      periods.push(monthNames[monthIndex]);
    }
  } else if (groupBy === 'quarters') {
    const currentYear = new Date().getFullYear();
    const currentQuarter = Math.floor(new Date().getMonth() / 3) + 1;
    for (let i = count - 1; i >= 0; i--) {
      const quarterOffset = currentQuarter - i - 1;
      const yearOffset = Math.floor(quarterOffset / 4);
      const quarter = (((quarterOffset % 4) + 4) % 4) + 1;
      periods.push(`Q${quarter} ${currentYear + yearOffset}`);
    }
  } else {
    const currentYear = new Date().getFullYear();
    for (let i = count - 1; i >= 0; i--) {
      periods.push(`${currentYear - i}`);
    }
  }

  return periods;
};

const formatRecordDate = (value?: string) => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const extractPreviewRecords = (
  snapshot: CohortSnapshotResponse,
  cohort: CohortSelection,
  config: CohortSnapshotConfig
): PreviewRecord[] => {
  const segmentId = cohort.segmentId || cohort.segment;
  if (!segmentId) return [];
  const previews = snapshot.preview_records || {};
  if (cohort.period === 'All Periods') {
    const periods = generatePeriods(config.groupBy, config.dateRange);
    const aggregated: PreviewRecord[] = [];
    for (const period of periods) {
      const key = `${segmentId}|${period}`;
      const items = previews[key] || [];
      aggregated.push(...items);
    }
    return aggregated.slice(0, 10);
  }
  const key = `${segmentId}|${cohort.period}`;
  return (previews[key] || []).slice(0, 10);
};

export const StepPreview = ({ agentType, cohort, onBack, onContinue }: StepPreviewProps) => {
  const { currency } = useWorkspace();
  const isPhoenix = agentType === 'phoenix';
  const [showSampleTable, setShowSampleTable] = useState(false);
  const [previewRecords, setPreviewRecords] = useState<PreviewRecord[]>(
    cohort.previewRecords || []
  );
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const snapshotConfig = cohort.snapshotConfig;

  useEffect(() => {
    let active = true;

    if (cohort.previewRecords && cohort.previewRecords.length > 0) {
      setPreviewRecords(cohort.previewRecords);
      return;
    }

    if (!snapshotConfig) {
      return;
    }

    const fetchPreview = async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const params = new URLSearchParams({
          entity_type: isPhoenix ? 'deal' : 'lead',
          y_axis: snapshotConfig.yAxis,
          x_axis: snapshotConfig.xAxis,
          group_by: snapshotConfig.groupBy,
          date_range: snapshotConfig.dateRange,
        });
        if (isPhoenix && snapshotConfig.pipelineId) {
          params.set('pipeline_id', snapshotConfig.pipelineId);
        }
        const data = await apiGet<CohortSnapshotResponse>(
          `/api/cohort-snapshots?${params.toString()}`
        );
        if (!active) return;
        const extracted = extractPreviewRecords(data, cohort, snapshotConfig);
        setPreviewRecords(extracted);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : 'Failed to load preview records.';
        setPreviewError(message);
      } finally {
        if (active) setPreviewLoading(false);
      }
    };

    fetchPreview();

    return () => {
      active = false;
    };
  }, [cohort, isPhoenix, snapshotConfig]);

  const dateLabel = useMemo(() => {
    if (snapshotConfig?.xAxis === 'last_interaction') return 'Last Interaction';
    return 'Created Date';
  }, [snapshotConfig]);

  const sampleCount = previewRecords.length;

  return (
    <div className="space-y-6">
      {/* Sample Records (Collapsible) */}
      <Card>
        <CardContent className="p-0">
          <button
            onClick={() => setShowSampleTable(!showSampleTable)}
            className="w-full p-4 flex items-center justify-between hover:bg-slate-50 transition-colors"
          >
            <span className="font-medium text-slate-700">
              Preview Sample Records ({sampleCount} of {cohort.count})
            </span>
            {showSampleTable ? (
              <ChevronUp className="w-5 h-5 text-slate-400" />
            ) : (
              <ChevronDown className="w-5 h-5 text-slate-400" />
            )}
          </button>

          {showSampleTable && (
            <div className="border-t border-slate-200">
              {previewLoading && (
                <div className="p-4 flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span className="text-sm">Gathering records...</span>
                </div>
              )}
              {!previewLoading && previewError && (
                <div className="p-4 text-sm text-red-600">
                  Failed to load preview records: {previewError}
                </div>
              )}
              {!previewLoading && !previewError && previewRecords.length === 0 && (
                <div className="p-4 text-sm text-slate-600">
                  No preview records available for this cohort yet.
                </div>
              )}
              {!previewLoading && !previewError && previewRecords.length > 0 && (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs font-medium text-slate-400 uppercase tracking-wider">
                          {isPhoenix ? 'Deal Name' : 'Lead Name'}
                        </TableHead>
                        <TableHead className="text-xs font-medium text-slate-400 uppercase tracking-wider">
                          Company
                        </TableHead>
                        {isPhoenix && (
                          <TableHead className="text-xs font-medium text-slate-400 uppercase tracking-wider">
                            Value
                          </TableHead>
                        )}
                        <TableHead className="text-xs font-medium text-slate-400 uppercase tracking-wider">
                          {dateLabel}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previewRecords.map((record) => (
                        <TableRow key={record.id}>
                          <TableCell className="font-medium">{record.name}</TableCell>
                          <TableCell className="text-slate-600">{record.company || '—'}</TableCell>
                          {isPhoenix && (
                            <TableCell className="text-slate-600">
                              {record.value === undefined || record.value === null
                                ? '—'
                                : formatCurrencyWithZero(record.value, currency)}
                            </TableCell>
                          )}
                          <TableCell className="text-slate-600">
                            {formatRecordDate(record.date)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="p-3 bg-slate-50 border-t border-slate-200 text-center">
                    <p className="text-xs text-slate-500">
                      Showing {sampleCount} of {cohort.count} • All {cohort.count} will be analyzed
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
