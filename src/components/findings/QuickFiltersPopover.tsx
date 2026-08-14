/**
 * QuickFiltersPopover
 *
 * Wraps the 6 quick filter chips (Agent, Month/Cohort, Signal, Pipeline, Team, Outcome)
 * into a single Popover trigger. The trigger displays a summary string and the active
 * agent's avatar. Internal open/close states for each sub-filter are managed locally.
 */

import { useState } from 'react';
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import type { ActiveMonitoringOutcome } from '@/components/outcomes/shared/OutcomeRow';
import type { ResurrectionOutcome } from '@/components/outcomes/shared/OutcomeRow';

import {
  AGENT_AVATARS,
  SIGNAL_OPTIONS,
  OUTCOME_OPTIONS,
  ALL_TEAMS_LABEL,
  ALL_PIPELINES_LABEL,
  ALL_OUTCOMES_LABEL,
  type SignalOption,
  type TeamOption,
  type PipelineOption,
} from './quick-filter-constants';

// ─── Props ─────────────────────────────────────────────────────

export interface QuickFiltersPopoverProps {
  // Agent
  selectedAgent: AgentId;
  onAgentChange: (agent: AgentId) => void;

  // Cohort / month
  isResurrectionAgent: boolean;
  isDealGuardian: boolean;
  cohortLoading: boolean;
  cohortButtonText: string;
  effectiveMonthParam: string | null;
  cohortIdParam: string | null;
  monthOptions: ActiveMonitoringOutcome[];
  runOptions: ResurrectionOutcome[];
  onCohortChange: (value: string) => void;

  // Signal
  selectedSignals: SignalOption[];
  onToggleSignal: (signal: SignalOption) => void;

  // Pipeline
  selectedPipelines: string[];
  pipelineOptions: PipelineOption[];
  onTogglePipeline: (pipelineId: string) => void;

  // Team
  selectedTeams: string[];
  teamOptions: TeamOption[];
  onToggleTeam: (teamId: string) => void;

  // Outcome
  selectedOutcomes: string[];
  onToggleOutcome: (outcome: string) => void;

  // Button text helpers (computed in parent)
  signalButtonText: string;
  pipelineButtonText: string;
  teamButtonText: string;
  outcomeButtonText: string;
}

// ─── Component ─────────────────────────────────────────────────

export function QuickFiltersPopover({
  selectedAgent,
  onAgentChange,
  isResurrectionAgent,
  isDealGuardian,
  cohortLoading,
  cohortButtonText,
  effectiveMonthParam,
  cohortIdParam,
  monthOptions,
  runOptions,
  onCohortChange,
  selectedSignals,
  onToggleSignal,
  selectedPipelines,
  pipelineOptions,
  onTogglePipeline,
  selectedTeams,
  teamOptions,
  onToggleTeam,
  selectedOutcomes,
  onToggleOutcome,
  signalButtonText,
  pipelineButtonText,
  teamButtonText,
  outcomeButtonText,
}: QuickFiltersPopoverProps) {
  // Outer popover
  const [open, setOpen] = useState(false);

  // Inner sub-filter open states
  const [agentOpen, setAgentOpen] = useState(false);
  const [cohortOpen, setCohortOpen] = useState(false);
  const [signalOpen, setSignalOpen] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [outcomeOpen, setOutcomeOpen] = useState(false);

  const metadata = AGENT_METADATA[selectedAgent];

  // ─── Summary text ──────────────────────────────────────────────
  const summaryText = (() => {
    const parts: string[] = [metadata.name];

    if (selectedSignals.length === 1) {
      parts.push(selectedSignals[0]);
    } else if (selectedSignals.length > 1) {
      parts.push(`${selectedSignals.length} Signals`);
    }

    // Abbreviated month from cohortButtonText (e.g., "March 2026" → "Mar 2026")
    if (
      cohortButtonText &&
      cohortButtonText !== 'Current Month' &&
      cohortButtonText !== 'All Runs'
    ) {
      // Try to abbreviate month name
      const monthMatch = cohortButtonText.match(/^(\w+)\s+(\d{4})$/);
      if (monthMatch) {
        parts.push(`${monthMatch[1].slice(0, 3)} ${monthMatch[2]}`);
      } else {
        parts.push(cohortButtonText);
      }
    }

    if (!selectedPipelines.includes(ALL_PIPELINES_LABEL) && isDealGuardian) {
      parts.push(
        selectedPipelines.length === 1 ? '1 Pipeline' : `${selectedPipelines.length} Pipelines`
      );
    }

    if (!selectedTeams.includes(ALL_TEAMS_LABEL)) {
      parts.push(selectedTeams.length === 1 ? '1 Team' : `${selectedTeams.length} Teams`);
    }

    if (!selectedOutcomes.includes(ALL_OUTCOMES_LABEL)) {
      parts.push(
        selectedOutcomes.length === 1 ? '1 Outcome' : `${selectedOutcomes.length} Outcomes`
      );
    }

    return parts.join(' \u00B7 ');
  })();

  // ─── Render ────────────────────────────────────────────────────

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-10 px-3 gap-2 bg-background font-normal transition-all duration-200 ease-out"
        >
          <img
            src={AGENT_AVATARS[selectedAgent]}
            alt=""
            className="w-5 h-5 rounded-full object-cover"
          />
          <span className="truncate max-w-[400px]">{summaryText}</span>
          <ChevronsUpDown className="w-3.5 h-3.5 opacity-50 flex-shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[404px] p-3" align="start">
        <div className="grid grid-cols-2 gap-2">
          {/* Row 1: Agent + Month/Cohort */}
          {/* Filter 1: Agent (single-select with avatar) */}
          <Popover open={agentOpen} onOpenChange={setAgentOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 px-3 w-full relative bg-background font-normal"
              >
                <span className="flex items-center gap-2">
                  <img
                    src={AGENT_AVATARS[selectedAgent]}
                    alt=""
                    className="w-6 h-6 rounded-full object-cover shrink-0"
                  />
                  <span>{metadata.name}</span>
                </span>
                <ChevronsUpDown className="w-4 h-4 opacity-50 shrink-0 absolute right-3" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[200px] p-1" align="start">
              {(Object.keys(AGENT_METADATA) as AgentId[]).map((id) => (
                <button
                  key={id}
                  onClick={() => {
                    onAgentChange(id);
                    setAgentOpen(false);
                  }}
                  className={cn(
                    'w-full flex items-center gap-3 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors',
                    selectedAgent === id && 'bg-slate-100'
                  )}
                >
                  <img
                    src={AGENT_AVATARS[id]}
                    alt=""
                    className="w-7 h-7 rounded-full object-cover"
                  />
                  <span className="text-sm">{AGENT_METADATA[id].name}</span>
                  {selectedAgent === id && <Check className="w-4 h-4 ml-auto text-primary" />}
                </button>
              ))}
            </PopoverContent>
          </Popover>

          {/* Filter 2: Cohort (single-select — months or runs) */}
          <Popover open={cohortOpen} onOpenChange={setCohortOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 px-3 gap-2 w-full min-w-0 justify-between bg-background font-normal"
                disabled={cohortLoading}
              >
                {cohortLoading ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading...
                  </span>
                ) : (
                  <span className="truncate">{cohortButtonText}</span>
                )}
                <ChevronsUpDown className="w-4 h-4 opacity-50 flex-shrink-0" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[260px] p-1 max-h-[300px] overflow-auto" align="start">
              {!isResurrectionAgent ? (
                // Active monitoring: month list
                monthOptions.length > 0 ? (
                  monthOptions.map((m) => (
                    <button
                      key={m.monthStart}
                      onClick={() => {
                        onCohortChange(m.monthStart);
                        setCohortOpen(false);
                      }}
                      className={cn(
                        'w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors',
                        effectiveMonthParam === m.monthStart && 'bg-slate-100'
                      )}
                    >
                      <span className="text-sm">{m.monthYear}</span>
                      {effectiveMonthParam === m.monthStart && (
                        <Check className="w-4 h-4 ml-auto text-primary" />
                      )}
                    </button>
                  ))
                ) : (
                  <div className="px-3 py-2 text-sm text-slate-400">No months available</div>
                )
              ) : (
                // Resurrection: "All Runs" + run list
                <>
                  <button
                    onClick={() => {
                      onCohortChange('all');
                      setCohortOpen(false);
                    }}
                    className={cn(
                      'w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors',
                      !cohortIdParam && 'bg-slate-100'
                    )}
                  >
                    <span className="text-sm">All Runs</span>
                    {!cohortIdParam && <Check className="w-4 h-4 ml-auto text-primary" />}
                  </button>
                  {runOptions.length > 0 ? (
                    runOptions.map((r) => (
                      <button
                        key={r.cohortId}
                        onClick={() => {
                          onCohortChange(r.cohortId);
                          setCohortOpen(false);
                        }}
                        className={cn(
                          'w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors',
                          cohortIdParam === r.cohortId && 'bg-slate-100'
                        )}
                      >
                        <span className="text-sm truncate">
                          {r.cohortName}
                          {r.status === 'running' && (
                            <span className="text-xs text-amber-600 ml-1">(Running)</span>
                          )}
                        </span>
                        {cohortIdParam === r.cohortId && (
                          <Check className="w-4 h-4 ml-auto text-primary flex-shrink-0" />
                        )}
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-sm text-slate-400">No runs yet</div>
                  )}
                </>
              )}
            </PopoverContent>
          </Popover>
          {/* Row 2: Signal + Pipeline (conditional on isDealGuardian) */}
          {/* Filter 3: Risk/Opportunity Type (multi-select) */}
          <Popover open={signalOpen} onOpenChange={setSignalOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 px-3 gap-2 w-full min-w-0 justify-between bg-background font-normal"
              >
                <span className="truncate">{signalButtonText}</span>
                <ChevronsUpDown className="w-4 h-4 opacity-50 shrink-0" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[220px] p-1" align="start">
              {SIGNAL_OPTIONS.map((signal) => (
                <button
                  key={signal}
                  onClick={() => onToggleSignal(signal)}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors"
                >
                  <div
                    className={cn(
                      'h-4 w-4 border rounded flex items-center justify-center',
                      selectedSignals.includes(signal)
                        ? 'bg-primary border-primary'
                        : 'border-border bg-background'
                    )}
                  >
                    {selectedSignals.includes(signal) && (
                      <Check className="h-3 w-3 text-primary-foreground" />
                    )}
                  </div>
                  <span className="text-sm">{signal}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>

          {/* Filter 4: Pipelines (deal-guardian only) */}
          {isDealGuardian && (
            <Popover open={pipelineOpen} onOpenChange={setPipelineOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className="h-9 px-3 gap-2 w-full min-w-0 justify-between bg-background font-normal"
                >
                  <span className="truncate">{pipelineButtonText}</span>
                  <ChevronsUpDown className="w-4 h-4 opacity-50 shrink-0" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[240px] p-1" align="start">
                {pipelineOptions.map((pipeline) => (
                  <button
                    key={pipeline.id}
                    onClick={() => onTogglePipeline(pipeline.id)}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors"
                  >
                    <div
                      className={cn(
                        'h-4 w-4 border rounded flex items-center justify-center',
                        selectedPipelines.includes(pipeline.id)
                          ? 'bg-primary border-primary'
                          : 'border-border bg-background'
                      )}
                    >
                      {selectedPipelines.includes(pipeline.id) && (
                        <Check className="h-3 w-3 text-primary-foreground" />
                      )}
                    </div>
                    <span className="text-sm">{pipeline.name}</span>
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          )}

          {/* Row 3: Team + Outcome */}
          {/* Filter 5: Teams (multi-select) */}
          <Popover open={teamOpen} onOpenChange={setTeamOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 px-3 gap-2 w-full min-w-0 justify-between bg-background font-normal"
              >
                <span className="truncate">{teamButtonText}</span>
                <ChevronsUpDown className="w-4 h-4 opacity-50 shrink-0" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[200px] p-1" align="start">
              {teamOptions.map((team) => (
                <button
                  key={team.id}
                  onClick={() => onToggleTeam(team.id)}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors"
                >
                  <div
                    className={cn(
                      'h-4 w-4 border rounded flex items-center justify-center',
                      selectedTeams.includes(team.id)
                        ? 'bg-primary border-primary'
                        : 'border-border bg-background'
                    )}
                  >
                    {selectedTeams.includes(team.id) && (
                      <Check className="h-3 w-3 text-primary-foreground" />
                    )}
                  </div>
                  <span className="text-sm">{team.name}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>

          {/* Filter 6: Outcomes (multi-select) */}
          <Popover open={outcomeOpen} onOpenChange={setOutcomeOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 px-3 gap-2 w-full min-w-0 justify-between bg-background font-normal"
              >
                <span className="truncate">{outcomeButtonText}</span>
                <ChevronsUpDown className="w-4 h-4 opacity-50 shrink-0" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[200px] p-1" align="start">
              <button
                onClick={() => onToggleOutcome(ALL_OUTCOMES_LABEL)}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors"
              >
                <div
                  className={cn(
                    'h-4 w-4 border rounded flex items-center justify-center',
                    selectedOutcomes.includes(ALL_OUTCOMES_LABEL)
                      ? 'bg-primary border-primary'
                      : 'border-border bg-background'
                  )}
                >
                  {selectedOutcomes.includes(ALL_OUTCOMES_LABEL) && (
                    <Check className="h-3 w-3 text-primary-foreground" />
                  )}
                </div>
                <span className="text-sm">All Outcomes</span>
              </button>
              {OUTCOME_OPTIONS.map((outcome) => (
                <button
                  key={outcome}
                  onClick={() => onToggleOutcome(outcome)}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors"
                >
                  <div
                    className={cn(
                      'h-4 w-4 border rounded flex items-center justify-center',
                      selectedOutcomes.includes(outcome)
                        ? 'bg-primary border-primary'
                        : 'border-border bg-background'
                    )}
                  >
                    {selectedOutcomes.includes(outcome) && (
                      <Check className="h-3 w-3 text-primary-foreground" />
                    )}
                  </div>
                  <span className="text-sm">{outcome}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>
      </PopoverContent>
    </Popover>
  );
}
