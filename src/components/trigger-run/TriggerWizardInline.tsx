/**
 * TriggerWizardInline Component
 *
 * Inline wizard for triggering Phoenix (Deal) or Ember (Lead) resurrection runs.
 * 4-step flow: Select Cohort → Preview → Rules → Launch
 *
 * Uses a vertical left-sidebar stepper layout for a polished workstation aesthetic.
 */

import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { VerticalRunStepper } from './VerticalRunStepper';
import { StepCohortSelection } from './StepCohortSelection';
import { StepPreview } from './StepPreview';
import { StepRuleSelection } from './StepRuleSelection';
import { StepLaunch } from './StepLaunch';
import type { CohortSelection, ResurrectionAgentType, SelectedRuleSet } from './types';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { apiPost } from '@/lib/api';

interface TriggerWizardInlineProps {
  agentType: ResurrectionAgentType;
  onClose: () => void;
}

export const TriggerWizardInline = ({ agentType, onClose }: TriggerWizardInlineProps) => {
  const navigate = useNavigate();
  const { workspaceId } = useAuth();

  const isPhoenix = agentType === 'phoenix';
  const agentName = isPhoenix ? 'Phoenix' : 'Ember';

  // Wizard state
  const [currentStep, setCurrentStep] = useState(1);
  const [selectedCohort, setSelectedCohort] = useState<CohortSelection | null>(null);
  const [selectedRuleSets, setSelectedRuleSets] = useState<SelectedRuleSet[]>([]);
  const [runName, setRunName] = useState('');
  const [isLaunching, setIsLaunching] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Generate default run name when cohort is selected
  const defaultRunName = useMemo(() => {
    if (!selectedCohort) return '';
    return `${selectedCohort.segment} - ${selectedCohort.period}`;
  }, [selectedCohort]);

  // Navigation handlers
  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    } else {
      onClose();
    }
  };

  const handleContinue = () => {
    if (currentStep < 4) {
      setCurrentStep(currentStep + 1);
      // Auto-set run name when entering step 4
      if (currentStep === 3 && !runName && defaultRunName) {
        setRunName(defaultRunName);
      }
    }
  };

  const handleCohortSelect = (cohort: CohortSelection) => {
    setSelectedCohort(cohort);
  };

  const handleClearCohort = () => {
    setSelectedCohort(null);
  };

  const handleLaunch = async () => {
    if (!selectedCohort || !workspaceId) return;

    setIsLaunching(true);
    setLaunchError(null);

    try {
      const dbAgentType = isPhoenix ? 'deal_resurrection' : 'lead_resurrection';
      const { data: agentConfig, error: configError } = await supabase
        .from('agent_configurations')
        .select('id')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', dbAgentType)
        .single();

      if (configError || !agentConfig) {
        throw new Error(
          `No ${agentName} agent configuration found. Please configure the agent first.`
        );
      }

      await apiPost('/api/agents/run', {
        agent_configuration_id: agentConfig.id,
        cohort: {
          segment: selectedCohort.segment,
          period: selectedCohort.period,
          count: selectedCohort.count,
          totalValue: selectedCohort.totalValue,
          avgValue: selectedCohort.avgValue,
          pipeline: selectedCohort.pipeline,
          pipelineId: selectedCohort.pipelineId,
          segmentId: selectedCohort.segmentId,
          segmentLabel: selectedCohort.segmentLabel,
          snapshotId: selectedCohort.snapshotId,
          snapshotDate: selectedCohort.snapshotDate,
          snapshotConfig: selectedCohort.snapshotConfig,
        },
        rule_set_ids: selectedRuleSets.map((rule) => rule.id),
        run_name: runName || `${selectedCohort.segment} - ${selectedCohort.period}`,
        cohort_snapshot_ids: selectedCohort.snapshotId ? [selectedCohort.snapshotId] : undefined,
      });

      setIsSuccess(true);
    } catch (err) {
      console.error('Failed to launch run:', err);
      setLaunchError(err instanceof Error ? err.message : 'Failed to start run');
    } finally {
      setIsLaunching(false);
    }
  };

  // handleStartAnother removed - only "Back to Inbox" button is shown

  // Determine if continue button should be enabled
  const canContinue = useMemo(() => {
    switch (currentStep) {
      case 1:
        return selectedCohort !== null;
      case 2:
        return true; // Preview is informational
      case 3:
        return selectedRuleSets.length > 0;
      case 4:
        return true;
      default:
        return false;
    }
  }, [currentStep, selectedCohort, selectedRuleSets]);

  return (
    <div className="h-full flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden">
      {/* Wizard Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">Trigger {agentName} Run</h1>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="text-slate-500 hover:text-slate-700"
        >
          Close
        </Button>
      </div>

      {/* Main Content Area: Stepper + Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Vertical Stepper Sidebar */}
        {!isSuccess && <VerticalRunStepper currentStep={currentStep} />}

        {/* Step Content + Footer */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {/* Scrollable Content */}
          <main className="flex-1 overflow-auto bg-slate-50">
            <div className="max-w-4xl mx-auto p-6">
              {isSuccess ? (
                // Success State
                <div className="flex flex-col items-center justify-center py-16">
                  <div
                    className={`w-20 h-20 rounded-full flex items-center justify-center mb-6 ${
                      isPhoenix ? 'bg-[#5B6B4F]/10' : 'bg-[#86198F]/10'
                    }`}
                  >
                    <CheckCircle2
                      className={`w-10 h-10 ${isPhoenix ? 'text-[#5B6B4F]' : 'text-[#86198F]'}`}
                    />
                  </div>
                  <h2 className="text-2xl font-semibold text-slate-900 mb-2">
                    {agentName} has started working
                  </h2>
                  <p className="text-slate-600 text-center max-w-md mb-2">
                    Analyzing {selectedCohort?.count} {isPhoenix ? 'deals' : 'leads'} with{' '}
                    {selectedRuleSets.length} rule set{selectedRuleSets.length !== 1 ? 's' : ''}.
                  </p>
                  <p className="text-slate-500 text-sm mb-8 text-center max-w-md">
                    You can close this window now. We'll email you when {agentName} has completed
                    the run.
                  </p>
                  <div className="flex gap-3">
                    <Button onClick={onClose}>Back to Inbox</Button>
                  </div>
                </div>
              ) : (
                // Step Content
                <>
                  {currentStep === 1 && (
                    <StepCohortSelection
                      agentType={agentType}
                      selectedCohort={selectedCohort}
                      onSelect={handleCohortSelect}
                      onClear={handleClearCohort}
                      onContinue={handleContinue}
                    />
                  )}

                  {currentStep === 2 && selectedCohort && (
                    <StepPreview
                      agentType={agentType}
                      cohort={selectedCohort}
                      onBack={handleBack}
                      onContinue={handleContinue}
                    />
                  )}

                  {currentStep === 3 && selectedCohort && (
                    <StepRuleSelection
                      agentType={agentType}
                      cohort={selectedCohort}
                      selectedRuleSets={selectedRuleSets}
                      onRuleSetsChange={setSelectedRuleSets}
                      onBack={handleBack}
                      onContinue={handleContinue}
                    />
                  )}

                  {currentStep === 4 && selectedCohort && (
                    <>
                      <StepLaunch
                        agentType={agentType}
                        cohort={selectedCohort}
                        selectedRuleSets={selectedRuleSets}
                        runName={runName}
                        onRunNameChange={setRunName}
                        onBack={handleBack}
                        onLaunch={handleLaunch}
                        isLaunching={isLaunching}
                        onEditCohort={() => setCurrentStep(1)}
                        onEditRules={() => setCurrentStep(3)}
                      />
                      {launchError && (
                        <div className="mt-4 max-w-2xl mx-auto p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
                          {launchError}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </main>

          {/* Footer Navigation (Step 1 with selection, or step 2 only) */}
          {!isSuccess && ((currentStep === 1 && selectedCohort !== null) || currentStep === 2) && (
            <footer className="bg-white border-t border-slate-200 px-6 py-4">
              <div className="max-w-4xl mx-auto flex items-center justify-between">
                {/* Left side content */}
                {currentStep === 1 && selectedCohort ? (
                  // Step 1: Selection details only
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center flex-shrink-0">
                      <span className="text-white text-sm">✓</span>
                    </div>
                    <div>
                      <p className="font-medium text-slate-900">
                        Selected: {selectedCohort.segment} • {selectedCohort.period}
                      </p>
                      <p className="text-sm text-slate-600">
                        {selectedCohort.count} {isPhoenix ? 'deals' : 'leads'}
                        {isPhoenix &&
                          selectedCohort.totalValue > 0 &&
                          ` • ₹${(selectedCohort.totalValue / 100000).toFixed(1)}L total value`}
                      </p>
                    </div>
                  </div>
                ) : (
                  // Steps 2-3: Back button
                  <Button variant="outline" onClick={handleBack}>
                    Back
                  </Button>
                )}

                {/* Right side: Buttons */}
                <div className="flex items-center gap-3">
                  {currentStep === 1 && selectedCohort && (
                    <Button variant="ghost" onClick={handleClearCohort}>
                      Clear
                    </Button>
                  )}
                  <Button onClick={handleContinue} disabled={!canContinue}>
                    Continue
                  </Button>
                </div>
              </div>
            </footer>
          )}
        </div>
      </div>
    </div>
  );
};
