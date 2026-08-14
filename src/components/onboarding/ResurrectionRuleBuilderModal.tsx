import { useState, useRef, useEffect, useMemo } from 'react';
import { Sparkles, Plus, X, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { LogicFilterBuilder, FilterRule } from '@/components/LogicFilterBuilder';
import { toCanonicalCrmOptions } from '@/lib/crm-options';
import {
  getOperatorLabel,
  getOperatorsForDataType,
  normalizeOperator,
  operatorRequiresValue,
  parseCommaSeparatedValues,
} from '@/lib/operators';

// Types
interface AttributeFilterRule {
  id: string;
  field: string;
  operator: string;
  value: string;
  fieldLabel?: string;
  fieldSchemaKey?: string;
  dataType?: string;
}

interface ActivityFilterRule {
  id: string;
  activityField: string;
  operator: string;
  count: number;
  timeframe: string;
  timeframeDays?: number; // For custom "last_n_days" timeframe
}

export interface ResurrectionRuleSetConfig {
  name: string;
  sectionLogic: 'AND' | 'OR';
  semanticFilters: {
    lossReasons: string[];
    lossReasonKeywords: Record<string, string[]>;
    customLossReasons: { name: string; keywords: string[] }[];
    relationshipQuality: string[];
    relationshipQualityKeywords: Record<string, string[]>;
    dealQuality: string[];
    dealQualityKeywords: Record<string, string[]>;
    // Ember (Lead) specific
    leadQuality: string[];
    leadQualityKeywords: Record<string, string[]>;
  };
  attributeFilters: {
    rules: AttributeFilterRule[];
    activityRules: ActivityFilterRule[];
  };
  exclusions: {
    lossReasons: string[];
    personas: string[];
    attributeRules: AttributeFilterRule[];
  };
}

// Filterable attribute type (from API)
interface FilterableAttribute {
  attribute_schema_key: string;
  attribute_label: string;
  resource_type: 'contact' | 'deal' | string;
  is_filterable?: boolean;
  data_type?: 'string' | 'number' | 'datetime' | 'enumeration' | 'nested';
  supported_operators?: string[];
  options?: Array<{ value: string; label: string; pipeline_label?: string; pipeline_id?: string }>;
  // For nested attributes (e.g., associated_contacts)
  nested_attributes?: Array<{
    attribute_schema_key: string;
    attribute_label: string;
    resource_type: string;
    is_filterable?: boolean;
    data_type?: string;
    options?: Array<{ value: string; label: string }>;
  }>;
}

// Activity type (from API)
interface ActivityType {
  type: string;
  label: string;
  is_human: boolean;
}

interface ResurrectionRuleBuilderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentType: 'phoenix' | 'ember';
  mode?: 'create' | 'edit-preset' | 'edit-custom';
  presetId?: string;
  onSave: (config: ResurrectionRuleSetConfig) => void;
  onSavePreset?: (presetId: string, config: ResurrectionRuleSetConfig) => void;
  onResetToDefaults?: (presetId: string) => ResurrectionRuleSetConfig | undefined;
  initialConfig?: ResurrectionRuleSetConfig;
  // NEW: Dynamic attributes and activity types
  attributes?: FilterableAttribute[];
  activityTypes?: ActivityType[];
}

// Constants - Phoenix (Deal) Loss Reasons
const LOSS_REASON_OPTIONS = [
  'Budget Constraints',
  'Timing Issue',
  'Competitor Win',
  'Feature Gap',
  'Internal Priorities',
  'Went Dark',
  'Decision Maker Left',
  'Pricing Concerns',
];

// Constants - Ember (Lead) Loss Reasons
const EMBER_LOSS_REASON_OPTIONS = [
  'Budget Constraints',
  'Timing Issue',
  'Competitor Evaluating',
  'Feature Gap',
  'Internal Priorities',
  'No Response',
  'Wrong Persona',
  'Pricing Concerns',
];

const RELATIONSHIP_QUALITY_OPTIONS = [
  'Decision Maker Engaged',
  'Multi-Threaded',
  'Executive Sponsor',
  'Technical Champion',
  'Strong Rapport',
];

// Deal Quality (Phoenix only)
const DEAL_QUALITY_OPTIONS = [
  'High Intent Shown',
  'Almost Closed',
  'Clear Use Case',
  'Budget Approved',
  'Timeline Defined',
];

// Lead Quality (Ember only)
const LEAD_QUALITY_OPTIONS = [
  'High Engagement',
  'Decision Maker',
  'Clear Use Case',
  'Budget Indicated',
  'Active Evaluation',
];

const EXCLUSION_LOSS_REASONS = [
  'Product Mismatch',
  'Acquired',
  'Out of Business',
  'Churned Customer',
  'Do Not Contact',
];
const EXCLUSION_PERSONAS = [
  'Student/Researcher',
  'Competitor',
  'Job Seeker',
  'Personal Use',
  'Consultant',
];

// Fallback attribute options (used when no dynamic attributes provided)
const FALLBACK_ATTRIBUTE_OPTIONS = [
  { value: 'employee_count', label: 'Employee Count', dataType: 'number' as const },
  { value: 'deal_value', label: 'Deal Value', dataType: 'number' as const },
  { value: 'company_revenue', label: 'Company Revenue', dataType: 'number' as const },
  { value: 'industry', label: 'Industry', dataType: 'string' as const },
  { value: 'region', label: 'Region', dataType: 'string' as const },
];

// Fallback activity options (used when no dynamic activity types provided)
const FALLBACK_ACTIVITY_OPTIONS = [
  { value: 'All human touchpoints', label: 'All human touchpoints' },
  { value: 'Email', label: 'Email' },
  { value: 'Call', label: 'Call' },
  { value: 'Meeting', label: 'Meeting' },
];

const TIMEFRAME_OPTIONS = [
  { value: 'since_creation', label: 'since lead creation' },
  { value: 'last_30_days', label: 'in the last 30 days' },
  { value: 'last_90_days', label: 'in the last 90 days' },
  { value: 'last_n_days', label: 'in the last N days' }, // Custom timeframe with user-specified days
];

// Activity rule operators
const ACTIVITY_OPERATOR_OPTIONS = [
  { value: 'is', label: 'is' },
  { value: 'gt', label: 'is >' },
  { value: 'lt', label: 'is <' },
];

// Default keywords for auto-population - Phoenix (Deal) Loss Reasons
const DEFAULT_LOSS_REASON_KEYWORDS: Record<string, string[]> = {
  'Budget Constraints': ['too expensive', 'over budget', "can't afford", 'pricing issue'],
  'Timing Issue': ['revisit later', 'next quarter', 'not ready', 'bad timing'],
  'Competitor Win': ['went with competitor', 'chose alternative', 'competitor selected'],
  'Feature Gap': ["doesn't have X", 'need Y feature', 'missing capability'],
  'Internal Priorities': ['reorg', 'leadership change', 'different priorities'],
  'Went Dark': ['no response', 'stopped replying', 'unresponsive'],
  'Decision Maker Left': ['contact left', 'champion moved', 'key person gone'],
  'Pricing Concerns': ['too expensive', 'budget issue', 'cost prohibitive'],
};

// Ember (Lead) Loss Reason Keywords
const EMBER_DEFAULT_LOSS_REASON_KEYWORDS: Record<string, string[]> = {
  'Budget Constraints': [
    'too expensive',
    'over budget',
    "can't afford",
    'no budget',
    'cost prohibitive',
  ],
  'Timing Issue': ['revisit later', 'next quarter', 'not ready', 'bad timing', 'maybe next year'],
  'Competitor Evaluating': [
    'looking at alternatives',
    'evaluating competitor',
    'comparing options',
    'went with another vendor',
  ],
  'Feature Gap': [
    "doesn't have X",
    'need Y feature',
    'missing capability',
    'lacking functionality',
  ],
  'Internal Priorities': [
    'reorg',
    'leadership change',
    'different priorities',
    'other projects',
    'bandwidth issue',
  ],
  'No Response': ['no response', 'stopped replying', 'ghosted', 'unresponsive', 'went silent'],
  'Wrong Persona': [
    'not the right person',
    'need to involve my manager',
    'no authority',
    'just researching',
    'not my decision',
  ],
  'Pricing Concerns': [
    'too expensive',
    'outside our range',
    'pricing issue',
    'need discount',
    'not in budget',
  ],
};

const DEFAULT_RELATIONSHIP_QUALITY_KEYWORDS: Record<string, string[]> = {
  'Decision Maker Engaged': ['had contact with decision maker', 'executive meeting held'],
  'Multi-Threaded': ['multiple stakeholders involved', 'cross-team engagement'],
  'Executive Sponsor': ['C-level engagement', 'VP sponsor identified'],
  'Technical Champion': ['technical advocate', 'internal champion'],
  'Strong Rapport': ['good relationship', 'trusted advisor status'],
};

const DEFAULT_DEAL_QUALITY_KEYWORDS: Record<string, string[]> = {
  'High Intent Shown': ['strong buying signals observed', 'expressed urgency'],
  'Almost Closed': ['reached late stages before loss', 'contract negotiation phase'],
  'Clear Use Case': ['defined use case', 'specific requirements documented'],
  'Budget Approved': ['budget confirmed', 'funding secured'],
  'Timeline Defined': ['timeline established', 'deadline communicated'],
};

// Lead Quality Keywords (Ember only)
const DEFAULT_LEAD_QUALITY_KEYWORDS: Record<string, string[]> = {
  'High Engagement': [
    'multiple visits',
    'downloaded content',
    'attended webinar',
    'requested demo',
    'active on site',
  ],
  'Decision Maker': [
    'I make the decision',
    'budget owner',
    'final say',
    'authorized to purchase',
    'signing authority',
  ],
  'Clear Use Case': [
    'specific need',
    'solving for X',
    'use case identified',
    'clear requirements',
    'defined problem',
  ],
  'Budget Indicated': [
    'have budget',
    'allocated funds',
    'approved spend',
    'money set aside',
    'funded project',
  ],
  'Active Evaluation': [
    'evaluating vendors',
    'in buying cycle',
    'shortlist',
    'RFP process',
    'comparing solutions',
  ],
};

export const getDefaultConfig = (): ResurrectionRuleSetConfig => ({
  name: 'Rule Set 1',
  sectionLogic: 'AND',
  semanticFilters: {
    lossReasons: [],
    lossReasonKeywords: {},
    customLossReasons: [],
    relationshipQuality: [],
    relationshipQualityKeywords: {},
    dealQuality: [],
    dealQualityKeywords: {},
    leadQuality: [],
    leadQualityKeywords: {},
  },
  attributeFilters: { rules: [], activityRules: [] },
  exclusions: { lossReasons: [], personas: [], attributeRules: [] },
});

// Risk Token Component
const SemanticRiskToken = ({
  label,
  selected,
  onToggle,
  keywords,
  onKeywordsChange,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
  keywords: string[];
  onKeywordsChange: (k: string[]) => void;
}) => {
  const [showExt, setShowExt] = useState(false);
  const [newKw, setNewKw] = useState('');
  return (
    <div className="inline-flex items-center">
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm transition-all',
          selected
            ? 'bg-primary/10 text-primary border border-primary/30'
            : 'bg-muted text-muted-foreground border border-border hover:bg-muted'
        )}
      >
        <Sparkles className="w-3.5 h-3.5" />
        {label}
      </button>
      {selected && (
        <Popover open={showExt} onOpenChange={setShowExt}>
          <PopoverTrigger asChild>
            <button type="button" className="ml-1 p-1 rounded-full hover:bg-primary/10">
              <Plus className="w-3.5 h-3.5 text-primary" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-3" align="start">
            <p className="text-xs font-medium text-foreground mb-2">Add keyword variations</p>
            <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 bg-white border border-border rounded-md">
              {keywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/10 text-primary text-xs rounded-full"
                >
                  {kw}
                  <button onClick={() => onKeywordsChange(keywords.filter((k) => k !== kw))}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={newKw}
                onChange={(e) => setNewKw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newKw.trim()) {
                    onKeywordsChange([...keywords, newKw.trim()]);
                    setNewKw('');
                    e.preventDefault();
                  }
                }}
                placeholder="Type + Enter..."
                className="flex-1 min-w-[60px] text-xs bg-transparent outline-none"
              />
            </div>
            <p className="text-xs text-muted-foreground italic mt-1">
              AI will expand to similar phrases
            </p>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
};

// Custom Semantic Token (Violet color)
const CustomSemanticToken = ({
  label,
  keywords,
  onKeywordsChange,
  onDelete,
  onNameChange,
}: {
  label: string;
  keywords: string[];
  onKeywordsChange: (k: string[]) => void;
  onDelete: () => void;
  onNameChange: (name: string) => void;
}) => {
  const [showExt, setShowExt] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [newKw, setNewKw] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditingName && nameRef.current) {
      nameRef.current.focus();
      nameRef.current.select();
    }
  }, [isEditingName]);

  return (
    <div className="inline-flex items-center">
      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm bg-primary/15 text-primary border border-primary/30">
        <Sparkles className="w-3.5 h-3.5" />
        {isEditingName ? (
          <input
            ref={nameRef}
            value={label}
            onChange={(e) => onNameChange(e.target.value)}
            onBlur={() => setIsEditingName(false)}
            onKeyDown={(e) => e.key === 'Enter' && setIsEditingName(false)}
            className="bg-transparent outline-none text-sm w-20 text-primary"
          />
        ) : (
          <button onClick={() => setIsEditingName(true)} className="hover:underline">
            {label}
          </button>
        )}
        <button onClick={onDelete} className="hover:bg-primary/20 rounded-full p-0.5">
          <X className="w-3 h-3 text-primary/70" />
        </button>
      </div>
      <Popover open={showExt} onOpenChange={setShowExt}>
        <PopoverTrigger asChild>
          <button type="button" className="ml-1 p-1 rounded-full hover:bg-primary/15">
            <Plus className="w-3.5 h-3.5 text-primary" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-3" align="start">
          <p className="text-xs font-medium text-foreground mb-2">Add keyword variations</p>
          <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 bg-white border border-border rounded-md">
            {keywords.map((kw) => (
              <span
                key={kw}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/15 text-primary text-xs rounded-full"
              >
                {kw}
                <button onClick={() => onKeywordsChange(keywords.filter((k) => k !== kw))}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <input
              type="text"
              value={newKw}
              onChange={(e) => setNewKw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newKw.trim()) {
                  onKeywordsChange([...keywords, newKw.trim()]);
                  setNewKw('');
                  e.preventDefault();
                }
              }}
              placeholder="Type + Enter..."
              className="flex-1 min-w-[60px] text-xs bg-transparent outline-none"
            />
          </div>
          <p className="text-xs text-muted-foreground italic mt-1">
            AI will expand to similar phrases
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
};

// Exclusion Tag Component (Monospace)
const ExclusionTag = ({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
}) => (
  <button
    type="button"
    onClick={onToggle}
    className={cn(
      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono transition-colors',
      selected
        ? 'bg-red-50 text-red-700 border border-red-200'
        : 'bg-muted text-muted-foreground border border-border hover:bg-muted'
    )}
  >
    {selected && <X className="w-3 h-3" />}
    {label}
  </button>
);

// Natural Language Filter Row - handles different input types based on data type
const NaturalLanguageFilterRow = ({
  rule,
  onUpdate,
  onDelete,
  prefix = 'Include if',
  attributeOptions,
  nestedAttributeGroups,
  getOperators,
}: {
  rule: AttributeFilterRule;
  onUpdate: (r: AttributeFilterRule) => void;
  onDelete: () => void;
  prefix?: string;
  attributeOptions: Array<{
    value: string;
    label: string;
    dataType?: string;
    options?: Array<{
      value: string;
      label: string;
      pipeline_label?: string;
      pipeline_id?: string;
    }>;
    isNested?: boolean;
    parentKey?: string;
  }>;
  nestedAttributeGroups?: Array<{
    key: string;
    label: string;
    attributes: Array<{
      value: string;
      label: string;
      dataType?: string;
      options?: Array<{ value: string; label: string }>;
    }>;
  }>;
  getOperators: (fieldKey: string) => Array<{ value: string; label: string }>;
}) => {
  const [fO, setFO] = useState(false);
  const [oO, setOO] = useState(false);
  const [vO, setVO] = useState(false);
  const [vE, setVE] = useState(false);
  const [hoveredNestedGroup, setHoveredNestedGroup] = useState<string | null>(null);
  const vRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (vE && vRef.current) {
      vRef.current.focus();
      vRef.current.select();
    }
  }, [vE]);

  // Find current attribute - check both regular and nested
  const currentAttr = useMemo(() => {
    // First check regular attributes
    const regular = attributeOptions.find((a) => a.value === rule.field);
    if (regular) return regular;

    // Check nested attributes
    if (nestedAttributeGroups) {
      for (const group of nestedAttributeGroups) {
        const nested = group.attributes.find((a) => `${group.key}.${a.value}` === rule.field);
        if (nested) {
          return {
            ...nested,
            value: `${group.key}.${nested.value}`,
            label: `${group.label} → ${nested.label}`,
            isNested: true,
            parentKey: group.key,
          };
        }
      }
    }
    return null;
  }, [attributeOptions, nestedAttributeGroups, rule.field]);

  const fL = currentAttr?.label || rule.field;
  const operatorOptions = getOperators(rule.field);
  const normalizedOperator = normalizeOperator(rule.operator);
  const oL =
    operatorOptions.find((o) => o.value === normalizedOperator)?.label ||
    operatorOptions.find((o) => o.value === rule.operator)?.label ||
    getOperatorLabel(rule.operator);

  // Check if field has options (enumeration type)
  const hasOptions = currentAttr?.options && currentAttr.options.length > 0;
  const isEnumeration = currentAttr?.dataType === 'enumeration' || hasOptions;

  // Get display value for enumeration types
  const getValueDisplay = () => {
    if (!rule.value) return '...';
    if (isEnumeration && hasOptions && currentAttr?.options) {
      const selectedValues = parseCommaSeparatedValues(rule.value);
      if (selectedValues.length === 0) return '...';
      // Check if this is dealstage (has pipeline_label on options)
      const hasPipelineLabels = currentAttr.options.some((o) => (o as any).pipeline_label);
      const labels = selectedValues.map((v) => {
        const opt = currentAttr.options?.find((o) => o.value === v);
        const baseLabel = opt?.label || v;
        // For deal stages, include pipeline label when showing 1-2 items
        return hasPipelineLabels && (opt as any)?.pipeline_label
          ? `${baseLabel} (${(opt as any).pipeline_label})`
          : baseLabel;
      });
      return labels.length > 2 ? `${labels.length} selected` : labels.join(', ');
    }
    return rule.value;
  };

  // Render value input based on data type
  const renderValueInput = () => {
    // Operators that don't need a value - don't render anything
    if (!operatorRequiresValue(rule.operator)) {
      return null;
    }

    // Enumeration type with options - multi-select dropdown
    if (isEnumeration && hasOptions && currentAttr?.options) {
      const selectedValues = parseCommaSeparatedValues(rule.value);
      // Check if this is dealstage (has pipeline_label on options)
      const hasPipelineLabels = currentAttr.options.some((o) => (o as any).pipeline_label);
      return (
        <Popover open={vO} onOpenChange={setVO}>
          <PopoverTrigger asChild>
            <button className="font-semibold text-blue-600 border-b border-dotted border-blue-200 px-1 hover:bg-blue-50 rounded transition-colors max-w-[200px] truncate">
              {getValueDisplay()}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-1" align="start">
            <div className="max-h-60 overflow-y-auto">
              {currentAttr.options.map((opt) => {
                const optValue = opt.value;
                const baseLabel = opt.label || opt.value;
                // For deal stages, append pipeline label to distinguish stages across pipelines
                const optLabel =
                  hasPipelineLabels && (opt as any).pipeline_label
                    ? `${baseLabel} (${(opt as any).pipeline_label})`
                    : baseLabel;
                const isSelected = selectedValues.includes(optValue);
                return (
                  <label
                    key={optValue}
                    className="flex items-center gap-2 px-2 py-1.5 hover:bg-muted rounded cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => {
                        const newValues = isSelected
                          ? selectedValues.filter((v) => v !== optValue)
                          : [...selectedValues, optValue];
                        onUpdate({ ...rule, value: newValues.join(', ') });
                      }}
                      className="rounded border-border text-primary focus:ring-primary"
                    />
                    <span className="text-sm text-foreground font-normal">{optLabel}</span>
                  </label>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      );
    }

    // Default: text/number input
    if (vE) {
      return (
        <input
          ref={vRef}
          type={currentAttr?.dataType === 'number' ? 'number' : 'text'}
          value={rule.value}
          onChange={(e) => onUpdate({ ...rule, value: e.target.value })}
          onBlur={() => setVE(false)}
          onKeyDown={(e) => e.key === 'Enter' && setVE(false)}
          className="font-semibold text-blue-600 border-b border-dotted border-blue-200 bg-transparent outline-none px-1 w-20"
        />
      );
    }
    return (
      <button
        onClick={() => setVE(true)}
        className="font-semibold text-blue-600 border-b border-dotted border-blue-200 px-1 hover:bg-blue-50 rounded transition-colors"
      >
        {rule.value || '...'}
      </button>
    );
  };

  return (
    <div className="flex items-center gap-1 text-sm text-foreground py-1.5 group flex-wrap">
      <span>{prefix}</span>
      <Popover
        open={fO}
        onOpenChange={(open) => {
          setFO(open);
          if (!open) setHoveredNestedGroup(null);
        }}
      >
        <PopoverTrigger asChild>
          <button className="font-semibold text-blue-600 border-b border-dotted border-blue-200 px-1 hover:bg-blue-50 rounded transition-colors">
            {fL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="p-0" align="start" sideOffset={4}>
          <div className="flex">
            {/* Main attribute list */}
            <div className="w-56 border-r border-border">
              <div className="max-h-72 overflow-y-auto p-1">
                {attributeOptions
                  .filter((a) => !a.isNested && a.dataType !== 'group')
                  .map((a) => (
                    <button
                      key={a.value}
                      onClick={() => {
                        const newOperators = getOperators(a.value);
                        const defaultOp = newOperators[0]?.value || 'eq';
                        onUpdate({ ...rule, field: a.value, operator: defaultOp, value: '' });
                        setFO(false);
                      }}
                      className="w-full text-left px-3 py-2 text-sm font-normal text-foreground hover:bg-muted rounded"
                    >
                      {a.label}
                    </button>
                  ))}
                {/* Nested attribute groups with hover to expand */}
                {nestedAttributeGroups &&
                  nestedAttributeGroups.map((group) => (
                    <div
                      key={group.key}
                      className="relative"
                      onMouseEnter={() => setHoveredNestedGroup(group.key)}
                      onMouseLeave={() => setHoveredNestedGroup(null)}
                    >
                      <button
                        className={cn(
                          'w-full text-left px-3 py-2 text-sm font-normal text-foreground hover:bg-muted rounded flex items-center justify-between',
                          hoveredNestedGroup === group.key && 'bg-muted'
                        )}
                      >
                        <span>{group.label}</span>
                        <svg
                          className="w-4 h-4 text-muted-foreground"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M9 5l7 7-7 7"
                          />
                        </svg>
                      </button>
                    </div>
                  ))}
              </div>
            </div>
            {/* Side panel for nested attributes */}
            {hoveredNestedGroup && nestedAttributeGroups && (
              <div
                className="w-56 bg-white"
                onMouseEnter={() => setHoveredNestedGroup(hoveredNestedGroup)}
                onMouseLeave={() => setHoveredNestedGroup(null)}
              >
                <div className="max-h-72 overflow-y-auto p-1">
                  {nestedAttributeGroups
                    .find((g) => g.key === hoveredNestedGroup)
                    ?.attributes.map((nested) => (
                      <button
                        key={nested.value}
                        onClick={() => {
                          const fieldKey = `${hoveredNestedGroup}.${nested.value}`;
                          const newOperators = getOperators(fieldKey);
                          const defaultOp = newOperators[0]?.value || 'eq';
                          onUpdate({ ...rule, field: fieldKey, operator: defaultOp, value: '' });
                          setFO(false);
                          setHoveredNestedGroup(null);
                        }}
                        className="w-full text-left px-3 py-2 text-sm font-normal text-foreground hover:bg-muted rounded"
                      >
                        {nested.label}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <span>is</span>
      <Popover open={oO} onOpenChange={setOO}>
        <PopoverTrigger asChild>
          <button className="font-semibold text-blue-600 border-b border-dotted border-blue-200 px-1 hover:bg-blue-50 rounded transition-colors">
            {oL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-52 p-1" align="start">
          {operatorOptions.map((o) => (
            <button
              key={o.value}
              onClick={() => {
                onUpdate({ ...rule, operator: o.value });
                setOO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-muted rounded"
            >
              {o.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {renderValueInput()}
      <button
        onClick={onDelete}
        className="ml-2 p-1 rounded hover:bg-muted opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <X className="w-3.5 h-3.5 text-muted-foreground" />
      </button>
    </div>
  );
};

// Activity Filter Row - now accepts dynamic activity options with multi-select
const ActivityFilterRow = ({
  rule,
  onUpdate,
  onDelete,
  activityOptions,
}: {
  rule: ActivityFilterRule;
  onUpdate: (r: ActivityFilterRule) => void;
  onDelete: () => void;
  activityOptions: Array<{ value: string; label: string }>;
}) => {
  const [fO, setFO] = useState(false);
  const [oO, setOO] = useState(false);
  const [tO, setTO] = useState(false);
  const [cE, setCE] = useState(false);
  const cRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (cE && cRef.current) {
      cRef.current.focus();
      cRef.current.select();
    }
  }, [cE]);

  // Support multi-select - activityField can be comma-separated
  const selectedValues = rule.activityField
    ? typeof rule.activityField === 'string'
      ? parseCommaSeparatedValues(rule.activityField)
      : [rule.activityField]
    : [];

  // Get display label for activity field
  const getActivityDisplayLabel = () => {
    if (selectedValues.length === 0) return 'Select activities';
    if (selectedValues.length === 1) {
      return activityOptions.find((a) => a.value === selectedValues[0])?.label || selectedValues[0];
    }
    return `${selectedValues.length} selected`;
  };

  const oL =
    ACTIVITY_OPERATOR_OPTIONS.find((o) => o.value === rule.operator)?.label || rule.operator;
  // For last_n_days, show the actual number of days if available
  const tL =
    rule.timeframe === 'last_n_days' && rule.timeframeDays
      ? `in the last ${rule.timeframeDays} days`
      : TIMEFRAME_OPTIONS.find((t) => t.value === rule.timeframe)?.label || rule.timeframe;

  // State for editing custom days
  const [daysEditing, setDaysEditing] = useState(false);
  const daysRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (daysEditing && daysRef.current) daysRef.current.focus();
  }, [daysEditing]);

  return (
    <span className="text-sm text-muted-foreground inline-flex flex-wrap items-center gap-1 py-1.5 group">
      <span>Include if total count of</span>{' '}
      <Popover open={fO} onOpenChange={setFO}>
        <PopoverTrigger asChild>
          <button className="inline-flex items-center gap-0.5 font-semibold text-blue-600 border-b border-dotted border-blue-200 hover:bg-blue-50 px-1 rounded transition-colors">
            {getActivityDisplayLabel()}
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-2 max-h-60 overflow-y-auto" align="start">
          {activityOptions.map((opt) => {
            const isSelected = selectedValues.includes(opt.value);
            return (
              <label
                key={opt.value}
                className="flex items-center gap-2 px-2 py-1.5 hover:bg-muted rounded cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => {
                    let newValues: string[];
                    if (isSelected) {
                      // Deselecting - just remove the value
                      newValues = selectedValues.filter((v) => v !== opt.value);
                    } else {
                      // Selecting - handle mutual exclusivity with "All human touchpoints"
                      if (opt.value === 'All human touchpoints') {
                        // Selecting "All human touchpoints" deselects all specific types
                        newValues = [opt.value];
                      } else if (selectedValues.includes('All human touchpoints')) {
                        // Selecting a specific type deselects "All human touchpoints"
                        newValues = [opt.value];
                      } else {
                        newValues = [...selectedValues, opt.value];
                      }
                    }
                    onUpdate({ ...rule, activityField: newValues.join(', ') });
                  }}
                  className="rounded border-border text-primary focus:ring-primary"
                />
                <span className="text-sm text-foreground">{opt.label}</span>
              </label>
            );
          })}
        </PopoverContent>
      </Popover>{' '}
      <Popover open={oO} onOpenChange={setOO}>
        <PopoverTrigger asChild>
          <button className="inline-flex items-center gap-0.5 font-semibold text-blue-600 border-b border-dotted border-blue-200 hover:bg-blue-50 px-1 rounded transition-colors">
            {oL}
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-32 p-1" align="start">
          {ACTIVITY_OPERATOR_OPTIONS.map((o) => (
            <button
              key={o.value}
              onClick={() => {
                onUpdate({ ...rule, operator: o.value });
                setOO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-muted rounded"
            >
              {o.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>{' '}
      {cE ? (
        <input
          ref={cRef}
          type="number"
          value={rule.count}
          onChange={(e) => onUpdate({ ...rule, count: parseInt(e.target.value) || 0 })}
          onBlur={() => setCE(false)}
          onKeyDown={(e) => e.key === 'Enter' && setCE(false)}
          className="font-semibold text-blue-600 border-b border-dotted border-blue-200 bg-transparent outline-none px-1 w-12 text-center"
        />
      ) : (
        <button
          onClick={() => setCE(true)}
          className="font-semibold text-blue-600 border-b border-dotted border-blue-200 hover:bg-blue-50 px-1 rounded transition-colors"
        >
          {rule.count}
        </button>
      )}{' '}
      <Popover open={tO} onOpenChange={setTO}>
        <PopoverTrigger asChild>
          <button className="inline-flex items-center gap-0.5 font-semibold text-blue-600 border-b border-dotted border-blue-200 hover:bg-blue-50 px-1 rounded transition-colors">
            {tL}
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-1" align="start">
          {TIMEFRAME_OPTIONS.map((t) => (
            <button
              key={t.value}
              onClick={() => {
                if (t.value === 'last_n_days') {
                  // Set default to 30 days and keep popover open for user to edit
                  onUpdate({
                    ...rule,
                    timeframe: t.value,
                    timeframeDays: rule.timeframeDays || 30,
                  });
                } else {
                  onUpdate({ ...rule, timeframe: t.value, timeframeDays: undefined });
                  setTO(false);
                }
              }}
              className={cn(
                'w-full text-left px-3 py-1.5 text-sm hover:bg-muted rounded',
                rule.timeframe === t.value && 'bg-muted font-medium'
              )}
            >
              {t.label}
            </button>
          ))}
          {/* Show days input when last_n_days is selected */}
          {rule.timeframe === 'last_n_days' && (
            <div className="flex items-center gap-2 px-3 py-2 border-t mt-1">
              <span className="text-sm text-muted-foreground">Days:</span>
              <input
                type="number"
                value={rule.timeframeDays || 30}
                onChange={(e) =>
                  onUpdate({ ...rule, timeframeDays: parseInt(e.target.value) || 30 })
                }
                onKeyDown={(e) => e.key === 'Enter' && setTO(false)}
                className="w-16 px-2 py-1 text-sm border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                min={1}
              />
              <Button size="sm" variant="ghost" onClick={() => setTO(false)}>
                Done
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      <button
        onClick={onDelete}
        className="ml-2 p-1 rounded hover:bg-muted opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <X className="w-3.5 h-3.5 text-muted-foreground" />
      </button>
    </span>
  );
};

// Main Component
export const ResurrectionRuleBuilderModal = ({
  open,
  onOpenChange,
  agentType,
  mode = 'create',
  presetId,
  onSave,
  onSavePreset,
  onResetToDefaults,
  initialConfig,
  attributes,
  activityTypes,
}: ResurrectionRuleBuilderModalProps) => {
  const [config, setConfig] = useState<ResurrectionRuleSetConfig>(
    initialConfig || getDefaultConfig()
  );
  const [isEditingName, setIsEditingName] = useState(false);
  const [customCount, setCustomCount] = useState(1);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditingName && nameRef.current) {
      nameRef.current.focus();
      nameRef.current.select();
    }
  }, [isEditingName]);
  useEffect(() => {
    if (open) setConfig(initialConfig || getDefaultConfig());
  }, [open, initialConfig]);

  // Build attribute options from dynamic attributes or fallback
  const { attributeOptions, nestedAttributeGroups } = useMemo(() => {
    if (!attributes?.length) {
      return {
        attributeOptions: FALLBACK_ATTRIBUTE_OPTIONS,
        nestedAttributeGroups: [],
      };
    }
    // Filter by resource type based on agent type
    const resourceType = agentType === 'phoenix' ? 'deal' : 'contact';
    const result: Array<{
      value: string;
      label: string;
      dataType?: string;
      options?: Array<{
        value: string;
        label: string;
        pipeline_label?: string;
        pipeline_id?: string;
      }>;
      isNested?: boolean;
      parentKey?: string;
    }> = [];

    const nestedGroups: Array<{
      key: string;
      label: string;
      attributes: Array<{
        value: string;
        label: string;
        dataType?: string;
        options?: Array<{ value: string; label: string }>;
      }>;
    }> = [];

    attributes
      .filter((a) => a.resource_type === resourceType && a.is_filterable !== false)
      .forEach((a) => {
        // Handle nested attributes (e.g., associated_contacts)
        if (a.data_type === 'nested' && a.nested_attributes) {
          // Store nested group separately for side panel display
          nestedGroups.push({
            key: a.attribute_schema_key,
            label: a.attribute_label,
            attributes: a.nested_attributes.map((nested) => ({
              value: nested.attribute_schema_key,
              label: nested.attribute_label,
              dataType: nested.data_type,
              options: toCanonicalCrmOptions(nested.options) as Array<{
                value: string;
                label: string;
              }>,
            })),
          });
        } else {
          result.push({
            value: a.attribute_schema_key,
            label: a.attribute_label,
            dataType: a.data_type,
            options: toCanonicalCrmOptions(a.options) as Array<{
              value: string;
              label: string;
              pipeline_label?: string;
              pipeline_id?: string;
            }>,
          });
        }
      });

    return { attributeOptions: result, nestedAttributeGroups: nestedGroups };
  }, [attributes, agentType]);

  // Function to get operators for a given field (handles nested fields like "associated_contacts.numemployees")
  const getOperatorsForField = (fieldKey: string): Array<{ value: string; label: string }> => {
    // Check regular attributes first
    const field = attributeOptions.find((a) => a.value === fieldKey);
    if (field) {
      return getOperatorsForDataType(field.dataType);
    }

    // Check nested attributes
    if (fieldKey.includes('.')) {
      const [groupKey, attrKey] = fieldKey.split('.');
      const group = nestedAttributeGroups.find((g) => g.key === groupKey);
      const nestedAttr = group?.attributes.find((a) => a.value === attrKey);
      if (nestedAttr) {
        return getOperatorsForDataType(nestedAttr.dataType);
      }
    }

    return getOperatorsForDataType(undefined);
  };

  // Build activity options from dynamic activity types or fallback
  // Filter to only human activities to match OnboardingRuleBuilder behavior
  const activityOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [
      { value: 'All human touchpoints', label: 'All human touchpoints' },
    ];
    if (activityTypes?.length) {
      // Filter to only human activities and use label as both value and display
      activityTypes
        .filter((a) => a.is_human)
        .forEach((a) => {
          options.push({ value: a.label, label: a.label });
        });
    } else {
      // Add fallback options (excluding 'All human touchpoints' which is already added)
      FALLBACK_ACTIVITY_OPTIONS.slice(1).forEach((a) =>
        options.push({ value: a.label, label: a.label })
      );
    }
    return options;
  }, [activityTypes]);

  // Convert attributes to CrmAttribute format for LogicFilterBuilder
  // Note: Unlike AgentAdjustModal, we DO include Pipeline in the attributes here
  const crmAttributes = useMemo(() => {
    if (!attributes?.length) return [];
    const resourceType = agentType === 'phoenix' ? 'deal' : 'contact';
    return attributes
      .filter((a) => a.resource_type === resourceType && a.is_filterable !== false)
      .map((a) => ({
        id: a.attribute_schema_key,
        workspace_id: '',
        resource_type: a.resource_type as
          | 'contact'
          | 'deal'
          | 'call'
          | 'meeting'
          | 'email'
          | 'note',
        attribute_label: a.attribute_label,
        attribute_schema_key: a.attribute_schema_key,
        data_type: (a.data_type || 'string') as
          | 'string'
          | 'number'
          | 'datetime'
          | 'enumeration'
          | 'jsonb'
          | 'nested',
        supported_operators: a.supported_operators || null,
        onboarding_operators: a.supported_operators || null,
        options: toCanonicalCrmOptions(a.options),
        is_filterable: a.is_filterable ?? true,
        integration_name: '',
        created_at: null,
        nested_attributes: a.nested_attributes?.map((n) => ({
          id: n.attribute_schema_key,
          workspace_id: '',
          resource_type: n.resource_type as
            | 'contact'
            | 'deal'
            | 'call'
            | 'meeting'
            | 'email'
            | 'note',
          attribute_label: n.attribute_label,
          attribute_schema_key: n.attribute_schema_key,
          data_type: (n.data_type || 'string') as
            | 'string'
            | 'number'
            | 'datetime'
            | 'enumeration'
            | 'jsonb'
            | 'nested',
          supported_operators: null,
          onboarding_operators: null,
          options: toCanonicalCrmOptions(n.options),
          is_filterable: n.is_filterable ?? true,
          integration_name: '',
          created_at: null,
        })),
      }));
  }, [attributes, agentType]);

  // Convert AttributeFilterRule[] to FilterRule[] for LogicFilterBuilder
  const attributeRulesToFilterRules = (rules: AttributeFilterRule[]): FilterRule[] => {
    return rules.map((rule, index) => ({
      conjunction: index === 0 ? 'Where' : 'And',
      field: rule.field,
      operator: rule.operator,
      value: rule.value,
      customDays: undefined,
    }));
  };

  // Convert FilterRule[] back to AttributeFilterRule[]
  const filterRulesToAttributeRules = (rules: FilterRule[]): AttributeFilterRule[] => {
    return rules.map((rule, index) => ({
      id: `attr-${Date.now()}-${index}`,
      field: rule.field,
      operator: rule.operator,
      value: rule.value,
    }));
  };

  // Handler for attribute guardrails changes
  const handleAttributeRulesChange = (filterRules: FilterRule[]) => {
    const attrRules = filterRulesToAttributeRules(filterRules);
    setConfig((p) => ({
      ...p,
      attributeFilters: {
        ...p.attributeFilters,
        rules: attrRules,
      },
    }));
  };

  // Handler for exclusion attribute rules changes
  const handleExclusionRulesChange = (filterRules: FilterRule[]) => {
    const attrRules = filterRulesToAttributeRules(filterRules);
    setConfig((p) => ({
      ...p,
      exclusions: {
        ...p.exclusions,
        attributeRules: attrRules,
      },
    }));
  };

  // Toggle with auto-population of default keywords
  const toggle = (
    key: 'lossReasons' | 'relationshipQuality' | 'dealQuality' | 'leadQuality',
    val: string
  ) => {
    setConfig((p) => {
      const isAdding = !p.semanticFilters[key].includes(val);
      const newList = isAdding
        ? [...p.semanticFilters[key], val]
        : p.semanticFilters[key].filter((v) => v !== val);

      // Determine keyword key and default map based on category
      let keywordKey:
        | 'lossReasonKeywords'
        | 'relationshipQualityKeywords'
        | 'dealQualityKeywords'
        | 'leadQualityKeywords';
      let defaultMap: Record<string, string[]>;

      if (key === 'lossReasons') {
        keywordKey = 'lossReasonKeywords';
        // Use Ember-specific keywords for leads
        defaultMap =
          agentType === 'ember' ? EMBER_DEFAULT_LOSS_REASON_KEYWORDS : DEFAULT_LOSS_REASON_KEYWORDS;
      } else if (key === 'relationshipQuality') {
        keywordKey = 'relationshipQualityKeywords';
        defaultMap = DEFAULT_RELATIONSHIP_QUALITY_KEYWORDS;
      } else if (key === 'leadQuality') {
        keywordKey = 'leadQualityKeywords';
        defaultMap = DEFAULT_LEAD_QUALITY_KEYWORDS;
      } else {
        keywordKey = 'dealQualityKeywords';
        defaultMap = DEFAULT_DEAL_QUALITY_KEYWORDS;
      }

      // Auto-populate keywords when adding a new tag
      const updatedKeywords = { ...p.semanticFilters[keywordKey] };
      if (isAdding && defaultMap[val] && !updatedKeywords[val]) {
        updatedKeywords[val] = [...defaultMap[val]];
      }

      return {
        ...p,
        semanticFilters: {
          ...p.semanticFilters,
          [key]: newList,
          [keywordKey]: updatedKeywords,
        },
      };
    });
  };

  const updateKw = (
    key:
      | 'lossReasonKeywords'
      | 'relationshipQualityKeywords'
      | 'dealQualityKeywords'
      | 'leadQualityKeywords',
    label: string,
    kw: string[]
  ) =>
    setConfig((p) => ({
      ...p,
      semanticFilters: { ...p.semanticFilters, [key]: { ...p.semanticFilters[key], [label]: kw } },
    }));
  const toggleExcl = (key: 'lossReasons' | 'personas', val: string) =>
    setConfig((p) => ({
      ...p,
      exclusions: {
        ...p.exclusions,
        [key]: p.exclusions[key].includes(val)
          ? p.exclusions[key].filter((v) => v !== val)
          : [...p.exclusions[key], val],
      },
    }));

  // Custom loss reason handlers
  const addCustomLossReason = () => {
    const customName = `Custom ${customCount}`;
    setCustomCount((c) => c + 1);
    setConfig((p) => ({
      ...p,
      semanticFilters: {
        ...p.semanticFilters,
        customLossReasons: [
          ...p.semanticFilters.customLossReasons,
          { name: customName, keywords: [] },
        ],
      },
    }));
  };

  const updateCustomLossReasonName = (idx: number, name: string) => {
    setConfig((p) => ({
      ...p,
      semanticFilters: {
        ...p.semanticFilters,
        customLossReasons: p.semanticFilters.customLossReasons.map((c, i) =>
          i === idx ? { ...c, name } : c
        ),
      },
    }));
  };

  const updateCustomLossReasonKeywords = (idx: number, keywords: string[]) => {
    setConfig((p) => ({
      ...p,
      semanticFilters: {
        ...p.semanticFilters,
        customLossReasons: p.semanticFilters.customLossReasons.map((c, i) =>
          i === idx ? { ...c, keywords } : c
        ),
      },
    }));
  };

  const deleteCustomLossReason = (idx: number) => {
    setConfig((p) => ({
      ...p,
      semanticFilters: {
        ...p.semanticFilters,
        customLossReasons: p.semanticFilters.customLossReasons.filter((_, i) => i !== idx),
      },
    }));
  };

  const addActRule = () => {
    const defaultActivityField = activityOptions[0]?.value || 'All human touchpoints';
    setConfig((p) => ({
      ...p,
      attributeFilters: {
        ...p.attributeFilters,
        activityRules: [
          ...p.attributeFilters.activityRules,
          {
            id: `act-${Date.now()}`,
            activityField: defaultActivityField,
            operator: 'lt',
            count: 5,
            timeframe: 'since_creation',
          },
        ],
      },
    }));
  };
  const updateActRule = (r: ActivityFilterRule) =>
    setConfig((p) => ({
      ...p,
      attributeFilters: {
        ...p.attributeFilters,
        activityRules: p.attributeFilters.activityRules.map((x) => (x.id === r.id ? r : x)),
      },
    }));
  const deleteActRule = (id: string) =>
    setConfig((p) => ({
      ...p,
      attributeFilters: {
        ...p.attributeFilters,
        activityRules: p.attributeFilters.activityRules.filter((x) => x.id !== id),
      },
    }));

  const agentName = agentType === 'phoenix' ? 'Phoenix' : 'Ember';
  const entityType = agentType === 'phoenix' ? 'deals' : 'leads';

  // Dynamic title based on mode
  const getModalTitle = () => {
    if (mode === 'edit-preset') {
      return `Edit ${initialConfig?.name || 'Preset Rule'}`;
    } else if (mode === 'edit-custom') {
      return 'Edit Custom Rule Set';
    }
    return `${agentName}: Resurrection Directive`;
  };

  // Handle save based on mode
  const handleSave = () => {
    if (mode === 'edit-preset' && presetId && onSavePreset) {
      onSavePreset(presetId, config);
    } else {
      onSave(config);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 gap-0 bg-muted">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border bg-white">
          <DialogTitle className="text-lg font-semibold text-foreground">
            {getModalTitle()}
          </DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Configure when {entityType} should be resurfaced
          </p>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {/* Directive Name - No "Directive:" prefix */}
          <div className="flex items-center gap-2">
            {isEditingName ? (
              <input
                ref={nameRef}
                value={config.name}
                onChange={(e) => setConfig((p) => ({ ...p, name: e.target.value }))}
                onBlur={() => setIsEditingName(false)}
                onKeyDown={(e) => e.key === 'Enter' && setIsEditingName(false)}
                className="font-semibold text-blue-600 border-b border-dotted border-blue-200 bg-transparent outline-none text-sm px-1"
              />
            ) : (
              <button
                onClick={() => setIsEditingName(true)}
                className="font-semibold text-blue-600 border-b border-dotted border-blue-200 hover:bg-blue-50 px-1 rounded transition-colors text-sm"
              >
                {config.name || 'Rule Set 1'}
              </button>
            )}
          </div>

          {/* Semantic Intelligence Card */}
          <div className="bg-white rounded-lg border border-border shadow-sm p-5 space-y-5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold text-foreground">Semantic Intelligence</h3>
            </div>
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Loss Reason
              </span>
              <div className="flex flex-wrap gap-2">
                {(agentType === 'ember' ? EMBER_LOSS_REASON_OPTIONS : LOSS_REASON_OPTIONS).map(
                  (r) => (
                    <SemanticRiskToken
                      key={r}
                      label={r}
                      selected={config.semanticFilters.lossReasons.includes(r)}
                      onToggle={() => toggle('lossReasons', r)}
                      keywords={config.semanticFilters.lossReasonKeywords[r] || []}
                      onKeywordsChange={(kw) => updateKw('lossReasonKeywords', r, kw)}
                    />
                  )
                )}
                {/* Custom Loss Reasons (Violet) */}
                {config.semanticFilters.customLossReasons.map((custom, idx) => (
                  <CustomSemanticToken
                    key={`custom-${idx}`}
                    label={custom.name}
                    keywords={custom.keywords}
                    onKeywordsChange={(kw) => updateCustomLossReasonKeywords(idx, kw)}
                    onDelete={() => deleteCustomLossReason(idx)}
                    onNameChange={(name) => updateCustomLossReasonName(idx, name)}
                  />
                ))}
                <button
                  onClick={addCustomLossReason}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm bg-white border border-dashed border-border text-primary hover:bg-primary/10"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add custom
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center">
              <span className="text-xs font-medium text-muted-foreground bg-muted px-2.5 py-0.5 rounded">
                OR
              </span>
            </div>
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Relationship Quality
              </span>
              <div className="flex flex-wrap gap-2">
                {RELATIONSHIP_QUALITY_OPTIONS.map((q) => (
                  <SemanticRiskToken
                    key={q}
                    label={q}
                    selected={config.semanticFilters.relationshipQuality.includes(q)}
                    onToggle={() => toggle('relationshipQuality', q)}
                    keywords={config.semanticFilters.relationshipQualityKeywords[q] || []}
                    onKeywordsChange={(kw) => updateKw('relationshipQualityKeywords', q, kw)}
                  />
                ))}
              </div>
            </div>
            <div className="flex items-center justify-center">
              <span className="text-xs font-medium text-muted-foreground bg-muted px-2.5 py-0.5 rounded">
                OR
              </span>
            </div>
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                {agentType === 'phoenix' ? 'Deal Quality' : 'Lead Quality'}
              </span>
              <div className="flex flex-wrap gap-2">
                {(agentType === 'ember' ? LEAD_QUALITY_OPTIONS : DEAL_QUALITY_OPTIONS).map((q) => (
                  <SemanticRiskToken
                    key={q}
                    label={q}
                    selected={
                      agentType === 'ember'
                        ? config.semanticFilters.leadQuality.includes(q)
                        : config.semanticFilters.dealQuality.includes(q)
                    }
                    onToggle={() =>
                      toggle(agentType === 'ember' ? 'leadQuality' : 'dealQuality', q)
                    }
                    keywords={
                      agentType === 'ember'
                        ? config.semanticFilters.leadQualityKeywords[q] || []
                        : config.semanticFilters.dealQualityKeywords[q] || []
                    }
                    onKeywordsChange={(kw) =>
                      updateKw(
                        agentType === 'ember' ? 'leadQualityKeywords' : 'dealQualityKeywords',
                        q,
                        kw
                      )
                    }
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Logic Toggle */}
          <div className="flex items-center justify-center py-1">
            <Select
              value={config.sectionLogic}
              onValueChange={(v: 'AND' | 'OR') => setConfig((p) => ({ ...p, sectionLogic: v }))}
            >
              <SelectTrigger className="w-20 h-7 text-xs bg-white border-border">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AND">AND</SelectItem>
                <SelectItem value="OR">OR</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Attribute Guardrails Card */}
          <div className="bg-white rounded-lg border border-border shadow-sm p-5 space-y-5">
            <h3 className="text-sm font-semibold text-foreground">Attribute Guardrails</h3>

            {/* Attribute Rules Sub-section */}
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Attribute Rules
              </span>
              <LogicFilterBuilder
                key={`attr-guardrails-${config.attributeFilters.rules.length}`}
                defaultRules={attributeRulesToFilterRules(config.attributeFilters.rules)}
                availableFields={crmAttributes}
                resourceType={agentType === 'phoenix' ? 'deal' : 'lead'}
                onChange={handleAttributeRulesChange}
                excludePipeline={false}
              />
            </div>

            {/* Activity Requirements Sub-section */}
            <div className="space-y-3 border-t border-border pt-4">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Activity Requirements
              </span>
              <div className="space-y-2">
                {config.attributeFilters.activityRules.map((r) => (
                  <ActivityFilterRow
                    key={r.id}
                    rule={r}
                    onUpdate={updateActRule}
                    onDelete={() => deleteActRule(r.id)}
                    activityOptions={activityOptions}
                  />
                ))}
              </div>
              <button
                onClick={addActRule}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 font-medium text-sm rounded-md border border-blue-200 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add activity rule
              </button>
            </div>
          </div>

          {/* Exclusion Rules Card */}
          <div className="bg-white rounded-lg border border-border shadow-sm p-5 space-y-5">
            <h3 className="text-sm font-semibold text-foreground">Exclusion Rules</h3>
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Exclude Loss Reasons
              </span>
              <div className="flex flex-wrap gap-2">
                {EXCLUSION_LOSS_REASONS.map((r) => (
                  <ExclusionTag
                    key={r}
                    label={r}
                    selected={config.exclusions.lossReasons.includes(r)}
                    onToggle={() => toggleExcl('lossReasons', r)}
                  />
                ))}
              </div>
            </div>
            <div className="space-y-3">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Exclude Personas
              </span>
              <div className="flex flex-wrap gap-2">
                {EXCLUSION_PERSONAS.map((p) => (
                  <ExclusionTag
                    key={p}
                    label={p}
                    selected={config.exclusions.personas.includes(p)}
                    onToggle={() => toggleExcl('personas', p)}
                  />
                ))}
              </div>
            </div>
            <div className="space-y-3 border-t border-border pt-4">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Exclude by Attribute
              </span>
              <LogicFilterBuilder
                key={`excl-rules-${config.exclusions.attributeRules.length}`}
                defaultRules={attributeRulesToFilterRules(config.exclusions.attributeRules)}
                availableFields={crmAttributes}
                resourceType={agentType === 'phoenix' ? 'deal' : 'lead'}
                onChange={handleExclusionRulesChange}
                excludePipeline={false}
              />
            </div>
          </div>
        </div>

        <DialogFooter className="px-6 py-4 border-t border-border bg-white flex items-center justify-between">
          <div>
            {mode === 'edit-preset' && presetId && onResetToDefaults && (
              <Button
                variant="outline"
                onClick={() => {
                  const defaults = onResetToDefaults(presetId);
                  if (defaults) setConfig(defaults);
                }}
                className="text-muted-foreground border-border hover:bg-muted"
              >
                Reset to Defaults
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              onClick={() => onOpenChange(false)}
              className="text-muted-foreground hover:text-foreground"
            >
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={!config.name.trim()}>
              {mode === 'edit-preset' ? 'Save Changes' : 'Save Directive'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ResurrectionRuleBuilderModal;
