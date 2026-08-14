import { ChevronDown, ChevronUp, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ExpandedMetric } from './MetricWithTooltip';
import { formatCurrency } from './formatCurrency';
import { cn } from '@/lib/utils';
import { LiveBadge } from '../LiveBadge';

// =============================================================================
// HELPERS
// =============================================================================

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min${minutes > 1 ? 's' : ''} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days > 1 ? 's' : ''} ago`;
}

// =============================================================================
// TYPES
// =============================================================================

export interface ActiveMonitoringOutcome {
  id: string;
  monthYear: string;
  monthStart: string;
  isCurrentMonth: boolean;
  // Discovery
  monitored: number;
  flagged: number;
  dismissed: number;
  // Outcomes
  notified: number;
  progressed: number;
  engaged: number;
  won: number;
  noChange: number;
  pending: number;
  // Revenue
  totalValueFlagged: number;
  totalValueWon: number;
  // Pipeline (Atlas only, null for aggregate/Iris)
  pipelineId?: string | null;
  pipelineName?: string | null;
  // Meta
  lastComputedAt?: string | null;
}

export interface ResurrectionOutcome {
  id: string;
  cohortId: string;
  cohortName: string;
  runDate: string;
  status: 'running' | 'completed' | 'failed';
  progressPercent: number;
  // Discovery
  analyzedCount: number;
  opportunities: number;
  dismissed: number;
  // Outcomes
  notified: number;
  engaged: number;
  reopened: number;
  won: number;
  noActivity: number;
  // Revenue
  totalValueAnalyzed: number;
  totalValueWon: number;
  // Meta
  lastComputedAt?: string | null;
}

// =============================================================================
// TOOLTIP CONTENT
// =============================================================================

const ACTIVE_MONITORING_TOOLTIPS = {
  monitored: 'Unique deals/leads analyzed by the agent this month',
  flagged: 'Deals/leads where a risk signal was detected',
  dismissed: 'Findings marked as not requiring action',
  notified: 'Owners who received an alert about their flagged item',
  progressed: 'Deals that moved to a later stage after being flagged',
  engaged: 'Deals/leads with new human activity after being flagged',
  won: 'Deals that closed won after being flagged',
  noChange: 'Notified records with no stage change or activity',
  pending: 'Notified records awaiting resolution',
};

const RESURRECTION_TOOLTIPS = {
  analyzed: 'Total records from this cohort that the agent reviewed',
  opportunities: 'Records identified as worth re-engaging',
  dismissed: 'Findings marked as not worth pursuing',
  notified: 'Owners who received an alert about the opportunity',
  engaged: 'Records with new activity after being surfaced',
  wonReopened: 'Deals reopened or won after being resurfaced',
  noActivity: 'Surfaced opportunities with no engagement yet',
};

// =============================================================================
// ACTIVE MONITORING ROW
// =============================================================================

interface ActiveMonitoringRowProps {
  data: ActiveMonitoringOutcome;
  isExpanded: boolean;
  onToggle: () => void;
  onViewFindings: () => void;
  entityType?: 'deals' | 'leads';
  currency?: string;
}

export function ActiveMonitoringRow({
  data,
  isExpanded,
  onToggle,
  onViewFindings,
  entityType = 'deals',
  currency,
}: ActiveMonitoringRowProps) {
  const fmt = (value: number | null | undefined) => formatCurrency(value, currency);
  return (
    <Collapsible open={isExpanded} onOpenChange={onToggle}>
      <div
        className={cn(
          'border-b border-slate-100 transition-colors duration-200',
          isExpanded ? 'bg-slate-50' : 'hover:bg-muted/50',
          data.isCurrentMonth && 'border-l-2 border-l-emerald-500 bg-emerald-50/30'
        )}
      >
        {/* Collapsed Row */}
        <CollapsibleTrigger asChild>
          <div className="w-full cursor-pointer">
            <div className="flex items-center px-4 py-3">
              {/* Cohort */}
              <div className="w-[140px] flex-shrink-0 flex items-center gap-2">
                <span className="font-medium text-slate-900">{data.monthYear}</span>
                {data.isCurrentMonth && <LiveBadge />}
              </div>

              {/* Discovery - 3 columns */}
              <div className="flex-[3] flex items-center justify-around pr-4 text-sm text-slate-700">
                <div className="text-center">{data.monitored}</div>
                <div className="text-center">{data.flagged}</div>
                <div className="text-center">{data.dismissed}</div>
              </div>

              {/* Divider */}
              <div className="w-px h-6 bg-slate-200" />

              {/* Outcomes - 5 columns */}
              <div className="flex-[5] flex items-center justify-around pl-4 text-sm">
                <div className="text-center text-blue-600">{data.progressed}</div>
                <div className="text-center text-cyan-600">{data.engaged}</div>
                <div className="text-center text-emerald-600 font-medium">
                  {data.won}
                  {entityType !== 'leads' && data.totalValueWon > 0 && (
                    <span className="text-xs text-muted-foreground ml-1">
                      ({fmt(data.totalValueWon)})
                    </span>
                  )}
                </div>
                <div className="text-center text-red-500">{data.noChange}</div>
                <div className="text-center text-amber-600">{data.pending}</div>
              </div>

              {/* Chevron */}
              <div className="w-12 flex-shrink-0 flex justify-center">
                {isExpanded ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                )}
              </div>
            </div>
          </div>
        </CollapsibleTrigger>

        {/* Expanded Content */}
        <CollapsibleContent>
          <div className="px-4 pb-4 pt-2 bg-slate-50 border-t border-slate-100">
            <div className="grid grid-cols-2 gap-8">
              {/* Discovery Column */}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
                  Discovery
                </h4>
                <div className="space-y-1">
                  <ExpandedMetric
                    label="Monitored"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.monitored}
                    value={data.monitored}
                  />
                  <ExpandedMetric
                    label="Flagged"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.flagged}
                    value={data.flagged}
                    revenue={entityType !== 'leads' ? data.totalValueFlagged : undefined}
                    formatRevenue={fmt}
                  />
                  <ExpandedMetric
                    label="Dismissed"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.dismissed}
                    value={data.dismissed}
                  />
                </div>
              </div>

              {/* Outcomes Column */}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
                  Outcomes <span className="font-normal">(of {data.notified} notified)</span>
                </h4>
                <div className="space-y-1">
                  <ExpandedMetric
                    label="Progressed"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.progressed}
                    value={data.progressed}
                    colorClass="text-blue-600"
                  />
                  <ExpandedMetric
                    label="Engaged"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.engaged}
                    value={data.engaged}
                    colorClass="text-cyan-600"
                  />
                  <ExpandedMetric
                    label="Won"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.won}
                    value={data.won}
                    revenue={entityType !== 'leads' ? data.totalValueWon : undefined}
                    formatRevenue={fmt}
                    colorClass="text-emerald-600"
                  />
                  <ExpandedMetric
                    label="No Change"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.noChange}
                    value={data.noChange}
                    colorClass="text-red-500"
                  />
                  <ExpandedMetric
                    label="Pending"
                    tooltip={ACTIVE_MONITORING_TOOLTIPS.pending}
                    value={data.pending}
                    colorClass="text-amber-600"
                  />
                </div>
              </div>
            </div>

            {/* Data Freshness */}
            {data.lastComputedAt && (
              <p className="text-xs text-muted-foreground mt-3">
                Updated {formatRelativeTime(data.lastComputedAt)}
              </p>
            )}

            {/* View Findings Button */}
            <div className="mt-4 pt-4 border-t border-slate-200">
              <Button
                variant="outline"
                className="w-full justify-center gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewFindings();
                }}
              >
                View {data.flagged} Findings
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

// =============================================================================
// RESURRECTION ROW
// =============================================================================

interface ResurrectionRowProps {
  data: ResurrectionOutcome;
  isExpanded: boolean;
  onToggle: () => void;
  onViewFindings: () => void;
  entityType: 'deals' | 'leads';
  currency?: string;
}

export function ResurrectionRow({
  data,
  isExpanded,
  onToggle,
  onViewFindings,
  entityType,
  currency,
}: ResurrectionRowProps) {
  const isRunning = data.status === 'running';
  const isFailed = data.status === 'failed';
  const isInactive = isRunning || isFailed;
  const fmt = (value: number | null | undefined) => formatCurrency(value, currency);

  const formatRunDate = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  return (
    <Collapsible open={isExpanded && !isInactive} onOpenChange={isInactive ? undefined : onToggle}>
      <div
        className={cn(
          'border-b border-slate-100 transition-colors duration-200',
          isFailed
            ? 'bg-red-50/30 border-l-2 border-l-red-400 cursor-default'
            : isRunning
              ? 'bg-blue-50/30 cursor-default'
              : isExpanded
                ? 'bg-slate-50'
                : 'hover:bg-muted/50'
        )}
      >
        {/* Collapsed Row */}
        <CollapsibleTrigger asChild disabled={isInactive}>
          <div className={cn('w-full', !isInactive && 'cursor-pointer')}>
            <div className="flex items-center px-4 py-3">
              {/* Cohort Info */}
              <div className="w-[180px] flex-shrink-0">
                <div className="font-medium text-slate-900 truncate">{data.cohortName}</div>
                {isFailed ? (
                  <div className="flex items-center gap-2 mt-1">
                    <div className="h-1.5 w-1.5 rounded-full bg-red-500" />
                    <span className="text-xs text-red-600">Failed</span>
                  </div>
                ) : isRunning ? (
                  <div className="flex items-center gap-2 mt-1">
                    <div className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-pulse" />
                    <span className="text-xs text-blue-600">Running ({data.progressPercent}%)</span>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 mt-0.5">
                    {formatRunDate(data.runDate)} &bull; {data.analyzedCount} analyzed
                  </div>
                )}
              </div>

              {/* Discovery */}
              <div className="flex-1 flex items-center justify-around pr-4 text-sm text-slate-700">
                <div className="text-center">{isInactive ? '--' : data.analyzedCount}</div>
                <div className="text-center">{isInactive ? '--' : data.opportunities}</div>
                <div className="text-center">{isInactive ? '--' : data.dismissed}</div>
              </div>

              {/* Divider */}
              <div className="w-px h-6 bg-slate-200" />

              {/* Outcomes */}
              <div className="flex-1 flex items-center justify-around pl-4 text-sm">
                <div className="text-center text-blue-600">{isInactive ? '--' : data.engaged}</div>
                <div className="text-center text-emerald-600 font-medium">
                  {isInactive ? '--' : data.won}
                  {!isInactive && data.totalValueWon > 0 && (
                    <span className="text-xs text-muted-foreground ml-1">
                      ({fmt(data.totalValueWon)})
                    </span>
                  )}
                </div>
                <div className="text-center text-red-500">
                  {isInactive ? '--' : data.noActivity}
                </div>
              </div>

              {/* Chevron */}
              <div className="w-12 flex-shrink-0 flex justify-center">
                {!isInactive &&
                  (isExpanded ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  ))}
              </div>
            </div>
          </div>
        </CollapsibleTrigger>

        {/* Expanded Content */}
        <CollapsibleContent>
          <div className="px-4 pb-4 pt-2 bg-slate-50 border-t border-slate-100">
            <div className="grid grid-cols-2 gap-8">
              {/* Discovery Column */}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
                  Discovery
                </h4>
                <div className="space-y-1">
                  <ExpandedMetric
                    label="Analyzed"
                    tooltip={RESURRECTION_TOOLTIPS.analyzed}
                    value={data.analyzedCount}
                  />
                  <ExpandedMetric
                    label="Opportunities"
                    tooltip={RESURRECTION_TOOLTIPS.opportunities}
                    value={data.opportunities}
                    revenue={data.totalValueAnalyzed}
                    formatRevenue={fmt}
                  />
                  <ExpandedMetric
                    label="Dismissed"
                    tooltip={RESURRECTION_TOOLTIPS.dismissed}
                    value={data.dismissed}
                  />
                </div>
              </div>

              {/* Outcomes Column */}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
                  Outcomes <span className="font-normal">(of {data.notified} notified)</span>
                </h4>
                <div className="space-y-1">
                  <ExpandedMetric
                    label="Engaged"
                    tooltip={RESURRECTION_TOOLTIPS.engaged}
                    value={data.engaged}
                    colorClass="text-blue-600"
                  />
                  <ExpandedMetric
                    label={entityType === 'deals' ? 'Won/Reopened' : 'Won'}
                    tooltip={RESURRECTION_TOOLTIPS.wonReopened}
                    value={data.won + (entityType === 'deals' ? data.reopened : 0)}
                    revenue={data.totalValueWon}
                    formatRevenue={fmt}
                    colorClass="text-emerald-600"
                  />
                  <ExpandedMetric
                    label="No Activity"
                    tooltip={RESURRECTION_TOOLTIPS.noActivity}
                    value={data.noActivity}
                    colorClass="text-red-500"
                  />
                </div>
              </div>
            </div>

            {/* Data Freshness */}
            {data.lastComputedAt && (
              <p className="text-xs text-muted-foreground mt-3">
                Updated {formatRelativeTime(data.lastComputedAt)}
              </p>
            )}

            {/* View Findings Button */}
            <div className="mt-4 pt-4 border-t border-slate-200">
              <Button
                variant="outline"
                className="w-full justify-center gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewFindings();
                }}
              >
                View {data.opportunities} Opportunities
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
