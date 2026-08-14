import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { NaturalLanguageRuleBuilder } from '@/components/natural-language-builder/NaturalLanguageRuleBuilder';
import { DealNaturalLanguageRuleBuilder } from '@/components/natural-language-builder/DealNaturalLanguageRuleBuilder';
import { SignalConfig } from '@/components/natural-language-builder/EnhancedMagicMultiSelect';

interface AIRulesConfigurationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isOnboarding?: boolean;
  initialTab?: 'leads' | 'deals';
  onConfirmComplete?: () => void;
  initialData?: {
    lead_monitor?: {
      rule_set: any[];
      signals_to_watch: string[];
    };
    deal_guardians?: any[];
  };
  dealStageAttribute?: any; // For stage ID to label mapping
  leadStatusAttribute?: any; // For lead status options
  activeStagesByPipeline?: Record<string, string[]>; // Filter stages by pipeline from user's filter selections
  activeLeadStatuses?: string[]; // Filter lead statuses from user's filter selections
  savedLeadMonitorRules?: any[]; // For persistence
  savedLeadMonitorSignals?: string[]; // For persistence
  savedDealGuardianRuleSets?: any[]; // For persistence
  savedSignalConfig?: Record<string, SignalConfig>; // For persistence
  onSaveLeadMonitor?: (
    rules: any[],
    signals: string[],
    config: Record<string, SignalConfig>
  ) => void;
  onSaveDealGuardian?: (ruleSets: any[], config: Record<string, SignalConfig>) => void;
}

export const AIRulesConfigurationModal = ({
  open,
  onOpenChange,
  isOnboarding = false,
  initialTab,
  onConfirmComplete,
  initialData,
  dealStageAttribute,
  leadStatusAttribute,
  activeStagesByPipeline,
  activeLeadStatuses,
  savedLeadMonitorRules,
  savedLeadMonitorSignals,
  savedDealGuardianRuleSets,
  savedSignalConfig,
  onSaveLeadMonitor,
  onSaveDealGuardian,
}: AIRulesConfigurationModalProps) => {
  const [activeTab, setActiveTab] = useState<'leads' | 'deals'>(initialTab || 'leads');

  // Shared signal configuration state (lifted to parent for cross-tab sharing)
  const [signalConfig, setSignalConfig] = useState<Record<string, SignalConfig>>(
    savedSignalConfig || {
      'Track other keywords': { keywords: [], trackOther: false },
      'Evaluating Competition': { keywords: [], trackOther: false },
    }
  );

  // Sync activeTab with initialTab when modal opens or initialTab changes
  useEffect(() => {
    if (open && initialTab) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  // Sync internal signalConfig with external savedSignalConfig when it changes
  useEffect(() => {
    if (savedSignalConfig) {
      setSignalConfig(savedSignalConfig);
    }
  }, [savedSignalConfig]);

  const handleSignalConfigChange = (
    signalName: string,
    keywords: string[],
    trackOther: boolean
  ) => {
    const newConfig = {
      ...signalConfig,
      [signalName]: { keywords, trackOther },
    };
    setSignalConfig(newConfig);

    // Save signalConfig to parent for both tabs
    // We need to save to both because signal config is shared across agents
    // Pass existing rules/signals so they're not overwritten
    onSaveLeadMonitor?.(savedLeadMonitorRules || [], savedLeadMonitorSignals || [], newConfig);
    onSaveDealGuardian?.(savedDealGuardianRuleSets || [], newConfig);
  };

  // Extract lead monitor and deal guardian data from snapshot
  const leadMonitor = initialData?.lead_monitor;
  const dealGuardians = initialData?.deal_guardians;

  // Check if any "Action Required" flags are present across either tab
  const hasActionRequired = () => {
    // 1. Check Leads tab - "Track other keywords" requires keywords when selected
    const currentLeadSignals = savedLeadMonitorSignals || leadMonitor?.signals_to_watch || [];
    const isTrackOtherKeywordsSelectedLeads = currentLeadSignals.includes('Track other keywords');
    const isTrackOtherKeywordsConfigured =
      signalConfig['Track other keywords']?.keywords.length > 0;

    const isCompetitionSelectedLeads = currentLeadSignals.includes('Evaluating Competition');
    const isCompetitionConfigured = signalConfig['Evaluating Competition']?.keywords.length > 0;

    if (isTrackOtherKeywordsSelectedLeads && !isTrackOtherKeywordsConfigured) {
      return true;
    }
    if (isCompetitionSelectedLeads && !isCompetitionConfigured) {
      return true;
    }

    // 2. Check Deals tab
    const currentDealRuleSets = savedDealGuardianRuleSets || dealGuardians || [];
    const dealActionRequired = currentDealRuleSets.some((ruleSet: any) => {
      // ruleSet can be PipelineRuleSet or snapshot format
      const signals = ruleSet.signals || ruleSet.signals_to_watch || [];
      const needsKeywordsConfig =
        signals.includes('Track other keywords') &&
        signalConfig['Track other keywords']?.keywords.length === 0;
      const needsCompetitorConfig =
        signals.includes('Evaluating Competition') &&
        signalConfig['Evaluating Competition']?.keywords.length === 0;
      return needsKeywordsConfig || needsCompetitorConfig;
    });

    return dealActionRequired;
  };

  const actionRequired = hasActionRequired();

  const handlePrimaryAction = () => {
    if (isOnboarding) {
      onConfirmComplete?.();
      onOpenChange(false);
    } else {
      // Normal save behavior (for AI Rules page)
      onOpenChange(false);
    }
  };

  const getButtonText = () => {
    if (isOnboarding) {
      return 'Save & Close';
    }
    return 'Save Changes';
  };

  // Reset tab when modal opens in onboarding mode or set to initialTab if provided
  const handleOpenChange = (newOpen: boolean) => {
    if (newOpen) {
      if (initialTab) {
        setActiveTab(initialTab);
      } else if (isOnboarding) {
        setActiveTab('leads');
      }
    }
    onOpenChange(newOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-4xl h-[85vh] flex flex-col p-0" hideClose={false}>
        {/* Header with tabs */}
        <div className="px-6 pt-6 pb-4 border-b border-border">
          <DialogHeader className="mb-4">
            <DialogTitle className="text-xl font-semibold text-foreground">Agent Rules</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Configure stage-level rules for agents
            </DialogDescription>
          </DialogHeader>

          {/* Tab Switcher - matching AI Rules page design */}
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'leads' | 'deals')}>
            <TabsList className="bg-white border border-slate-200 p-1 rounded-lg shadow-sm">
              <TabsTrigger
                value="leads"
                className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-4 py-2 text-sm font-medium transition-all"
              >
                Active Lead Monitor (Iris)
              </TabsTrigger>
              <TabsTrigger
                value="deals"
                className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-4 py-2 text-sm font-medium transition-all"
              >
                Active Deal Guardian (Atlas)
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto px-6 py-6 bg-slate-50 min-h-0">
          {activeTab === 'leads' ? (
            <NaturalLanguageRuleBuilder
              onChange={() => {}}
              initialRules={leadMonitor?.rule_set}
              initialSignals={leadMonitor?.signals_to_watch}
              savedRules={savedLeadMonitorRules}
              savedSignals={savedLeadMonitorSignals}
              onSave={(rules, signals) => {
                onSaveLeadMonitor?.(rules, signals, signalConfig);
              }}
              signalConfig={signalConfig}
              onSignalConfigChange={handleSignalConfigChange}
              leadStatusAttribute={leadStatusAttribute}
              activeLeadStatuses={activeLeadStatuses}
            />
          ) : (
            <DealNaturalLanguageRuleBuilder
              onChange={() => {}}
              initialRuleSets={dealGuardians}
              dealStageAttribute={dealStageAttribute}
              savedRuleSets={savedDealGuardianRuleSets}
              onSave={(ruleSets) => {
                onSaveDealGuardian?.(ruleSets, signalConfig);
              }}
              signalConfig={signalConfig}
              onSignalConfigChange={handleSignalConfigChange}
              activeStagesByPipeline={activeStagesByPipeline}
            />
          )}
        </div>

        {/* Fixed Footer */}
        <div className="flex-shrink-0 px-6 py-4 border-t border-border bg-white flex items-center justify-end">
          <Button
            className="disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
            onClick={handlePrimaryAction}
            disabled={actionRequired}
          >
            {getButtonText()}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
