import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DealNaturalLanguageRuleBuilder } from '@/components/natural-language-builder/DealNaturalLanguageRuleBuilder';
import { SignalConfig } from '@/components/natural-language-builder/EnhancedMagicMultiSelect';
import { type PipelineRuleSet } from '@/lib/ruleGeneration';
import { type FilterableAttribute } from '@/types/settings-agents';

interface AtlasRulesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isOnboarding?: boolean;
  onConfirmComplete?: () => void;
  initialRuleSets?: PipelineRuleSet[];
  dealStageAttribute?: FilterableAttribute;
  activeStagesByPipeline?: Record<string, string[]>;
  savedRuleSets?: PipelineRuleSet[];
  signalConfig: Record<string, SignalConfig>;
  onSignalConfigChange: (signalName: string, keywords: string[], trackOther: boolean) => void;
  onSave: (ruleSets: PipelineRuleSet[]) => void;
  // Additional props from AgentsSettingsPanel usage
  onRuleSetsChange?: (ruleSets: PipelineRuleSet[]) => void;
  dealStagesByPipeline?: Record<string, Array<{ id: string; label: string }>>;
  attributes?: FilterableAttribute[];
  // Dynamic pipeline list from CRM — used for dropdown options in rule builder
  availablePipelines?: Array<{ id: string; name: string }>;
}

export const AtlasRulesModal = ({
  open,
  onOpenChange,
  isOnboarding = false,
  onConfirmComplete,
  initialRuleSets,
  dealStageAttribute,
  activeStagesByPipeline,
  savedRuleSets,
  signalConfig,
  onSignalConfigChange,
  onSave,
  onRuleSetsChange,
  availablePipelines,
}: AtlasRulesModalProps) => {
  // Wrapper to propagate changes to parent
  const handleSave = (ruleSets: PipelineRuleSet[]) => {
    onRuleSetsChange?.(ruleSets);
    onSave(ruleSets);
  };

  // Validation: Check if action is required in any pipeline
  // Note: Use array length check instead of || because empty array is truthy
  const hasActionRequired = () => {
    // Priority: savedRuleSets (if user made changes) > initialRuleSets (generated from RuleStructure)
    const currentRuleSets =
      savedRuleSets && savedRuleSets.length > 0
        ? savedRuleSets
        : initialRuleSets && initialRuleSets.length > 0
          ? initialRuleSets
          : [];

    if (currentRuleSets.length === 0) return false;

    return currentRuleSets.some((ruleSet: PipelineRuleSet) => {
      const signals = ruleSet.signals || [];
      const needsKeywords =
        signals.includes('Track other keywords') &&
        (signalConfig['Track other keywords']?.keywords?.length ?? 0) === 0;
      const needsCompetitor =
        signals.includes('Evaluating Competition') &&
        (signalConfig['Evaluating Competition']?.keywords?.length ?? 0) === 0;
      return needsKeywords || needsCompetitor;
    });
  };

  const handlePrimaryAction = () => {
    if (isOnboarding) {
      onConfirmComplete?.();
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl h-[85vh] flex flex-col p-0">
        <div className="px-6 pt-5 pb-3 border-b border-border">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold">Atlas Agent Rules</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Configure stage-level rules for Active Deal Guardian
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 bg-muted min-h-0">
          <DealNaturalLanguageRuleBuilder
            onChange={() => {}}
            initialRuleSets={initialRuleSets}
            dealStageAttribute={dealStageAttribute}
            savedRuleSets={savedRuleSets}
            onSave={handleSave}
            signalConfig={signalConfig}
            onSignalConfigChange={onSignalConfigChange}
            activeStagesByPipeline={activeStagesByPipeline}
            availablePipelines={availablePipelines}
          />
        </div>

        <div className="flex-shrink-0 px-6 py-4 border-t border-border bg-white flex items-center justify-end">
          <Button onClick={handlePrimaryAction} disabled={hasActionRequired()}>
            {isOnboarding ? 'Save & Close' : 'Save Changes'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
