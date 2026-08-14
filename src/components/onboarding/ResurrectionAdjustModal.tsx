import { ConfigurationModal } from '@/components/ConfigurationModal';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Plus } from 'lucide-react';
import { AGENT_METADATA } from '@/lib/agents';
import type { ResurrectionRuleSetConfig } from './ResurrectionRuleBuilderModal';

export interface PresetRuleSet {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  rules: string[];
  config?: ResurrectionRuleSetConfig;
  isModified?: boolean;
}

export interface CustomRuleSet {
  id: string;
  name: string;
  enabled: boolean;
  rules: any[];
  config?: ResurrectionRuleSetConfig;
}

interface ResurrectionAdjustModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentType: 'deal-resurrection' | 'lead-resurrection';
  presetRuleSets: PresetRuleSet[];
  customRuleSets: CustomRuleSet[];
  onPresetToggle: (id: string, enabled: boolean) => void;
  onCustomToggle: (id: string, enabled: boolean) => void;
  onPresetClick: (ruleSet: PresetRuleSet) => void;
  onAddCustomRuleGroup: () => void;
  onEditCustomRuleGroup: (ruleSet: CustomRuleSet) => void;
  onSave: () => Promise<boolean>;
}

export const ResurrectionAdjustModal = ({
  open,
  onOpenChange,
  agentType,
  presetRuleSets,
  customRuleSets,
  onPresetToggle,
  onCustomToggle,
  onPresetClick,
  onAddCustomRuleGroup,
  onEditCustomRuleGroup,
  onSave,
}: ResurrectionAdjustModalProps) => {
  const agentName = AGENT_METADATA[agentType].name;

  return (
    <ConfigurationModal
      open={open}
      onOpenChange={onOpenChange}
      title={`Adjust ${agentName}'s Instructions`}
      onSave={onSave}
      buttonText="Save & Continue"
    >
      <div className="space-y-6">
        {/* Intro Section */}
        <div className="space-y-2">
          <Label className="block text-sm font-semibold text-foreground">
            {agentType === 'deal-resurrection' ? 'How does Phoenix work?' : 'How does Ember work?'}
          </Label>
          <p className="text-sm text-muted-foreground">
            {agentType === 'deal-resurrection' ? (
              <>
                Phoenix can run through your old deals and mine potential opportunities. We have set
                up a few default rules: you can change them or define a new Custom rule set for
                Phoenix.
                <br />
                <br />
                You can do this later in Settings as well.
              </>
            ) : (
              <>
                Ember can scan through your dormant leads and identify re-engagement opportunities.
                We have set up a few default rules: you can change them or define a new Custom rule
                set for Ember.
                <br />
                <br />
                You can do this later in Settings as well.
              </>
            )}
          </p>
        </div>

        <div className="border-t border-border" />

        {/* Section 1: Pre-set Rules */}
        <div className="space-y-4">
          <Label className="block text-sm font-semibold text-foreground">Pre-set Rules</Label>
          <div className="space-y-3">
            {presetRuleSets.map((ruleSet) => (
              <div key={ruleSet.id} className="flex items-center gap-3">
                <Checkbox
                  checked={ruleSet.enabled}
                  onCheckedChange={(checked) => onPresetToggle(ruleSet.id, !!checked)}
                />
                <button
                  onClick={() => onPresetClick(ruleSet)}
                  className="text-sm text-blue-600 font-semibold border-b border-dotted border-blue-200 hover:bg-blue-50 transition-colors"
                >
                  {ruleSet.name}
                  {ruleSet.isModified && (
                    <span className="ml-2 text-xs text-amber-600 font-normal">(Modified)</span>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-border" />

        {/* Section 2: Custom Rule Sets */}
        <div className="space-y-4">
          <Label className="block text-sm font-semibold text-foreground">Custom Rule Sets</Label>
          <div className="space-y-3">
            {customRuleSets.map((ruleSet) => (
              <div key={ruleSet.id} className="flex items-center gap-3">
                <Checkbox
                  checked={ruleSet.enabled}
                  onCheckedChange={(checked) => onCustomToggle(ruleSet.id, !!checked)}
                />
                <button
                  onClick={() => onEditCustomRuleGroup(ruleSet)}
                  className="text-sm text-blue-600 font-semibold border-b border-dotted border-blue-200 hover:bg-blue-50 transition-colors"
                >
                  {ruleSet.name}
                </button>
              </div>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="justify-start text-blue-600 hover:bg-blue-50 px-2"
              onClick={onAddCustomRuleGroup}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Add a new rule set
            </Button>
          </div>
        </div>
      </div>
    </ConfigurationModal>
  );
};
