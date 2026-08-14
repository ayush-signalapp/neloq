/**
 * AgentSummaryPanel Component
 *
 * Clean side-panel layout with:
 * - Education banner (agent description)
 * - Metric cards with inline team/pipeline filters
 * - Agent Insights card
 * - Footer CTA button
 *
 * For Resurrection Agents (Phoenix/Ember):
 * - Uses ResurrectionSideView with trigger and run history
 */

import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight, Inbox, Check, ChevronsUpDown } from 'lucide-react';
import { useFindings, EMPTY_METRICS } from '@/hooks/queries/useFindings';
import { useResurrectionRuns } from '@/hooks/queries/useResurrectionRuns';
import type { ResurrectionRun } from '@/hooks/queries/useResurrectionRuns';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandGroup, CommandItem } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import { type AgentState } from '@/lib/findings';
import { formatCurrencyWithZero } from '@/lib/currency';
import { AgentEducationBanner } from './AgentEducationBanner';

interface AgentSummaryPanelProps {
  agentState: AgentState | null;
}

// ResurrectionRun type imported from @/hooks/queries/useResurrectionRuns

// ============================================================================
// Active Run Skeleton - Ghost row with green CSS pulse
// ============================================================================
interface ActiveRunSkeletonProps {
  segmentName?: string;
  ruleSetName?: string;
}

const ActiveRunSkeleton = ({ segmentName, ruleSetName }: ActiveRunSkeletonProps) => (
  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden relative">
    <div className="p-4 flex flex-col gap-2">
      {/* Top Row: Segment Name + Running Badge */}
      <div className="flex items-center justify-between">
        {segmentName ? (
          <span className="text-sm font-medium text-slate-900">{segmentName}</span>
        ) : (
          <div className="h-4 w-40 bg-slate-100 rounded animate-pulse" />
        )}
        <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
          </span>
          Running
        </span>
      </div>

      {/* Rule Set Name */}
      {ruleSetName ? (
        <span className="text-xs text-slate-500">{ruleSetName}</span>
      ) : (
        <div className="h-3 w-32 bg-slate-100 rounded animate-pulse" />
      )}

      {/* Skeleton Timestamp */}
      <div className="h-3 w-28 bg-slate-100 rounded animate-pulse" />
    </div>

    {/* Green pulse overlay */}
    <div className="absolute inset-0 bg-gradient-to-r from-emerald-50/0 via-emerald-100/30 to-emerald-50/0 animate-green-pulse pointer-events-none" />
  </div>
);

// ============================================================================
// ResurrectionRunCard Sub-component - Expandable card with staggered animation
// ============================================================================
interface ResurrectionRunCardProps {
  run: ResurrectionRun;
  isExpanded: boolean;
  onToggle: () => void;
  index: number;
  agentId: AgentId;
}

const ResurrectionRunCard = ({
  run,
  isExpanded,
  onToggle,
  index,
  agentId,
}: ResurrectionRunCardProps) => {
  const navigate = useNavigate();

  const formattedTime = new Date(run.timestamp).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Handle navigate to findings with pre-selected filters
  const handleInvestigate = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent card toggle
    const params = new URLSearchParams();
    params.set('signal', 'opportunities');
    params.set('cohort_id', run.id);
    params.set('segment', run.segmentName);
    navigate(`/findings/${agentId}?${params.toString()}`);
  };

  // Handle running state - render skeleton instead
  if (run.status === 'running') {
    return (
      <ActiveRunSkeleton
        segmentName={run.displayName || run.segmentName}
        ruleSetName={run.ruleSetName}
      />
    );
  }

  const isFailed = run.status === 'failed';
  const badgeClasses = isFailed
    ? 'bg-red-50 text-red-700 border border-red-100'
    : 'bg-emerald-50 text-emerald-700 border border-emerald-100';
  const badgeText = isFailed ? 'Run Failed' : `${run.opportunitiesFound} Potential Opportunities`;

  return (
    <div
      className={cn(
        'bg-white rounded-xl border overflow-hidden transition-all duration-300 animate-cascade-in',
        isFailed ? 'border-red-200' : 'border-slate-200'
      )}
      style={{ animationDelay: `${index * 50}ms` }}
    >
      {/* Card Header - Always visible */}
      <button
        onClick={onToggle}
        className="w-full p-4 flex flex-col gap-2 hover:bg-slate-50 transition-colors text-left"
      >
        {/* Top Row: Segment Name + Badge */}
        <div className="flex items-center justify-between w-full">
          <span className="text-sm font-medium text-slate-900">
            {run.displayName || run.segmentName}
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-full',
              badgeClasses
            )}
          >
            {badgeText}
          </span>
        </div>

        {/* Middle Row: Rule Set Name */}
        <span className="text-xs text-slate-500">{run.ruleSetName}</span>

        {/* Bottom Row: Timestamp */}
        <span className="font-mono text-xs text-slate-400">{formattedTime}</span>
      </button>

      {/* Expanded Content - Staggered Cascade Animation */}
      <div
        className={cn(
          'overflow-hidden transition-all duration-300 ease-out',
          isExpanded ? 'max-h-64 opacity-100' : 'max-h-0 opacity-0'
        )}
      >
        <div className="px-4 pb-4">
          {/* AI Summary Bullets */}
          <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
            <ul className="space-y-1.5">
              {run.aiSummaryBullets.map((bullet, idx) => (
                <li
                  key={idx}
                  className={cn(
                    'flex items-start gap-2 text-sm text-slate-700',
                    isExpanded && 'animate-cascade-in'
                  )}
                  style={{ animationDelay: `${idx * 80}ms` }}
                >
                  <span className="text-primary mt-0.5">•</span>
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Footer - Ghost Button */}
          <div className="mt-3 flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              className="text-slate-500 hover:text-slate-900 hover:bg-slate-50"
              onClick={handleInvestigate}
            >
              Investigate Opportunities
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// ResurrectionSideView Sub-component - For Phoenix/Ember agents
// ============================================================================
interface ResurrectionSideViewProps {
  agentState: AgentState;
  metadata: (typeof AGENT_METADATA)[keyof typeof AGENT_METADATA];
}

const ResurrectionSideView = ({ agentState, metadata }: ResurrectionSideViewProps) => {
  const navigate = useNavigate();
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const isPhoenix = agentState.agentId === 'deal-resurrection';

  // Fetch resurrection runs via React Query (cached, with conditional polling)
  const { data: runsData, isPending: loading } = useResurrectionRuns(agentState.agentId);
  const runs = runsData?.runs ?? [];

  const handleToggle = (runId: string) => {
    setExpandedRunId((prev) => (prev === runId ? null : runId));
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header — Education + Trigger CTA as one cohesive unit */}
      <div className="p-6 bg-white border-b border-slate-200">
        <AgentEducationBanner
          agentId={agentState.agentId}
          className="mb-0"
          action={
            <Button
              className="w-auto bg-primary hover:bg-primary/90 text-white"
              onClick={() => navigate(`/home/trigger/${isPhoenix ? 'phoenix' : 'ember'}`)}
            >
              ✨ Trigger {metadata.name} Run
            </Button>
          }
        />
      </div>

      {/* Body - Previous Runs Feed */}
      <div className="flex-1 overflow-y-auto p-4">
        <h3 className="text-base font-semibold text-slate-900 mb-4">Previous Runs</h3>
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="bg-white rounded-xl border border-slate-200 p-4 animate-pulse"
              >
                <div className="h-4 w-40 bg-slate-100 rounded mb-2" />
                <div className="h-3 w-32 bg-slate-100 rounded mb-2" />
                <div className="h-3 w-28 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : runs.length === 0 ? (
          <AgentEducationBanner agentId={agentState.agentId} persistent />
        ) : (
          <div className="space-y-3">
            {runs.map((run, index) => (
              <ResurrectionRunCard
                key={run.id}
                run={run}
                isExpanded={expandedRunId === run.id}
                onToggle={() => handleToggle(run.id)}
                index={index}
                agentId={agentState.agentId}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// MetricCard Sub-component - Flat clickable section (no border/shadow)
// ============================================================================
interface MetricCardProps {
  signal: 'At Risk' | 'Stalled';
  count: number;
  value?: number;
  currency?: string;
  onViewClick: () => void;
  loading?: boolean;
}

const MetricCard = ({
  signal,
  count,
  value,
  currency,
  onViewClick,
  loading = false,
}: MetricCardProps) => {
  return (
    <div
      className={cn(
        'flex-1 min-w-0 rounded-lg p-4 transition-colors focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:outline-none',
        loading ? 'opacity-50 pointer-events-none' : 'cursor-pointer hover:bg-white'
      )}
      onClick={loading ? undefined : onViewClick}
      role="button"
      tabIndex={loading ? -1 : 0}
      onKeyDown={
        loading
          ? undefined
          : (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onViewClick();
              }
            }
      }
    >
      {/* Status Badge */}
      <div className="mb-2">
        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
          {signal}
        </span>
      </div>

      {/* Count */}
      {loading ? (
        <div className="h-8 w-12 bg-slate-100 rounded animate-pulse mb-2" />
      ) : (
        <p className="text-2xl font-bold text-slate-900 mb-1">{count}</p>
      )}

      {/* Value */}
      {value !== undefined &&
        (loading ? (
          <div className="h-4 w-24 bg-slate-100 rounded animate-pulse" />
        ) : (
          <p className="text-sm text-slate-500">
            {formatCurrencyWithZero(value, currency)} pipeline value
          </p>
        ))}
    </div>
  );
};

// ============================================================================
// Empty State
// ============================================================================
const EmptyState = () => (
  <Card className="h-full flex items-center justify-center bg-white border border-slate-200 shadow-sm">
    <CardContent className="text-center py-12">
      <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-4">
        <Inbox className="w-6 h-6 text-slate-400" />
      </div>
      <p className="text-slate-500">Select an agent to view details</p>
    </CardContent>
  </Card>
);

// ============================================================================
// Insight Renderer — parses structured insight text into visual sections
// ============================================================================

interface InsightSection {
  pipelineName?: string;
  headline: string;
  bullets: string[];
}

/**
 * Parse insight text into structured sections.
 *
 * Formats supported:
 * 1. Multi-pipeline Atlas:
 *    "Pipeline A\nHeadline\n• Bullet 1\n• Bullet 2\n\nPipeline B\nHeadline\n• Bullet"
 * 2. Single section (Iris or single-pipeline Atlas):
 *    "Headline\n• Bullet 1\n• Bullet 2"
 * 3. Legacy plain text:
 *    "No active findings - pipeline looks healthy"
 */
function parseInsightText(text: string): InsightSection[] {
  if (!text) return [];

  // If no newlines or bullets, treat as legacy plain text
  if (!text.includes('\n') && !text.includes('•')) {
    return [{ headline: text, bullets: [] }];
  }

  // Split by double-newline to get pipeline sections
  const rawSections = text.split('\n\n').filter((s) => s.trim());

  return rawSections.map((section) => {
    const lines = section.split('\n').filter((l) => l.trim());
    const bullets: string[] = [];
    const nonBulletLines: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('•')) {
        bullets.push(trimmed.slice(1).trim());
      } else {
        nonBulletLines.push(trimmed);
      }
    }

    // If 2+ non-bullet lines: first = pipeline name, second = headline
    // If 1 non-bullet line: just headline (no pipeline name)
    if (nonBulletLines.length >= 2) {
      return {
        pipelineName: nonBulletLines[0],
        headline: nonBulletLines.slice(1).join(' '),
        bullets,
      };
    }

    return {
      headline: nonBulletLines[0] || '',
      bullets,
    };
  });
}

const InsightRenderer = ({ text }: { text: string }) => {
  const sections = parseInsightText(text);

  if (sections.length === 0) {
    return <p className="text-sm text-slate-500">No insights available</p>;
  }

  // Legacy plain text with no bullets — render simply
  if (sections.length === 1 && sections[0].bullets.length === 0 && !sections[0].pipelineName) {
    return <p className="text-sm text-slate-600">{sections[0].headline}</p>;
  }

  return (
    <div className="space-y-3">
      {sections.map((section, idx) => (
        <div key={idx} className={idx > 0 ? 'pt-3 border-t border-slate-100' : ''}>
          {section.pipelineName && (
            <p className="text-xs uppercase text-slate-500 tracking-wide font-medium mb-1">
              {section.pipelineName}
            </p>
          )}
          {section.headline && (
            <p className="text-sm text-slate-600 leading-relaxed">{section.headline}</p>
          )}
          {section.bullets.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {section.bullets.map((bullet, bIdx) => (
                <li key={bIdx} className="text-sm text-slate-600 leading-relaxed pl-3 relative">
                  <span className="absolute left-0 top-0">•</span>
                  {bullet}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
};

// ============================================================================
// Main Component
// ============================================================================
const ALL_TEAMS_ID = 'all';
const ALL_PIPELINES_ID = 'all';

export const AgentSummaryPanel = ({ agentState }: AgentSummaryPanelProps) => {
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([ALL_TEAMS_ID]);
  const [teamDropdownOpen, setTeamDropdownOpen] = useState(false);
  const [selectedPipelineIds, setSelectedPipelineIds] = useState<string[]>([ALL_PIPELINES_ID]);
  const [pipelineDropdownOpen, setPipelineDropdownOpen] = useState(false);
  const navigate = useNavigate();

  // Reset filters when agent changes
  useEffect(() => {
    setSelectedTeamIds([ALL_TEAMS_ID]);
    setSelectedPipelineIds([ALL_PIPELINES_ID]);
  }, [agentState?.agentId]);

  // Fetch findings via React Query (cached, with keepPreviousData for instant agent switching)
  const { data: findingsData, isPending: loading } = useFindings({
    agentId: agentState?.agentId,
    teamIds: selectedTeamIds,
    pipelineIds: selectedPipelineIds,
  });

  const overallMetrics = findingsData?.overallMetrics ?? EMPTY_METRICS;
  const filteredMetrics = findingsData?.filteredMetrics ?? EMPTY_METRICS;
  const availableTeams = findingsData?.teams ?? [];
  const availablePipelines = findingsData?.pipelines ?? [];

  if (!agentState) {
    return <EmptyState />;
  }

  const metadata = AGENT_METADATA[agentState.agentId];
  const isDealGuardian = agentState.agentId === 'deal-guardian';

  // Check if this is a resurrection agent (Phoenix/Ember)
  const isResurrectionAgent =
    agentState.agentId === 'deal-resurrection' || agentState.agentId === 'lead-resurrection';

  // Render resurrection side view for Phoenix/Ember
  if (isResurrectionAgent) {
    return <ResurrectionSideView agentState={agentState} metadata={metadata} />;
  }

  const isDealAgent =
    agentState.agentId === 'deal-guardian' || agentState.agentId === 'deal-resurrection';
  const isTeamFiltered = !selectedTeamIds.includes(ALL_TEAMS_ID) && selectedTeamIds.length > 0;
  const isPipelineFiltered = isDealGuardian && !selectedPipelineIds.includes(ALL_PIPELINES_ID);
  const isFiltered = isTeamFiltered || isPipelineFiltered;
  const monthParam = new Date().toISOString().slice(0, 7) + '-01';

  // Toggle team selection
  const toggleTeam = (teamId: string) => {
    let newSelection: string[];
    if (teamId === ALL_TEAMS_ID) {
      newSelection = [ALL_TEAMS_ID];
    } else {
      if (selectedTeamIds.includes(teamId)) {
        newSelection = selectedTeamIds.filter((t) => t !== teamId && t !== ALL_TEAMS_ID);
        if (newSelection.length === 0) newSelection = [ALL_TEAMS_ID];
      } else {
        newSelection = [...selectedTeamIds.filter((t) => t !== ALL_TEAMS_ID), teamId];
      }
    }
    setSelectedTeamIds(newSelection);
  };

  const togglePipeline = (pipelineId: string) => {
    let newSelection: string[];
    if (pipelineId === ALL_PIPELINES_ID) {
      newSelection = [ALL_PIPELINES_ID];
    } else {
      if (selectedPipelineIds.includes(pipelineId)) {
        newSelection = selectedPipelineIds.filter(
          (p) => p !== pipelineId && p !== ALL_PIPELINES_ID
        );
        if (newSelection.length === 0) newSelection = [ALL_PIPELINES_ID];
      } else {
        newSelection = [...selectedPipelineIds.filter((p) => p !== ALL_PIPELINES_ID), pipelineId];
      }
    }
    setSelectedPipelineIds(newSelection);
  };

  // Button text helper
  const getTeamButtonText = () => {
    if (selectedTeamIds.includes(ALL_TEAMS_ID)) return 'All Teams';
    if (selectedTeamIds.length === 1) {
      return availableTeams.find((t) => t.id === selectedTeamIds[0])?.name || '1 team';
    }
    return `${selectedTeamIds.length} teams`;
  };

  const getPipelineButtonText = () => {
    if (!isDealGuardian) return 'All Pipelines';
    if (selectedPipelineIds.includes(ALL_PIPELINES_ID)) return 'All Pipelines';
    if (selectedPipelineIds.length === 1) {
      return availablePipelines.find((p) => p.id === selectedPipelineIds[0])?.name || '1 pipeline';
    }
    return `${selectedPipelineIds.length} pipelines`;
  };

  // Metrics — when filtered, show filtered metrics in-place; otherwise show overall
  const resolvedOverallMetrics = {
    atRiskCount: overallMetrics.atRiskCount ?? agentState.metrics.atRiskCount,
    stalledCount: overallMetrics.stalledCount ?? agentState.metrics.stalledCount,
    atRiskValue: overallMetrics.atRiskValue ?? 0,
    stalledValue: overallMetrics.stalledValue ?? 0,
  };

  const resolvedFilteredMetrics = {
    atRiskCount: filteredMetrics.atRiskCount ?? agentState.metrics.atRiskCount,
    stalledCount: filteredMetrics.stalledCount ?? agentState.metrics.stalledCount,
    atRiskValue: filteredMetrics.atRiskValue ?? 0,
    stalledValue: filteredMetrics.stalledValue ?? 0,
  };

  const displayMetrics = isFiltered ? resolvedFilteredMetrics : resolvedOverallMetrics;

  const teamOptions = [{ id: ALL_TEAMS_ID, name: 'All Teams' }, ...availableTeams];
  const pipelineOptions = [{ id: ALL_PIPELINES_ID, name: 'All Pipelines' }, ...availablePipelines];

  const buildFindingsQuery = (signals?: string[]) => {
    const params = new URLSearchParams();
    if (signals && signals.length > 0) {
      params.set('signal', signals.join(','));
    }
    // Active monitoring defaults to current month
    if (agentState.agentId === 'deal-guardian' || agentState.agentId === 'lead-monitor') {
      params.set('month', monthParam);
    }
    if (!selectedTeamIds.includes(ALL_TEAMS_ID)) {
      params.set('teams', selectedTeamIds.filter((id) => id !== ALL_TEAMS_ID).join(','));
    }
    if (isDealGuardian && !selectedPipelineIds.includes(ALL_PIPELINES_ID)) {
      params.set('pipeline', selectedPipelineIds.filter((id) => id !== ALL_PIPELINES_ID).join(','));
    }
    return params.toString();
  };

  // Navigation handler
  const handleViewClick = (signal: 'At Risk' | 'Stalled') => {
    const signalParam = signal === 'At Risk' ? 'at-risk' : 'stalled';
    const query = buildFindingsQuery([signalParam]);
    navigate(`/findings/${agentState.agentId}?${query}`);
  };

  return (
    <Card className="h-full flex flex-col bg-white border border-slate-200 shadow-sm overflow-hidden">
      <CardContent className="p-6 flex flex-col h-full overflow-auto">
        {/* Education Banner */}
        <AgentEducationBanner agentId={agentState.agentId} />

        {/* Filters + Metric cards */}
        <div className="mb-8">
          <div className="flex items-center gap-2 mb-4">
            {/* Team filter */}
            <Popover open={teamDropdownOpen} onOpenChange={setTeamDropdownOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  className="h-10 px-3 gap-2 justify-between bg-background border-slate-200 font-normal"
                >
                  {getTeamButtonText()}
                  <ChevronsUpDown className="w-4 h-4 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[200px] p-0 bg-background z-50" align="start">
                <Command>
                  <CommandGroup>
                    {teamOptions.map((team) => (
                      <CommandItem
                        key={team.id}
                        value={team.id}
                        onSelect={() => toggleTeam(team.id)}
                        className="cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <div
                            className={cn(
                              'h-4 w-4 border rounded flex items-center justify-center',
                              selectedTeamIds.includes(team.id)
                                ? 'bg-primary border-primary'
                                : 'border-border bg-background'
                            )}
                          >
                            {selectedTeamIds.includes(team.id) && (
                              <Check className="h-3 w-3 text-primary-foreground" />
                            )}
                          </div>
                          <span>{team.name}</span>
                        </div>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </Command>
              </PopoverContent>
            </Popover>

            {/* Pipeline filter (Atlas only) */}
            {isDealGuardian && (
              <Popover open={pipelineDropdownOpen} onOpenChange={setPipelineDropdownOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    className="h-10 px-3 gap-2 justify-between bg-background border-slate-200 font-normal"
                  >
                    {getPipelineButtonText()}
                    <ChevronsUpDown className="w-4 h-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[220px] p-0 bg-background z-50" align="start">
                  <Command>
                    <CommandGroup>
                      {pipelineOptions.map((pipeline) => (
                        <CommandItem
                          key={pipeline.id}
                          value={pipeline.id}
                          onSelect={() => togglePipeline(pipeline.id)}
                          className="cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <div
                              className={cn(
                                'h-4 w-4 border rounded flex items-center justify-center',
                                selectedPipelineIds.includes(pipeline.id)
                                  ? 'bg-primary border-primary'
                                  : 'border-border bg-background'
                              )}
                            >
                              {selectedPipelineIds.includes(pipeline.id) && (
                                <Check className="h-3 w-3 text-primary-foreground" />
                              )}
                            </div>
                            <span>{pipeline.name}</span>
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
          </div>

          {/* Metric cards — shared container, update in-place when filters change */}
          <div className="bg-slate-50 rounded-xl p-1">
            <div className="flex gap-1">
              <MetricCard
                signal="At Risk"
                count={displayMetrics.atRiskCount}
                value={isDealAgent ? displayMetrics.atRiskValue : undefined}
                currency={agentState.metrics.currency}
                onViewClick={() => handleViewClick('At Risk')}
                loading={loading}
              />
              <MetricCard
                signal="Stalled"
                count={displayMetrics.stalledCount}
                value={isDealAgent ? displayMetrics.stalledValue : undefined}
                currency={agentState.metrics.currency}
                onViewClick={() => handleViewClick('Stalled')}
                loading={loading}
              />
            </div>
          </div>
        </div>

        {/* Agent Insight */}
        <div className="mb-6">
          <div className="border-t border-slate-200 pt-4">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-slate-400 mt-0.5 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <InsightRenderer text={agentState.topInsight.text} />
              </div>
            </div>
          </div>
        </div>

        {/* Footer Button */}
        <div className="pt-4 border-t border-slate-200 mt-auto">
          <Button asChild className="w-full" variant="default">
            <Link
              to={`/findings/${agentState.agentId}?${buildFindingsQuery(['at-risk', 'stalled', 'opportunities'])}`}
            >
              View All {agentState.metrics.totalFindings} Items
              <ArrowRight className="w-4 h-4 ml-2" />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
