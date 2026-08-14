/**
 * Trigger Resurrection Run Page
 *
 * Full-page wizard for triggering Phoenix (Deal) or Ember (Lead) resurrection runs.
 * 4-step flow: Select Cohort → Preview → Rules → Launch
 */

import { useState, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/Header';
import { AppSidebar } from '@/components/AppSidebar';
import { VerticalRunStepper } from '@/components/trigger-run/VerticalRunStepper';
import { StepCohortSelection } from '@/components/trigger-run/StepCohortSelection';
import { StepPreview } from '@/components/trigger-run/StepPreview';
import { StepRuleSelection } from '@/components/trigger-run/StepRuleSelection';
import { StepLaunch } from '@/components/trigger-run/StepLaunch';
import { CheckCircle2 } from 'lucide-react';
import type {
  CohortSelection,
  ResurrectionAgentType,
  SelectedRuleSet,
} from '@/components/trigger-run/types';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { apiPost } from '@/lib/api';

const TriggerResurrectionRun = () => {
  const { agentType } = useParams<{ agentType: string }>();
  const navigate = useNavigate();
  const { workspaceId } = useAuth();

  // Validate agent type
  const validAgentType: ResurrectionAgentType =
    agentType === 'phoenix' || agentType === 'ember' ? agentType : 'phoenix';

  const isPhoenix = validAgentType === 'phoenix';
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
      navigate('/home');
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

  const handleLaunch = async () => {
    if (!selectedCohort || !workspaceId) return;

    setIsLaunching(true);
    setLaunchError(null);

    try {
      // Look up the agent configuration for this resurrection agent type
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

      // Trigger the agent run with cohort data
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

  const handleStartAnother = () => {
    setCurrentStep(1);
    setSelectedCohort(null);
    setSelectedRuleSets([]);
    setRunName('');
    setIsSuccess(false);
  };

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
    <div className="h-screen flex flex-col">
      <Header />
      <div className="flex flex-1 overflow-hidden">
        <AppSidebar />
        <div className="flex-1 flex flex-col bg-slate-50 overflow-hidden">
          {/* Wizard Header */}
          <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
            <Link
              to="/home"
              className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
              Back to Inbox
            </Link>
            <h1 className="text-lg font-semibold text-slate-900">Trigger {agentName} Run</h1>
            <div className="w-32" /> {/* Spacer for centering */}
          </div>

          {/* Main Content: Vertical Stepper + Content */}
          <div className="flex-1 flex overflow-hidden">
            {/* Vertical Stepper Sidebar */}
            {!isSuccess && <VerticalRunStepper currentStep={currentStep} />}

            {/* Step Content + Footer */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              {/* Main Scrollable Content */}
              <main className="flex-1 overflow-auto">
                <div className="max-w-4xl mx-auto p-6">
                  {isSuccess ? (
                    // Success State
                    <div className="flex flex-col items-center justify-center py-16">
                      <div
                        className={`w-20 h-20 rounded-full flex items-center justify-center mb-6 ${
                          isPhoenix ? 'bg-orange-100' : 'bg-violet-100'
                        }`}
                      >
                        <CheckCircle2
                          className={`w-10 h-10 ${isPhoenix ? 'text-orange-500' : 'text-violet-500'}`}
                        />
                      </div>
                      <h2 className="text-2xl font-semibold text-slate-900 mb-2">
                        {agentName} Run Started!
                      </h2>
                      <p className="text-slate-600 text-center max-w-md mb-2">
                        Analyzing {selectedCohort?.count} {isPhoenix ? 'deals' : 'leads'} with{' '}
                        {selectedRuleSets.length} rule set{selectedRuleSets.length !== 1 ? 's' : ''}
                        .
                      </p>
                      <p className="text-slate-500 text-sm mb-8">
                        We'll email you when the analysis is complete.
                      </p>
                      <div className="flex gap-3">
                        <Button variant="outline" onClick={handleStartAnother}>
                          Start Another Run
                        </Button>
                        <Button onClick={() => navigate('/home')}>Back to Inbox</Button>
                      </div>
                    </div>
                  ) : (
                    // Step Content
                    <>
                      {currentStep === 1 && (
                        <StepCohortSelection
                          agentType={validAgentType}
                          selectedCohort={selectedCohort}
                          onSelect={handleCohortSelect}
                          onClear={() => setSelectedCohort(null)}
                          onContinue={handleContinue}
                        />
                      )}

                      {currentStep === 2 && selectedCohort && (
                        <StepPreview
                          agentType={validAgentType}
                          cohort={selectedCohort}
                          onBack={handleBack}
                          onContinue={handleContinue}
                        />
                      )}

                      {currentStep === 3 && selectedCohort && (
                        <StepRuleSelection
                          agentType={validAgentType}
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
                            agentType={validAgentType}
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

              {/* Footer Navigation (for step 2 only) */}
              {!isSuccess && currentStep === 2 && (
                <footer className="bg-white border-t border-slate-200 px-6 py-4">
                  <div className="max-w-4xl mx-auto flex justify-between">
                    <Button variant="outline" onClick={handleBack}>
                      Back
                    </Button>
                    <Button onClick={handleContinue} disabled={!canContinue}>
                      Continue
                    </Button>
                  </div>
                </footer>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TriggerResurrectionRun;
