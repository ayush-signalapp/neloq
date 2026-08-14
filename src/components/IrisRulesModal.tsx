import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { NaturalLanguageRuleBuilder } from '@/components/natural-language-builder/NaturalLanguageRuleBuilder';
import { SignalConfig } from '@/components/natural-language-builder/EnhancedMagicMultiSelect';

interface IrisRulesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isOnboarding?: boolean;
  onConfirmComplete?: () => void;
  initialData?: {
    rule_set: any[];
    signals_to_watch: string[];
  };
  leadStatusAttribute?: any;
  activeLeadStatuses?: string[];
  savedRules?: any[];
  savedSignals?: string[];
  signalConfig: Record<string, SignalConfig>;
  onSignalConfigChange: (signalName: string, keywords: string[], trackOther: boolean) => void;
  onSave: (rules: any[], signals: string[]) => void;
  // Additional props from AgentsSettingsPanel usage
  initialRules?: any[];
  initialSignals?: string[];
  onRulesChange?: (rules: any[]) => void;
  onSignalsChange?: (signals: string[]) => void;
  leadStatuses?: Array<{ id: string; label: string }>;
}

export const IrisRulesModal = ({
  open,
  onOpenChange,
  isOnboarding = false,
  onConfirmComplete,
  initialData,
  leadStatusAttribute,
  activeLeadStatuses,
  savedRules,
  savedSignals,
  signalConfig,
  onSignalConfigChange,
  onSave,
  initialRules,
  initialSignals,
  onRulesChange,
  onSignalsChange,
  leadStatuses,
}: IrisRulesModalProps) => {
  // Wrapper to propagate changes to parent
  const handleSave = (rules: any[], signals: string[]) => {
    onRulesChange?.(rules);
    onSignalsChange?.(signals);
    onSave(rules, signals);
  };

  // Validation: Check if action is required
  // Note: Use array length check instead of || because empty array is truthy
  const hasActionRequired = () => {
    const currentSignals =
      savedSignals && savedSignals.length > 0
        ? savedSignals
        : initialSignals && initialSignals.length > 0
          ? initialSignals
          : initialData?.signals_to_watch || [];
    const needsKeywords =
      currentSignals.includes('Track other keywords') &&
      (signalConfig['Track other keywords']?.keywords?.length ?? 0) === 0;
    const needsCompetitor =
      currentSignals.includes('Evaluating Competition') &&
      (signalConfig['Evaluating Competition']?.keywords?.length ?? 0) === 0;
    return needsKeywords || needsCompetitor;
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
            <DialogTitle className="text-lg font-semibold">Iris Agent Rules</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Configure stage-level rules for Active Lead Monitor
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 bg-muted min-h-0">
          <NaturalLanguageRuleBuilder
            onChange={() => {}}
            initialRules={initialRules || initialData?.rule_set}
            initialSignals={initialSignals || initialData?.signals_to_watch}
            savedRules={savedRules}
            savedSignals={savedSignals}
            onSave={handleSave}
            signalConfig={signalConfig}
            onSignalConfigChange={onSignalConfigChange}
            leadStatusAttribute={leadStatusAttribute}
            activeLeadStatuses={activeLeadStatuses}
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
