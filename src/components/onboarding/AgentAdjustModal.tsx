import { useState, useEffect } from 'react';
import { ConfigurationModal } from '@/components/ConfigurationModal';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { AlertTriangle } from 'lucide-react';
import { AGENT_METADATA } from '@/lib/agents';
import { OnboardingRuleBuilder } from './OnboardingRuleBuilder';
import { InlinePipelineScope } from './InlinePipelineScope';
import { InlineLeadScope } from './InlineLeadScope';
import type { RuleStructure } from '@/lib/ruleGeneration';
import { DEFAULT_LEAD_RULE_STRUCTURE, DEFAULT_DEAL_RULE_STRUCTURE } from '@/lib/ruleGeneration';
// Legacy settings interfaces (kept for backward compatibility during transition)
export interface DealGuardianSettings {
  inactivityDays: number;
  stalledDays: number;
  valueThreshold: number;
  competitorMentions: boolean;
  otherKeywords: boolean;
}

export interface LeadMonitorSettings {
  inactivityDays: number;
  highPotentialInactive: boolean;
}

// Re-export RuleStructure for external use
export type { RuleStructure } from '@/lib/ruleGeneration';

interface AgentAdjustModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentType: 'deal-guardian' | 'lead-monitor';
  // Legacy settings (kept for backward compatibility)
  dealGuardianSettings?: DealGuardianSettings;
  leadMonitorSettings?: LeadMonitorSettings;
  // New: Rule structure
  ruleStructure?: RuleStructure;
  isCustomized?: boolean;
  onRuleStructureChange?: (structure: RuleStructure) => void;
  onResetToDefaults?: () => void;
  // For scope configuration
  attributes?: any[];
  pipelines?: { id: string; name: string }[];
  currentLeadScope?: any;
  currentDealScope?: any;
  // Activity types from API
  activityTypes?: Array<{ type: string; label: string; is_human: boolean }>;
  // Callbacks
  onSaveDealGuardian?: (settings: DealGuardianSettings) => void;
  onSaveLeadMonitor?: (settings: LeadMonitorSettings) => void;
  onAdvancedRules: () => void;
  onLeadScopeChange?: (scope: any) => void;
  onDealScopeChange?: (scope: any[]) => void;
  // Signal validation
  signalNeedsConfig?: boolean; // True if agent has signals requiring keyword configuration
}

export const AgentAdjustModal = ({
  open,
  onOpenChange,
  agentType,
  dealGuardianSettings,
  leadMonitorSettings,
  ruleStructure,
  isCustomized = false,
  onRuleStructureChange,
  onResetToDefaults,
  attributes = [],
  pipelines = [],
  currentLeadScope,
  currentDealScope,
  activityTypes = [],
  onSaveDealGuardian,
  onSaveLeadMonitor,
  onAdvancedRules,
  onLeadScopeChange,
  onDealScopeChange,
  signalNeedsConfig = false,
}: AgentAdjustModalProps) => {
  // Local state for Deal Guardian (legacy - kept for backward compatibility)
  const [localDealSettings, setLocalDealSettings] = useState<DealGuardianSettings>(
    dealGuardianSettings || {
      inactivityDays: 7,
      stalledDays: 21,
      valueThreshold: 0,
      competitorMentions: true,
      otherKeywords: false,
    }
  );

  // Local state for Lead Monitor (legacy - kept for backward compatibility)
  const [localLeadSettings, setLocalLeadSettings] = useState<LeadMonitorSettings>(
    leadMonitorSettings || {
      inactivityDays: 7,
      highPotentialInactive: true,
    }
  );

  // Local state for rule structure (new approach)
  const [localRuleStructure, setLocalRuleStructure] = useState<RuleStructure>(
    () =>
      ruleStructure ||
      (agentType === 'deal-guardian' ? DEFAULT_DEAL_RULE_STRUCTURE : DEFAULT_LEAD_RULE_STRUCTURE)
  );

  // Pending scope changes - initialize from current scope props
  const [pendingLeadScope, setPendingLeadScope] = useState<any>(() => {
    if (currentLeadScope) {
      return {
        active_statuses: currentLeadScope.active_statuses || [],
        date_filters: currentLeadScope.date_filters || [],
        custom_filters: currentLeadScope.custom_filters || [],
      };
    }
    return null;
  });
  const [pendingDealScope, setPendingDealScope] = useState<any[]>(() => {
    if (currentDealScope?.pipelines) {
      return currentDealScope.pipelines.map((p: any) => ({
        pipeline_id: p.pipeline_id,
        is_active: p.is_active !== false,
        active_stages: p.active_stages || [],
        date_filters: p.date_filters || [],
        custom_filters: p.custom_filters || [],
      }));
    }
    return [];
  });

  // Track previous open state to detect when modal first opens
  const [wasOpen, setWasOpen] = useState(false);

  // Sync pending state only when modal first opens (not while it's open)
  useEffect(() => {
    if (open && !wasOpen) {
      // Modal just opened - sync from current scope
      if (currentDealScope?.pipelines) {
        setPendingDealScope(
          currentDealScope.pipelines.map((p: any) => ({
            pipeline_id: p.pipeline_id,
            is_active: p.is_active !== false,
            active_stages: p.active_stages || [],
            date_filters: p.date_filters || [],
            custom_filters: p.custom_filters || [],
          }))
        );
      }
      if (currentLeadScope) {
        setPendingLeadScope({
          active_statuses: currentLeadScope.active_statuses || [],
          date_filters: currentLeadScope.date_filters || [],
          custom_filters: currentLeadScope.custom_filters || [],
        });
      }
      // Sync rule structure when modal opens
      if (ruleStructure) {
        setLocalRuleStructure(ruleStructure);
      }
    }
    setWasOpen(open);
  }, [open, currentDealScope, currentLeadScope, ruleStructure, wasOpen]);

  const handleSave = async (): Promise<boolean> => {
    // Propagate rule structure changes if using new approach
    if (onRuleStructureChange) {
      onRuleStructureChange(localRuleStructure);
    }

    if (agentType === 'deal-guardian' && onSaveDealGuardian) {
      onSaveDealGuardian(localDealSettings);
      // Always propagate scope changes (even if unchanged, to ensure sync)
      if (onDealScopeChange && pendingDealScope.length > 0) {
        onDealScopeChange(pendingDealScope);
      }
    } else if (agentType === 'lead-monitor' && onSaveLeadMonitor) {
      onSaveLeadMonitor(localLeadSettings);
      // Always propagate scope changes (even if unchanged, to ensure sync)
      if (onLeadScopeChange && pendingLeadScope) {
        onLeadScopeChange(pendingLeadScope);
      }
    }
    return true;
  };

  const agentMetadata = AGENT_METADATA[agentType];
  const agentName = agentMetadata.name;
  const title = `Adjust ${agentName}'s Instructions`;

  return (
    <>
      <ConfigurationModal
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        onSave={handleSave}
        buttonText="Save & Continue"
        saveDisabled={signalNeedsConfig}
      >
        <div className="space-y-6">
          {/* Section 1: Scope - inline display */}
          <div className="space-y-4">
            <Label className="block text-sm font-semibold text-foreground">
              What should {agentName} actively monitor?
            </Label>

            {agentType === 'deal-guardian' ? (
              <InlinePipelineScope
                pipelines={pipelines}
                pipelineScopes={pendingDealScope}
                attributes={attributes}
                onScopeChange={setPendingDealScope}
                agentName={agentName}
              />
            ) : (
              /* Lead monitor: inline scope with popover */
              <InlineLeadScope
                leadScope={pendingLeadScope || currentLeadScope}
                attributes={attributes}
                onScopeChange={setPendingLeadScope}
                agentName={agentName}
              />
            )}
          </div>

          <div className="border-t border-border" />

          {/* Section 2: When should alert you? - Using OnboardingRuleBuilder */}
          <OnboardingRuleBuilder
            structure={localRuleStructure}
            onChange={setLocalRuleStructure}
            disabled={isCustomized}
            entityType={agentType === 'deal-guardian' ? 'deal' : 'lead'}
            activityTypes={activityTypes}
          />

          <div className="border-t border-border" />

          {/* Section 3: Stage/Status-level advanced rules */}
          <div className="space-y-3">
            <Label className="block text-sm font-semibold text-foreground">
              {agentType === 'deal-guardian' ? 'Stage-Level Guardrails' : 'Status-Level Guardrails'}
            </Label>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="justify-start"
                onClick={() => {
                  // Propagate rule structure changes before switching to Advanced Rules
                  if (onRuleStructureChange) {
                    onRuleStructureChange(localRuleStructure);
                  }
                  // Propagate any pending scope changes before switching to Advanced Rules
                  if (
                    agentType === 'deal-guardian' &&
                    onDealScopeChange &&
                    pendingDealScope.length > 0
                  ) {
                    onDealScopeChange(pendingDealScope);
                  } else if (
                    agentType === 'lead-monitor' &&
                    onLeadScopeChange &&
                    pendingLeadScope
                  ) {
                    onLeadScopeChange(pendingLeadScope);
                  }
                  onOpenChange(false);
                  onAdvancedRules();
                }}
              >
                {agentType === 'deal-guardian' ? 'Configure Stage Logic' : 'Configure Status Logic'}
              </Button>
              {signalNeedsConfig && (
                <div className="flex items-center gap-1.5 px-2 py-1 bg-amber-50 border border-amber-200 rounded-md">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                  <span className="text-xs font-medium text-amber-700">Action Required</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </ConfigurationModal>
    </>
  );
};

export default AgentAdjustModal;
