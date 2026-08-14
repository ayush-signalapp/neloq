/**
 * Home Page (Index)
 *
 * Displays the simplified home screen with:
 * - Welcome state on first run (agents haven't completed first analysis)
 * - Agent grid on left (4 agent cards) - collapses to icons in trigger mode
 * - Summary panel on right (selected agent's findings)
 * - Disabled agent panel when a disabled agent is selected
 * - Trigger wizard takes over the right panel when active
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams, useParams, useNavigate } from 'react-router-dom';
import { Header } from '@/components/Header';
import { AppSidebar } from '@/components/AppSidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  AgentGrid,
  AgentSummaryPanel,
  CollapsedAgentStrip,
  WelcomeState,
  DisabledAgentPanel,
} from '@/components/home';
import { TriggerWizardInline, type ResurrectionAgentType } from '@/components/trigger-run';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAgentStates, isFirstRunState } from '@/hooks/queries/useAgentStates';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';

/**
 * Transition phases for welcome → workstation animation.
 *
 * 'none'       – No transition active (either showing welcome or workstation)
 * 'exiting'    – WelcomeState is fading out (400ms)
 * 'entering'   – Workstation is fading in with cascade (400ms + stagger)
 */
type TransitionPhase = 'none' | 'exiting' | 'entering';

const Index = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { triggerAgent } = useParams<{ triggerAgent?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Agent states from React Query (cached, with conditional polling)
  const { agentStates, initialSyncCompleted, isLoading: loading } = useAgentStates();

  // Track if we were previously in first-run state (for transition toast)
  const wasFirstRunRef = useRef<boolean | null>(null);

  // Transition orchestration: welcome → workstation
  const [transitionPhase, setTransitionPhase] = useState<TransitionPhase>('none');
  // Hold first-run display during exit animation (prevents instant swap)
  const [showWelcomeOverride, setShowWelcomeOverride] = useState(false);
  // Store the findings count for the transition toast
  const transitionFindingsRef = useRef<number>(0);

  /**
   * Orchestrate the welcome → workstation transition.
   * Phase 1 (exiting):  Fade-out WelcomeState card (400ms)
   * Phase 2 (entering): Show workstation with fade-in-up + cascade (400ms + stagger)
   * Toast fires when entering phase begins.
   */
  const startTransition = useCallback((totalFindings: number) => {
    // Hold welcome visible during exit animation
    setShowWelcomeOverride(true);
    transitionFindingsRef.current = totalFindings;

    // Phase 1: Fade out welcome
    setTransitionPhase('exiting');

    setTimeout(() => {
      // Flip to workstation — React Query hook already has latest data
      setShowWelcomeOverride(false);

      // Phase 2: Fade in workstation
      setTransitionPhase('entering');

      // Show toast
      const findings = transitionFindingsRef.current;
      toast('Your agents are live', {
        description:
          findings > 0
            ? `Found ${findings} items needing attention.`
            : 'Your pipeline is being monitored.',
      });

      // Clear transition phase after entrance animation completes
      setTimeout(() => {
        setTransitionPhase('none');
      }, 600); // 400ms animation + 200ms buffer for stagger
    }, 450); // 400ms exit animation + 50ms pause
  }, []);

  // Detect transition from first-run → workstation
  useEffect(() => {
    const isNowFirstRun = isFirstRunState(agentStates, initialSyncCompleted);

    if (wasFirstRunRef.current === true && !isNowFirstRun) {
      // Agents just completed their first run — orchestrate graceful transition
      const atlasFindings = agentStates['deal-guardian']?.metrics.totalFindings || 0;
      const irisFindings = agentStates['lead-monitor']?.metrics.totalFindings || 0;
      startTransition(atlasFindings + irisFindings);
    }

    wasFirstRunRef.current = isNowFirstRun;
  }, [agentStates, initialSyncCompleted, startTransition]);

  // Determine if we're in trigger mode and derive associated IDs
  // Using a mapping approach for type safety without assertions
  const triggerModeConfig = (() => {
    if (triggerAgent === 'phoenix') {
      return {
        isTriggerMode: true as const,
        triggerAgentType: 'phoenix' as ResurrectionAgentType,
        triggerAgentId: 'deal-resurrection' as AgentId,
      };
    }
    if (triggerAgent === 'ember') {
      return {
        isTriggerMode: true as const,
        triggerAgentType: 'ember' as ResurrectionAgentType,
        triggerAgentId: 'lead-resurrection' as AgentId,
      };
    }
    return {
      isTriggerMode: false as const,
      triggerAgentType: null,
      triggerAgentId: null,
    };
  })();

  const { isTriggerMode } = triggerModeConfig;

  // Read agent from URL param, fallback to 'deal-guardian' (Atlas)
  const agentFromUrl = searchParams.get('agent') as AgentId | null;
  const initialAgent: AgentId =
    agentFromUrl && AGENT_METADATA[agentFromUrl] ? agentFromUrl : 'deal-guardian';

  const [selectedAgentId, setSelectedAgentId] = useState<AgentId>(initialAgent);

  // Update selected agent when URL param changes
  useEffect(() => {
    if (agentFromUrl && AGENT_METADATA[agentFromUrl]) {
      setSelectedAgentId(agentFromUrl);
    }
  }, [agentFromUrl]);

  // Handle agent selection - updates both state and URL for browser history
  const handleSelectAgent = (agentId: AgentId) => {
    setSelectedAgentId(agentId);
    // Update URL to preserve agent in browser history (replace to avoid history spam)
    setSearchParams({ agent: agentId }, { replace: true });
  };

  // Handle closing the trigger wizard
  const handleCloseTrigger = () => {
    // Navigate back to inbox with the triggering agent selected
    // triggerAgentId is guaranteed to be non-null when this handler is called
    // (only rendered when triggerModeConfig.isTriggerMode is true)
    navigate(`/home?agent=${triggerModeConfig.triggerAgentId ?? 'deal-resurrection'}`);
  };

  // Determine display states
  // Show welcome if: genuinely first-run OR being held visible during exit animation
  const isFirstRun =
    (!loading && isFirstRunState(agentStates, initialSyncCompleted)) || showWelcomeOverride;
  const selectedAgentDisabled = agentStates[selectedAgentId]?.status === 'Disabled';

  // Determine what to render in the right panel
  const renderRightPanel = () => {
    if (triggerModeConfig.isTriggerMode) {
      return (
        <TriggerWizardInline
          agentType={triggerModeConfig.triggerAgentType}
          onClose={handleCloseTrigger}
        />
      );
    }

    if (selectedAgentDisabled) {
      return (
        <DisabledAgentPanel
          key={selectedAgentId}
          agentId={selectedAgentId}
          onEnabled={() => {
            queryClient.refetchQueries({ queryKey: queryKeys.settings.agents });
          }}
        />
      );
    }

    return <AgentSummaryPanel agentState={agentStates[selectedAgentId]} />;
  };

  return (
    <TooltipProvider>
      <div className="h-screen flex flex-col">
        <Header />
        <div className="flex flex-1 overflow-hidden">
          <AppSidebar />
          <main className="flex-1 overflow-auto bg-muted p-6">
            {/* Main Content */}
            <div className="flex gap-6" style={{ height: 'calc(100vh - 120px)' }}>
              {/* Loading: Show spinner until we know which state to render */}
              {loading ? (
                <div className="flex-1 flex items-center justify-center">
                  <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
              ) : isFirstRun && !isTriggerMode ? (
                <div
                  className={cn('flex-1', transitionPhase === 'exiting' && 'animate-fade-out-down')}
                >
                  <WelcomeState />
                </div>
              ) : (
                <div
                  className={cn(
                    'flex gap-6 flex-1',
                    transitionPhase === 'entering' && 'animate-fade-in-up'
                  )}
                >
                  {/* Left: Agent Grid OR Collapsed Icons */}
                  {triggerModeConfig.isTriggerMode ? (
                    <CollapsedAgentStrip
                      agentStates={agentStates}
                      selectedAgentId={triggerModeConfig.triggerAgentId}
                      disabled={true}
                    />
                  ) : (
                    <div className="w-[360px] flex-shrink-0 overflow-auto">
                      <AgentGrid
                        agentStates={agentStates}
                        selectedAgentId={selectedAgentId}
                        onSelectAgent={handleSelectAgent}
                        animateEntrance={transitionPhase === 'entering'}
                      />
                    </div>
                  )}

                  {/* Right: Summary Panel, Disabled Panel, or Trigger Wizard */}
                  <div className="flex-1 min-w-0">{renderRightPanel()}</div>
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
};

export default Index;
