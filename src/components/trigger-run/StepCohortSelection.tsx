/**
 * Step 1: Cohort Selection
 *
 * Displays a stacked bar chart for selecting a cohort of deals/leads.
 * Replicates the Segments page design with Visual Query Builder and interactive legend.
 */

import { useState, useMemo, useEffect } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ChevronDown, Loader2 } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { AIRecommendationCard } from './AIRecommendationCard';
import type {
  ResurrectionAgentType,
  CohortSelection,
  CohortSnapshotResponse,
  CohortRecommendationResponse,
  SegmentDefinition,
  CohortCount,
  PreviewRecord,
  CohortYAxisType,
  CohortGroupByType,
  CohortDateRangeType,
  CohortXAxisType,
} from './types';
import { cn } from '@/lib/utils';
import { apiGet } from '@/lib/api';
import { formatCurrencyWithZero } from '@/lib/currency';
import { useWorkspace } from '@/contexts/WorkspaceContext';

interface StepCohortSelectionProps {
  agentType: ResurrectionAgentType;
  selectedCohort: CohortSelection | null;
  onSelect: (cohort: CohortSelection) => void;
  onClear: () => void;
  onContinue: () => void;
}

/**
 * Generate period labels based on group_by and date_range
 */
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
    const currentDate = new Date();
    const currentMonth = currentDate.getMonth();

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

const buildChartData = (
  counts: CohortCount[],
  segments: SegmentDefinition[],
  groupBy: CohortGroupByType,
  dateRange: CohortDateRangeType,
  yAxis: CohortYAxisType
) => {
  const periods = generatePeriods(groupBy, dateRange);
  const countsByKey = new Map<string, CohortCount>();
  for (const c of counts) {
    countsByKey.set(`${c.segment}|${c.period}`, c);
  }

  return periods.map((period) => {
    const row: Record<string, string | number> = { period };
    segments.forEach((segment) => {
      const entry = countsByKey.get(`${segment.id}|${period}`);
      const value = yAxis === 'values' ? (entry?.totalValue ?? 0) : (entry?.count ?? 0);
      row[segment.id] = value;
    });
    return row;
  });
};

export const StepCohortSelection = ({
  agentType,
  selectedCohort: _selectedCohort,
  onSelect,
  onClear: _onClear,
  onContinue,
}: StepCohortSelectionProps) => {
  const { currency } = useWorkspace();
  const isPhoenix = agentType === 'phoenix';
  const entityType = isPhoenix ? 'deal' : 'lead';

  // State matching SegmentsAxisControls
  const [yAxis, setYAxis] = useState<CohortYAxisType>('stages');
  const [groupBy, setGroupBy] = useState<CohortGroupByType>('months');
  const [dateRange, setDateRange] = useState<CohortDateRangeType>('6');
  const [xAxis, setXAxis] = useState<CohortXAxisType>('created_date');
  const [pipelineId, setPipelineId] = useState('all');
  const [pipelines, setPipelines] = useState<Array<{ id: string; label: string }>>([]);
  const [snapshotData, setSnapshotData] = useState<CohortSnapshotResponse | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [recommendationData, setRecommendationData] = useState<CohortRecommendationResponse | null>(
    null
  );
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [hoveredSegment, setHoveredSegment] = useState<string | null>(null);

  const segments = useMemo(() => {
    const snapshotSegments = snapshotData?.segment_metadata?.segments || [];
    return snapshotSegments.length > 0 ? snapshotSegments : [];
  }, [snapshotData?.segment_metadata?.segments]);
  const counts = useMemo(() => snapshotData?.counts || [], [snapshotData?.counts]);
  const previewRecordsMap = snapshotData?.preview_records || {};
  const snapshotId = snapshotData?.id ?? null;
  const snapshotDate = snapshotData?.snapshot_date ?? null;

  const chartData = useMemo(
    () => buildChartData(counts, segments, groupBy, dateRange, yAxis),
    [counts, segments, groupBy, dateRange, yAxis]
  );

  const getPreviewRecords = (segmentId: string, period: string): PreviewRecord[] => {
    if (period === 'All Periods') {
      const periods = generatePeriods(groupBy, dateRange);
      const aggregated: PreviewRecord[] = [];
      for (const bucket of periods) {
        const key = `${segmentId}|${bucket}`;
        const items = previewRecordsMap[key] || [];
        aggregated.push(...items);
      }
      return aggregated.slice(0, 10);
    }
    const key = `${segmentId}|${period}`;
    return (previewRecordsMap[key] || []).slice(0, 10);
  };

  const snapshotConfig = useMemo(
    () => ({
      yAxis,
      xAxis,
      groupBy,
      dateRange,
      pipelineId: isPhoenix ? pipelineId : null,
    }),
    [yAxis, xAxis, groupBy, dateRange, pipelineId, isPhoenix]
  );

  // Calculate totals for each segment
  const segmentTotals = useMemo(() => {
    return segments.reduce(
      (acc, segment) => {
        const total = chartData.reduce((sum, row) => sum + (Number(row[segment.id]) || 0), 0);
        acc[segment.id] = total;
        return acc;
      },
      {} as Record<string, number>
    );
  }, [segments, chartData]);

  // Sync date range with group by changes
  useEffect(() => {
    if (groupBy === 'years' && !['3', '5', '7', '10'].includes(dateRange)) {
      setDateRange('3');
    } else if (groupBy === 'quarters' && !['4', '8'].includes(dateRange)) {
      setDateRange('4');
    } else if (groupBy === 'months' && !['3', '6', '12'].includes(dateRange)) {
      setDateRange('6');
    }
  }, [groupBy, dateRange]);

  const getDateRangeOptions = () => {
    if (groupBy === 'years') {
      return [
        { value: '3', label: 'Last 3 Years' },
        { value: '5', label: 'Last 5 Years' },
        { value: '7', label: 'Last 7 Years' },
        { value: '10', label: 'Last 10 Years' },
      ];
    } else if (groupBy === 'quarters') {
      return [
        { value: '4', label: 'Last 4 Quarters' },
        { value: '8', label: 'Last 8 Quarters' },
      ];
    } else {
      return [
        { value: '3', label: 'Last 3 Months' },
        { value: '6', label: 'Last 6 Months' },
        { value: '12', label: 'Last 12 Months' },
      ];
    }
  };

  const getYAxisLabel = () => {
    if (isPhoenix) {
      return yAxis === 'stages' ? 'Stages' : 'Values';
    }
    return yAxis === 'stages' ? 'Stages' : 'Employee Count';
  };

  const getTimeRangeLabel = () => {
    const option = getDateRangeOptions().find((opt) => opt.value === dateRange);
    return option ? option.label : 'Last 6 Months';
  };

  const getGroupByLabel = () => {
    return groupBy.charAt(0).toUpperCase() + groupBy.slice(1);
  };

  const getXAxisLabel = () => {
    return xAxis === 'created_date' ? 'Created Date' : 'Last Interaction Date';
  };

  const pipelineLabel = useMemo(() => {
    if (!isPhoenix) return undefined;
    if (pipelineId === 'all') return 'All Pipelines';
    return pipelines.find((p) => p.id === pipelineId)?.label || pipelineId;
  }, [isPhoenix, pipelineId, pipelines]);

  const recommendation = recommendationData?.cohort || null;

  const recommendationContent = useMemo(() => {
    if (recommendationLoading) {
      return (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm">Analyzing recommendation...</span>
        </div>
      );
    }
    if (recommendationError) {
      return <p className="text-slate-600">Failed to load recommendation.</p>;
    }
    if (!recommendation) {
      return <p className="text-slate-600">No recommendation available yet.</p>;
    }

    const segmentLabel = recommendation.segmentLabel || recommendation.segment;
    const totalValue = recommendation.totalValue || 0;
    const count = recommendation.count || 0;
    const valueText = isPhoenix ? ` (${formatCurrencyWithZero(totalValue, currency)})` : '';
    const recPipelineLabel = isPhoenix
      ? recommendation.pipelineLabel ||
        pipelines.find((p) => p.id === recommendation.pipelineId)?.label
      : undefined;

    return (
      <div>
        <p className="mb-2">
          I recommend starting with{' '}
          <strong className="font-semibold text-slate-900">
            {segmentLabel} from {recommendation.period}
            {recPipelineLabel && `, in ${recPipelineLabel} pipeline`}
          </strong>
          .
          {count > 0 &&
            ` These ${count} ${isPhoenix ? 'deals' : 'leads'}${valueText} have strong re-engagement potential:`}
        </p>
        {recommendation.reasoningBullets && recommendation.reasoningBullets.length > 0 && (
          <ul className="list-disc list-inside text-slate-600 space-y-1 text-sm">
            {recommendation.reasoningBullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }, [recommendation, recommendationLoading, recommendationError, isPhoenix, pipelines, currency]);

  // Fetch pipelines (Phoenix only)
  useEffect(() => {
    let active = true;
    if (!isPhoenix) {
      setPipelines([]);
      return;
    }

    const fetchPipelines = async () => {
      try {
        const data = await apiGet<{ pipelines: Array<{ id: string; label: string }> }>(
          '/api/cohort-snapshots/pipelines'
        );
        if (!active) return;
        setPipelines(data.pipelines || []);
      } catch (error) {
        if (!active) return;
        console.error('Failed to fetch pipelines:', error);
      }
    };

    fetchPipelines();
    return () => {
      active = false;
    };
  }, [isPhoenix]);

  // Fetch snapshot data
  useEffect(() => {
    let active = true;
    const fetchSnapshot = async () => {
      setSnapshotLoading(true);
      setSnapshotError(null);
      try {
        const params = new URLSearchParams({
          entity_type: entityType,
          y_axis: yAxis,
          x_axis: xAxis,
          group_by: groupBy,
          date_range: dateRange,
        });
        if (isPhoenix) {
          params.set('pipeline_id', pipelineId);
        }
        const data = await apiGet<CohortSnapshotResponse>(
          `/api/cohort-snapshots?${params.toString()}`
        );
        if (!active) return;
        setSnapshotData(data);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : 'Failed to load snapshot.';
        setSnapshotError(message);
      } finally {
        if (active) setSnapshotLoading(false);
      }
    };

    fetchSnapshot();
    return () => {
      active = false;
    };
  }, [entityType, yAxis, xAxis, groupBy, dateRange, pipelineId, isPhoenix]);

  // Fetch recommendation data
  useEffect(() => {
    let active = true;
    const fetchRecommendation = async () => {
      setRecommendationLoading(true);
      setRecommendationError(null);
      try {
        const data = await apiGet<CohortRecommendationResponse>(
          `/api/cohort-snapshots/recommendation?agent_type=${agentType}`
        );
        if (!active) return;
        setRecommendationData(data);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : 'Failed to load recommendation.';
        setRecommendationError(message);
      } finally {
        if (active) setRecommendationLoading(false);
      }
    };

    fetchRecommendation();
    return () => {
      active = false;
    };
  }, [agentType]);

  // Auto-select pipeline from recommendation (Phoenix only)
  useEffect(() => {
    if (!isPhoenix || !recommendationData?.cohort?.pipelineId) return;
    const recPipelineId = recommendationData.cohort.pipelineId;
    // Only auto-set if pipelines have loaded and the ID is valid
    if (pipelines.length > 0 && pipelines.some((p) => p.id === recPipelineId)) {
      setPipelineId(recPipelineId);
    }
  }, [isPhoenix, recommendationData, pipelines]);

  // Fallback: if only one pipeline exists, auto-select it (no need for 'all')
  useEffect(() => {
    if (!isPhoenix || pipelineId !== 'all') return;
    if (recommendationLoading) return; // wait for recommendation to finish
    if (recommendationData?.cohort?.pipelineId) return; // recommendation effect handles it
    // Only auto-select if there's exactly one pipeline — no ambiguity
    if (pipelines.length === 1) {
      setPipelineId(pipelines[0].id);
    }
    // If multiple pipelines and no recommendation pipeline, stay on 'all'
  }, [isPhoenix, pipelines, pipelineId, recommendationLoading, recommendationData]);

  const handleAcceptRecommendation = () => {
    if (!recommendation) return;
    if (isPhoenix && recommendation.pipelineId) {
      setPipelineId(recommendation.pipelineId);
    }
    const segmentLabel = recommendation.segmentLabel || recommendation.segment;
    const totalValue = recommendation.totalValue || 0;
    const count = recommendation.count || 0;
    const resolvedPipelineLabel = isPhoenix
      ? recommendation.pipelineLabel ||
        (recommendation.pipelineId
          ? pipelines.find((p) => p.id === recommendation.pipelineId)?.label
          : undefined) ||
        pipelineLabel
      : undefined;
    onSelect({
      segment: segmentLabel,
      segmentId: recommendation.segment,
      segmentLabel,
      period: recommendation.period,
      count,
      totalValue,
      avgValue: count > 0 ? totalValue / count : 0,
      pipeline: resolvedPipelineLabel,
      pipelineId: isPhoenix ? recommendation.pipelineId || pipelineId : undefined,
      pipelineLabel: resolvedPipelineLabel,
      snapshotId,
      snapshotDate,
      snapshotConfig,
      previewRecords: getPreviewRecords(recommendation.segment, recommendation.period),
    });
    onContinue();
  };

  const handleBarClick = (segmentId: string, period: string) => {
    if (snapshotLoading) return;
    const entry = counts.find((c) => c.segment === segmentId && c.period === period);
    const count = entry?.count || 0;
    const totalValue = entry?.totalValue || 0;
    const segmentLabel =
      segments.find((s) => s.id === segmentId)?.label || entry?.segmentLabel || segmentId;
    onSelect({
      segment: segmentLabel,
      segmentId,
      segmentLabel,
      period,
      count,
      totalValue,
      avgValue: count > 0 ? totalValue / count : 0,
      pipeline: pipelineLabel,
      pipelineId: isPhoenix ? pipelineId : undefined,
      pipelineLabel: pipelineLabel,
      snapshotId,
      snapshotDate,
      snapshotConfig,
      previewRecords: getPreviewRecords(segmentId, period),
    });
  };

  const handleLegendClick = (segmentId: string) => {
    if (snapshotLoading) return;
    const totals = counts
      .filter((c) => c.segment === segmentId)
      .reduce(
        (acc, item) => {
          acc.count += item.count || 0;
          acc.totalValue += item.totalValue || 0;
          return acc;
        },
        { count: 0, totalValue: 0 }
      );
    const segmentLabel = segments.find((s) => s.id === segmentId)?.label || segmentId;

    onSelect({
      segment: segmentLabel,
      segmentId,
      segmentLabel,
      period: 'All Periods',
      count: totals.count,
      totalValue: totals.totalValue,
      avgValue: totals.count > 0 ? totals.totalValue / totals.count : 0,
      pipeline: pipelineLabel,
      pipelineId: isPhoenix ? pipelineId : undefined,
      pipelineLabel: pipelineLabel,
      snapshotId,
      snapshotDate,
      snapshotConfig,
      previewRecords: getPreviewRecords(segmentId, 'All Periods'),
    });
  };

  // Custom tooltip matching SegmentsChart
  interface TooltipPayloadItem {
    name: string;
    value: number;
    payload: Record<string, string | number>;
  }

  interface CustomTooltipProps {
    active?: boolean;
    payload?: TooltipPayloadItem[];
  }

  const CustomTooltip = ({ active, payload }: CustomTooltipProps) => {
    if (!active || !payload || !payload.length) return null;

    const item = payload.find((p) => p.name === hoveredSegment) || payload[0];
    const data = item.payload;
    const total = segments.reduce((sum, seg) => sum + (Number(data[seg.id]) || 0), 0);
    const value = Number(item.value);
    const percentage = ((value / total) * 100).toFixed(1);
    const formattedValue = yAxis === 'values' ? formatCurrencyWithZero(value, currency) : value;
    const segmentLabel = segments.find((s) => s.id === item.name)?.label || item.name;
    const segmentColor = segments.find((s) => s.id === item.name)?.color || '#6366F1';

    return (
      <div className="bg-white border border-gray-200 rounded-lg shadow-xl p-4 text-sm">
        <p className="font-semibold mb-2 pb-2 border-b border-gray-100">{data.period}</p>
        <div className="flex items-center gap-2">
          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: segmentColor }} />
          <span className="text-muted-foreground">{segmentLabel}:</span>
          <span className="font-semibold text-gray-900">
            {formattedValue} <span className="text-muted-foreground">({percentage}%)</span>
          </span>
        </div>
      </div>
    );
  };

  const isSnapshotPending =
    !snapshotData ||
    snapshotData.generation_status !== 'completed' ||
    ((snapshotData.counts?.length ?? 0) === 0 && !snapshotData.snapshot_date);

  const hasEmptySnapshot =
    snapshotData &&
    snapshotData.generation_status === 'completed' &&
    (snapshotData.counts?.length ?? 0) === 0 &&
    snapshotData.snapshot_date;

  return (
    <div className="space-y-6">
      {/* AI Recommendation Card */}
      <AIRecommendationCard
        title="Recommendation"
        content={recommendationContent}
        primaryAction={
          recommendation
            ? {
                label: 'Accept Recommendation',
                onClick: handleAcceptRecommendation,
              }
            : undefined
        }
      />

      {/* Divider */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-slate-200" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-slate-50 px-2 text-slate-500">Or explore your data</span>
        </div>
      </div>

      {/* Visual Query Builder - matching SegmentsAxisControls */}
      <div className="bg-white/90 backdrop-blur-sm border border-border rounded-lg p-6 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground font-medium">Show me</span>

          {/* Data Type - Static display */}
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-700 font-semibold rounded-md border border-indigo-200">
            {isPhoenix ? 'Deals' : 'Leads'}
          </span>

          <span className="text-muted-foreground">by</span>

          {/* Y Axis */}
          <Popover>
            <PopoverTrigger asChild>
              <button className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium rounded-md border border-indigo-200 transition-colors">
                {getYAxisLabel()}
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-2" align="start">
              <div className="space-y-1">
                <button
                  onClick={() => setYAxis('stages')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  Stages
                </button>
                <button
                  onClick={() => setYAxis(isPhoenix ? 'values' : 'employee_count')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  {isPhoenix ? 'Values' : 'Employee Count'}
                </button>
              </div>
            </PopoverContent>
          </Popover>

          <span className="text-muted-foreground">over</span>

          {/* Date Range */}
          <Popover>
            <PopoverTrigger asChild>
              <button className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium rounded-md border border-indigo-200 transition-colors">
                {getTimeRangeLabel()}
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-2" align="start">
              <div className="space-y-1">
                {getDateRangeOptions().map((option) => (
                  <button
                    key={option.value}
                    onClick={() => setDateRange(option.value as CohortDateRangeType)}
                    className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          <span className="text-muted-foreground">grouped by</span>

          {/* Group By */}
          <Popover>
            <PopoverTrigger asChild>
              <button className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium rounded-md border border-indigo-200 transition-colors">
                {getGroupByLabel()}
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-48 p-2" align="start">
              <div className="space-y-1">
                <button
                  onClick={() => setGroupBy('months')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  Months
                </button>
                <button
                  onClick={() => setGroupBy('quarters')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  Quarters
                </button>
                <button
                  onClick={() => setGroupBy('years')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  Years
                </button>
              </div>
            </PopoverContent>
          </Popover>

          <span className="text-muted-foreground ml-2">based on</span>

          {/* X Axis */}
          <Popover>
            <PopoverTrigger asChild>
              <button className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium rounded-md border border-indigo-200 transition-colors">
                {getXAxisLabel()}
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-2" align="start">
              <div className="space-y-1">
                <button
                  onClick={() => setXAxis('created_date')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  Created Date
                </button>
                <button
                  onClick={() => setXAxis('last_interaction')}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                >
                  Last Interaction Date
                </button>
              </div>
            </PopoverContent>
          </Popover>

          {isPhoenix && (
            <>
              <span className="text-muted-foreground">from</span>
              <Popover>
                <PopoverTrigger asChild>
                  <button className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium rounded-md border border-indigo-200 transition-colors">
                    {pipelineLabel || 'All Pipelines'}
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-56 p-2" align="start">
                  <div className="space-y-1">
                    <button
                      onClick={() => setPipelineId('all')}
                      className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                    >
                      All Pipelines
                    </button>
                    {pipelines.map((pipeline) => (
                      <button
                        key={pipeline.id}
                        onClick={() => setPipelineId(pipeline.id)}
                        className="w-full text-left px-3 py-2 rounded-md hover:bg-muted text-sm"
                      >
                        {pipeline.label}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </>
          )}
        </div>
      </div>

      {/* Snapshot Status */}
      {snapshotLoading && (
        <div className="bg-white border border-border rounded-lg p-6 flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm">Assembling cohort...</span>
        </div>
      )}
      {!snapshotLoading && snapshotError && (
        <div className="bg-white border border-border rounded-lg p-6 text-sm text-red-600">
          Failed to load snapshot: {snapshotError}
        </div>
      )}
      {!snapshotLoading && !snapshotError && isSnapshotPending && (
        <div className="bg-white border border-border rounded-lg p-6 text-sm text-slate-600">
          {isPhoenix ? 'Phoenix' : 'Ember'} is active and working to get a snapshot of your CRM.
          They will be ready with the snapshot soon. They will let you know on email as soon as they
          are ready with a snapshot.
        </div>
      )}
      {!snapshotLoading && !snapshotError && !isSnapshotPending && hasEmptySnapshot && (
        <div className="bg-white border border-border rounded-lg p-6 text-sm text-slate-600">
          No cohorts match the selected filters yet.
        </div>
      )}

      {!snapshotLoading && !snapshotError && !isSnapshotPending && !hasEmptySnapshot && (
        <>
          {/* Interactive Legend with Totals - matching SegmentsChart */}
          <div className="flex flex-wrap gap-3">
            {segments.map((segment) => {
              const isHovered = hoveredSegment === segment.id;

              return (
                <div
                  key={segment.id}
                  onMouseEnter={() => setHoveredSegment(segment.id)}
                  onMouseLeave={() => setHoveredSegment(null)}
                  onClick={() => handleLegendClick(segment.id)}
                  className={cn(
                    'bg-white border rounded-lg px-4 py-2.5 shadow-sm transition-all duration-200 cursor-pointer',
                    isHovered
                      ? 'border-indigo-300 shadow-md scale-105'
                      : 'border-gray-200 hover:border-indigo-200'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="w-4 h-4 rounded-full flex-shrink-0"
                      style={{ backgroundColor: segment.color }}
                    />
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-gray-900">{segment.label}</span>
                      <span className="text-xs text-muted-foreground">
                        {yAxis === 'values'
                          ? `${formatCurrencyWithZero(segmentTotals[segment.id] || 0, currency)} total`
                          : `${segmentTotals[segment.id] || 0} total`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Chart - matching SegmentsChart */}
          <div className="bg-white border border-border rounded-lg p-6">
            <ResponsiveContainer width="100%" height={400}>
              <BarChart data={chartData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.04)" vertical={false} />
                <XAxis
                  dataKey="period"
                  stroke="hsl(var(--muted-foreground))"
                  style={{ fontSize: '13px', fontFamily: 'Inter' }}
                />
                <YAxis
                  stroke="hsl(var(--muted-foreground))"
                  style={{ fontSize: '13px', fontFamily: 'Inter' }}
                  tickFormatter={(value) =>
                    yAxis === 'values' ? formatCurrencyWithZero(Number(value), currency) : value
                  }
                />
                <Tooltip content={<CustomTooltip />} />
                {segments.map((segment, idx) => (
                  <Bar
                    key={segment.id}
                    dataKey={segment.id}
                    stackId="a"
                    fill={segment.color}
                    radius={idx === segments.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                    cursor="pointer"
                    isAnimationActive={false}
                    onClick={(data) => handleBarClick(segment.id, data.period)}
                    onMouseEnter={() => setHoveredSegment(segment.id)}
                    onMouseLeave={() => setHoveredSegment(null)}
                    opacity={hoveredSegment && hoveredSegment !== segment.id ? 0.4 : 1}
                    style={{ transition: 'opacity 200ms ease-in-out' }}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}

      {/* Selection confirmation is now shown in the fixed footer */}
    </div>
  );
};
