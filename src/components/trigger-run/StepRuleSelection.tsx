/**
 * Step 3: Rule Set Selection
 *
 * Allows users to select ONE preset or custom rule set for the resurrection run.
 * Shows AI recommendation and matches ResurrectionAdjustModal design.
 */

import { useState, useMemo, useRef, useEffect } from 'react';
import { Sparkles, Plus, X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getOperatorLabel, getOperatorsForDataType } from '@/lib/operators';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AIRecommendationCard } from './AIRecommendationCard';
import type { ResurrectionAgentType, CohortSelection, SelectedRuleSet } from './types';
import { apiGet, apiPost } from '@/lib/api';
import {
  getDefaultConfig,
  type ResurrectionRuleSetConfig,
} from '@/components/onboarding/ResurrectionRuleBuilderModal';
import type {
  AgentsSettingsResponse,
  CalibrationAttribute,
  CalibrationDataResponse,
} from '@/types/settings-agents';

interface StepRuleSelectionProps {
  agentType: ResurrectionAgentType;
  cohort: CohortSelection;
  selectedRuleSets: SelectedRuleSet[];
  onRuleSetsChange: (ruleSets: SelectedRuleSet[]) => void;
  onBack: () => void;
  onContinue: () => void;
}

interface RuleSetState {
  id: string;
  name: string;
  enabled: boolean;
  is_preset: boolean;
  preset_id?: string | null;
  is_modified?: boolean;
  config: ResurrectionRuleSetConfig;
  is_new?: boolean;
}

interface AttributeOption {
  value: string;
  label: string;
  dataType?: string;
  operators?: string[] | null;
  options?: Array<{ value: string; label?: string; attribute_label?: string }>;
}

interface ActivityOption {
  value: string;
  label: string;
}

interface RecommendationResponse {
  suggested_rule_sets?: Array<{ ruleSetId?: string }>;
}

interface SaveRuleSetChangesResponse {
  inserted_mappings?: Array<{ client_id: string; id: string }>;
  selected_rule_set_id?: string;
}

// ============== Inline Builder Components ==============

// Constants for semantic filters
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
const DEAL_QUALITY_OPTIONS = [
  'High Intent Shown',
  'Almost Closed',
  'Clear Use Case',
  'Budget Approved',
  'Timeline Defined',
];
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

const FALLBACK_DEAL_ATTRIBUTE_OPTIONS = [
  { value: 'amount', label: 'Deal Value', dataType: 'number' },
  { value: 'dealstage', label: 'Deal Stage', dataType: 'enumeration' },
  { value: 'pipeline', label: 'Pipeline', dataType: 'enumeration' },
  { value: 'createdate', label: 'Create Date', dataType: 'datetime' },
];
const FALLBACK_LEAD_ATTRIBUTE_OPTIONS = [
  { value: 'hs_lead_status', label: 'Lead Status', dataType: 'enumeration' },
  { value: 'numemployees', label: 'Number of Employees', dataType: 'number' },
  { value: 'createdate', label: 'Create Date', dataType: 'datetime' },
];
// Activity rule constants
const FALLBACK_ACTIVITY_FIELDS = [
  { value: 'all_human_touchpoints', label: 'All human touchpoints' },
  { value: 'emails', label: 'Email' },
  { value: 'calls', label: 'Call' },
  { value: 'meetings', label: 'Meeting' },
  { value: 'notes', label: 'Note' },
  { value: 'tasks', label: 'Task' },
];

const ACTIVITY_OPERATOR_OPTIONS = [
  { value: 'equals', label: getOperatorLabel('equals') },
  { value: 'greater_than', label: getOperatorLabel('greater_than') },
  { value: 'less_than', label: getOperatorLabel('less_than') },
];

const TIMEFRAME_OPTIONS = [
  { value: 'since_creation', label: 'since creation' },
  { value: 'last_30_days', label: 'in the last 30 days' },
  { value: 'last_90_days', label: 'in the last 90 days' },
  { value: 'last_n_days', label: 'in the last N days' },
];

const ACTIVITY_SCHEMA_TO_RULE_FIELD: Record<string, string> = {
  EMAIL: 'emails',
  EMAILS: 'emails',
  CALL: 'calls',
  CALLS: 'calls',
  MEETING: 'meetings',
  MEETINGS: 'meetings',
  NOTE: 'notes',
  NOTES: 'notes',
  TASK: 'tasks',
  TASKS: 'tasks',
};

const SUPPORTED_DEAL_ATTRIBUTE_SCHEMA_KEYS = new Set([
  'amount',
  'dealstage',
  'pipeline',
  'createdate',
  'dealname',
  'closedate',
  'hubspot_owner_id',
]);

const SUPPORTED_LEAD_ATTRIBUTE_SCHEMA_KEYS = new Set([
  'hs_lead_status',
  'numemployees',
  'createdate',
  'email',
  'phone',
  'firstname',
  'lastname',
  'company',
  'full_name',
  'hubspot_owner_id',
  'hs_analytics_source',
]);

const LEGACY_FIELD_LABELS: Record<string, string> = {
  employee_count: 'Employee Count',
  deal_value: 'Deal Value',
  company_revenue: 'Company Revenue',
  industry: 'Industry',
  region: 'Region',
};

const buildAttributeOperatorOptions = (dataType?: string, operators?: string[] | null) => {
  if (!operators || operators.length === 0) {
    return getOperatorsForDataType(dataType);
  }

  return operators.map((op) => ({
    value: op,
    label: getOperatorLabel(op),
  }));
};

const normalizeActivitySchemaKey = (value: string) => {
  const upper = value.trim().toUpperCase();
  return ACTIVITY_SCHEMA_TO_RULE_FIELD[upper];
};

// Default keywords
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
const EMBER_DEFAULT_LOSS_REASON_KEYWORDS: Record<string, string[]> = {
  'Budget Constraints': ['too expensive', 'over budget', "can't afford", 'no budget'],
  'Timing Issue': ['revisit later', 'next quarter', 'not ready', 'bad timing'],
  'Competitor Evaluating': [
    'looking at alternatives',
    'evaluating competitor',
    'comparing options',
  ],
  'Feature Gap': ["doesn't have X", 'need Y feature', 'missing capability'],
  'Internal Priorities': ['reorg', 'leadership change', 'different priorities'],
  'No Response': ['no response', 'stopped replying', 'ghosted', 'unresponsive'],
  'Wrong Persona': ['not the right person', 'need to involve my manager', 'no authority'],
  'Pricing Concerns': ['too expensive', 'outside our range', 'pricing issue'],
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
const DEFAULT_LEAD_QUALITY_KEYWORDS: Record<string, string[]> = {
  'High Engagement': ['multiple visits', 'downloaded content', 'attended webinar'],
  'Decision Maker': ['I make the decision', 'budget owner', 'final say'],
  'Clear Use Case': ['specific need', 'solving for X', 'use case identified'],
  'Budget Indicated': ['have budget', 'allocated funds', 'approved spend'],
  'Active Evaluation': ['evaluating vendors', 'in buying cycle', 'shortlist'],
};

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
  timeframeDays?: number;
}

// Semantic Risk Token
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
            ? 'bg-indigo-100 text-indigo-700 border border-indigo-200'
            : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
        )}
      >
        <Sparkles className="w-3.5 h-3.5" />
        {label}
      </button>
      {selected && (
        <Popover open={showExt} onOpenChange={setShowExt}>
          <PopoverTrigger asChild>
            <button type="button" className="ml-1 p-1 rounded-full hover:bg-indigo-100">
              <Plus className="w-3.5 h-3.5 text-indigo-600" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-3" align="start">
            <p className="text-xs font-medium text-slate-700 mb-2">Add keyword variations</p>
            <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 bg-white border border-slate-200 rounded-md">
              {keywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 text-xs rounded-full"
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
            <p className="text-xs text-slate-400 italic mt-1">AI will expand to similar phrases</p>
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
      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm bg-violet-100 text-violet-700 border border-violet-200">
        <Sparkles className="w-3.5 h-3.5" />
        {isEditingName ? (
          <input
            ref={nameRef}
            value={label}
            onChange={(e) => onNameChange(e.target.value)}
            onBlur={() => setIsEditingName(false)}
            onKeyDown={(e) => e.key === 'Enter' && setIsEditingName(false)}
            className="bg-transparent outline-none text-sm w-20 text-violet-700"
          />
        ) : (
          <button onClick={() => setIsEditingName(true)} className="hover:underline">
            {label}
          </button>
        )}
        <button onClick={onDelete} className="hover:bg-violet-200 rounded-full p-0.5">
          <X className="w-3 h-3 text-violet-500" />
        </button>
      </div>
      <Popover open={showExt} onOpenChange={setShowExt}>
        <PopoverTrigger asChild>
          <button type="button" className="ml-1 p-1 rounded-full hover:bg-violet-100">
            <Plus className="w-3.5 h-3.5 text-violet-600" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-3" align="start">
          <p className="text-xs font-medium text-slate-700 mb-2">Add keyword variations</p>
          <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 bg-white border border-slate-200 rounded-md">
            {keywords.map((kw) => (
              <span
                key={kw}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-violet-100 text-violet-700 text-xs rounded-full"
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
          <p className="text-xs text-slate-400 italic mt-1">AI will expand to similar phrases</p>
        </PopoverContent>
      </Popover>
    </div>
  );
};

// Exclusion Tag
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
        : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
    )}
  >
    {selected && <X className="w-3 h-3" />}
    {label}
  </button>
);

// Natural Language Filter Row
const NaturalLanguageFilterRow = ({
  rule,
  attributeOptions,
  onUpdate,
  onDelete,
  prefix = 'Include if',
}: {
  rule: AttributeFilterRule;
  attributeOptions: AttributeOption[];
  onUpdate: (r: AttributeFilterRule) => void;
  onDelete: () => void;
  prefix?: string;
}) => {
  const [fO, setFO] = useState(false);
  const [oO, setOO] = useState(false);
  const [vE, setVE] = useState(false);
  const vRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (vE && vRef.current) {
      vRef.current.focus();
      vRef.current.select();
    }
  }, [vE]);
  const attr =
    attributeOptions.find((a) => a.value === (rule.fieldSchemaKey || rule.field)) ||
    attributeOptions.find((a) => a.value === rule.field);
  const fL = attr?.label || rule.fieldLabel || LEGACY_FIELD_LABELS[rule.field] || rule.field;
  const operatorOptions = buildAttributeOperatorOptions(attr?.dataType, attr?.operators);
  const oL =
    operatorOptions.find((o) => o.value === rule.operator)?.label ||
    getOperatorLabel(rule.operator);
  return (
    <div className="flex items-center gap-1 text-sm text-slate-700 py-1.5 group">
      <span>{prefix}</span>
      <Popover open={fO} onOpenChange={setFO}>
        <PopoverTrigger asChild>
          <button className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded">
            {fL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-48 p-1" align="start">
          {attributeOptions.map((a) => (
            <button
              key={a.value}
              onClick={() => {
                onUpdate({
                  ...rule,
                  field: a.value,
                  fieldSchemaKey: a.value,
                  fieldLabel: a.label,
                  dataType: a.dataType,
                });
                setFO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-slate-100 rounded"
            >
              {a.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <span>is</span>
      <Popover open={oO} onOpenChange={setOO}>
        <PopoverTrigger asChild>
          <button className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded">
            {oL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-40 p-1" align="start">
          {operatorOptions.map((o) => (
            <button
              key={o.value}
              onClick={() => {
                onUpdate({ ...rule, operator: o.value });
                setOO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-slate-100 rounded"
            >
              {o.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {vE ? (
        <input
          ref={vRef}
          type="text"
          value={rule.value}
          onChange={(e) => onUpdate({ ...rule, value: e.target.value })}
          onBlur={() => setVE(false)}
          onKeyDown={(e) => e.key === 'Enter' && setVE(false)}
          className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 bg-transparent outline-none px-1 w-20"
        />
      ) : (
        <button
          onClick={() => setVE(true)}
          className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded"
        >
          {rule.value || '...'}
        </button>
      )}
      <button
        onClick={onDelete}
        className="ml-2 p-1 rounded hover:bg-slate-100 opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <X className="w-3.5 h-3.5 text-slate-400" />
      </button>
    </div>
  );
};

// Activity Filter Row
const ActivityFilterRow = ({
  rule,
  activityOptions,
  onUpdate,
  onDelete,
}: {
  rule: ActivityFilterRule;
  activityOptions: ActivityOption[];
  onUpdate: (r: ActivityFilterRule) => void;
  onDelete: () => void;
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

  const fL =
    activityOptions.find((a) => a.value === rule.activityField)?.label || rule.activityField;
  const oL =
    ACTIVITY_OPERATOR_OPTIONS.find((o) => o.value === rule.operator)?.label ||
    getOperatorLabel(rule.operator);
  const tL = TIMEFRAME_OPTIONS.find((t) => t.value === rule.timeframe)?.label || rule.timeframe;

  return (
    <div className="flex items-center gap-1 text-sm text-slate-700 py-1.5 group">
      <span>Include if</span>
      <Popover open={fO} onOpenChange={setFO}>
        <PopoverTrigger asChild>
          <button className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded">
            {fL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-48 p-1" align="start">
          {activityOptions.map((f) => (
            <button
              key={f.value}
              onClick={() => {
                onUpdate({ ...rule, activityField: f.value });
                setFO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-slate-100 rounded"
            >
              {f.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <span>is</span>
      <Popover open={oO} onOpenChange={setOO}>
        <PopoverTrigger asChild>
          <button className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded">
            {oL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-40 p-1" align="start">
          {ACTIVITY_OPERATOR_OPTIONS.map((o) => (
            <button
              key={o.value}
              onClick={() => {
                onUpdate({ ...rule, operator: o.value });
                setOO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-slate-100 rounded"
            >
              {o.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {cE ? (
        <input
          ref={cRef}
          type="number"
          value={rule.count}
          onChange={(e) => onUpdate({ ...rule, count: parseInt(e.target.value) || 0 })}
          onBlur={() => setCE(false)}
          onKeyDown={(e) => e.key === 'Enter' && setCE(false)}
          className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 bg-transparent outline-none px-1 w-12"
        />
      ) : (
        <button
          onClick={() => setCE(true)}
          className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded"
        >
          {rule.count}
        </button>
      )}
      <Popover open={tO} onOpenChange={setTO}>
        <PopoverTrigger asChild>
          <button className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 px-1 hover:bg-indigo-50 rounded">
            {tL}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-40 p-1" align="start">
          {TIMEFRAME_OPTIONS.map((t) => (
            <button
              key={t.value}
              onClick={() => {
                onUpdate({ ...rule, timeframe: t.value });
                setTO(false);
              }}
              className="w-full text-left px-3 py-1.5 text-sm hover:bg-slate-100 rounded"
            >
              {t.label}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <button
        onClick={onDelete}
        className="ml-2 p-1 rounded hover:bg-slate-100 opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <X className="w-3.5 h-3.5 text-slate-400" />
      </button>
    </div>
  );
};

// ============== Inline Directive Builder ==============
interface InlineDirectiveBuilderProps {
  agentType: ResurrectionAgentType;
  config: ResurrectionRuleSetConfig;
  onConfigChange: (config: ResurrectionRuleSetConfig) => void;
  onSave: () => void;
  onCancel: () => void;
  attributeOptions: AttributeOption[];
  activityOptions: ActivityOption[];
  isPhoenix: boolean;
}

const InlineDirectiveBuilder = ({
  agentType,
  config,
  onConfigChange,
  onSave,
  onCancel,
  attributeOptions,
  activityOptions,
  isPhoenix,
}: InlineDirectiveBuilderProps) => {
  const [isEditingName, setIsEditingName] = useState(false);
  const [customCount, setCustomCount] = useState(1);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditingName && nameRef.current) {
      nameRef.current.focus();
      nameRef.current.select();
    }
  }, [isEditingName]);

  const toggle = (
    key: 'lossReasons' | 'relationshipQuality' | 'dealQuality' | 'leadQuality',
    val: string
  ) => {
    const isAdding = !config.semanticFilters[key].includes(val);
    const newList = isAdding
      ? [...config.semanticFilters[key], val]
      : config.semanticFilters[key].filter((v) => v !== val);
    let keywordKey:
      | 'lossReasonKeywords'
      | 'relationshipQualityKeywords'
      | 'dealQualityKeywords'
      | 'leadQualityKeywords';
    let defaultMap: Record<string, string[]>;
    if (key === 'lossReasons') {
      keywordKey = 'lossReasonKeywords';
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
    const updatedKeywords = { ...config.semanticFilters[keywordKey] };
    if (isAdding && defaultMap[val] && !updatedKeywords[val]) {
      updatedKeywords[val] = [...defaultMap[val]];
    }
    onConfigChange({
      ...config,
      semanticFilters: { ...config.semanticFilters, [key]: newList, [keywordKey]: updatedKeywords },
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
    onConfigChange({
      ...config,
      semanticFilters: {
        ...config.semanticFilters,
        [key]: { ...config.semanticFilters[key], [label]: kw },
      },
    });
  const toggleExcl = (key: 'lossReasons' | 'personas', val: string) =>
    onConfigChange({
      ...config,
      exclusions: {
        ...config.exclusions,
        [key]: config.exclusions[key].includes(val)
          ? config.exclusions[key].filter((v) => v !== val)
          : [...config.exclusions[key], val],
      },
    });

  const addCustomLossReason = () => {
    const customName = `Custom ${customCount}`;
    setCustomCount((c) => c + 1);
    onConfigChange({
      ...config,
      semanticFilters: {
        ...config.semanticFilters,
        customLossReasons: [
          ...config.semanticFilters.customLossReasons,
          { name: customName, keywords: [] },
        ],
      },
    });
  };
  const updateCustomLossReasonName = (idx: number, name: string) =>
    onConfigChange({
      ...config,
      semanticFilters: {
        ...config.semanticFilters,
        customLossReasons: config.semanticFilters.customLossReasons.map((c, i) =>
          i === idx ? { ...c, name } : c
        ),
      },
    });
  const updateCustomLossReasonKeywords = (idx: number, keywords: string[]) =>
    onConfigChange({
      ...config,
      semanticFilters: {
        ...config.semanticFilters,
        customLossReasons: config.semanticFilters.customLossReasons.map((c, i) =>
          i === idx ? { ...c, keywords } : c
        ),
      },
    });
  const deleteCustomLossReason = (idx: number) =>
    onConfigChange({
      ...config,
      semanticFilters: {
        ...config.semanticFilters,
        customLossReasons: config.semanticFilters.customLossReasons.filter((_, i) => i !== idx),
      },
    });

  const addAttrRule = () => {
    const defaultAttr = attributeOptions[0];
    const operatorOptions = buildAttributeOperatorOptions(
      defaultAttr?.dataType,
      defaultAttr?.operators
    );
    onConfigChange({
      ...config,
      attributeFilters: {
        ...config.attributeFilters,
        rules: [
          ...config.attributeFilters.rules,
          {
            id: `attr-${Date.now()}`,
            field: defaultAttr?.value || (isPhoenix ? 'amount' : 'hs_lead_status'),
            fieldSchemaKey: defaultAttr?.value || (isPhoenix ? 'amount' : 'hs_lead_status'),
            fieldLabel: defaultAttr?.label,
            dataType: defaultAttr?.dataType,
            operator: operatorOptions[0]?.value || 'eq',
            value: '',
          },
        ],
      },
    });
  };
  const updateAttrRule = (r: AttributeFilterRule) =>
    onConfigChange({
      ...config,
      attributeFilters: {
        ...config.attributeFilters,
        rules: config.attributeFilters.rules.map((x) => (x.id === r.id ? r : x)),
      },
    });
  const deleteAttrRule = (id: string) =>
    onConfigChange({
      ...config,
      attributeFilters: {
        ...config.attributeFilters,
        rules: config.attributeFilters.rules.filter((x) => x.id !== id),
      },
    });

  const addExclAttrRule = () => {
    const defaultAttr = attributeOptions[0];
    const operatorOptions = buildAttributeOperatorOptions(
      defaultAttr?.dataType,
      defaultAttr?.operators
    );
    onConfigChange({
      ...config,
      exclusions: {
        ...config.exclusions,
        attributeRules: [
          ...config.exclusions.attributeRules,
          {
            id: `excl-${Date.now()}`,
            field: defaultAttr?.value || (isPhoenix ? 'amount' : 'hs_lead_status'),
            fieldSchemaKey: defaultAttr?.value || (isPhoenix ? 'amount' : 'hs_lead_status'),
            fieldLabel: defaultAttr?.label,
            dataType: defaultAttr?.dataType,
            operator: operatorOptions[0]?.value || 'eq',
            value: '',
          },
        ],
      },
    });
  };
  const updateExclAttrRule = (r: AttributeFilterRule) =>
    onConfigChange({
      ...config,
      exclusions: {
        ...config.exclusions,
        attributeRules: config.exclusions.attributeRules.map((x) => (x.id === r.id ? r : x)),
      },
    });
  const deleteExclAttrRule = (id: string) =>
    onConfigChange({
      ...config,
      exclusions: {
        ...config.exclusions,
        attributeRules: config.exclusions.attributeRules.filter((x) => x.id !== id),
      },
    });

  // Activity rule handlers
  const activityRules =
    (
      config.attributeFilters as {
        rules: AttributeFilterRule[];
        activityRules?: ActivityFilterRule[];
      }
    ).activityRules || [];
  const addActRule = () => {
    const defaultActivity = activityOptions[0];
    const updatedFilters = {
      ...config.attributeFilters,
      activityRules: [
        ...activityRules,
        {
          id: `act-${Date.now()}`,
          activityField: defaultActivity?.value || 'all_human_touchpoints',
          operator: 'greater_than',
          count: 5,
          timeframe: 'since_creation',
        },
      ],
    };
    onConfigChange({ ...config, attributeFilters: updatedFilters });
  };
  const updateActRule = (r: ActivityFilterRule) => {
    const updatedFilters = {
      ...config.attributeFilters,
      activityRules: activityRules.map((x) => (x.id === r.id ? r : x)),
    };
    onConfigChange({ ...config, attributeFilters: updatedFilters });
  };
  const deleteActRule = (id: string) => {
    const updatedFilters = {
      ...config.attributeFilters,
      activityRules: activityRules.filter((x) => x.id !== id),
    };
    onConfigChange({ ...config, attributeFilters: updatedFilters });
  };

  const lossReasonOptions = agentType === 'ember' ? EMBER_LOSS_REASON_OPTIONS : LOSS_REASON_OPTIONS;
  const qualityOptions = agentType === 'ember' ? LEAD_QUALITY_OPTIONS : DEAL_QUALITY_OPTIONS;
  const qualityKey = agentType === 'ember' ? 'leadQuality' : 'dealQuality';
  const qualityKeywordsKey = agentType === 'ember' ? 'leadQualityKeywords' : 'dealQualityKeywords';

  return (
    <div className="mt-4 bg-slate-50 rounded-xl border border-slate-200 p-5 space-y-4">
      {/* Editable Name */}
      <div className="flex items-center gap-2">
        {isEditingName ? (
          <input
            ref={nameRef}
            value={config.name}
            onChange={(e) => onConfigChange({ ...config, name: e.target.value })}
            onBlur={() => setIsEditingName(false)}
            onKeyDown={(e) => e.key === 'Enter' && setIsEditingName(false)}
            className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 bg-transparent outline-none text-sm px-1"
          />
        ) : (
          <button
            onClick={() => setIsEditingName(true)}
            className="font-semibold text-indigo-600 border-b-2 border-dotted border-indigo-400 hover:bg-indigo-50 px-1 rounded transition-colors text-sm"
          >
            {config.name || 'Rule Set 1'}
          </button>
        )}
      </div>

      {/* Semantic Intelligence Card */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-500" />
          <h3 className="text-sm font-semibold text-slate-900">Semantic Intelligence</h3>
        </div>
        <div className="space-y-3">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
            Loss Reason
          </span>
          <div className="flex flex-wrap gap-2">
            {lossReasonOptions.map((r) => (
              <SemanticRiskToken
                key={r}
                label={r}
                selected={config.semanticFilters.lossReasons.includes(r)}
                onToggle={() => toggle('lossReasons', r)}
                keywords={config.semanticFilters.lossReasonKeywords[r] || []}
                onKeywordsChange={(kw) => updateKw('lossReasonKeywords', r, kw)}
              />
            ))}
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm bg-white border border-dashed border-slate-300 text-indigo-600 hover:bg-indigo-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Add custom
            </button>
          </div>
        </div>
        <div className="flex items-center justify-center">
          <span className="text-xs font-medium text-slate-400 bg-slate-100 px-2.5 py-0.5 rounded">
            OR
          </span>
        </div>
        <div className="space-y-3">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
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
          <span className="text-xs font-medium text-slate-400 bg-slate-100 px-2.5 py-0.5 rounded">
            OR
          </span>
        </div>
        <div className="space-y-3">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
            {agentType === 'phoenix' ? 'Deal Quality' : 'Lead Quality'}
          </span>
          <div className="flex flex-wrap gap-2">
            {qualityOptions.map((q) => (
              <SemanticRiskToken
                key={q}
                label={q}
                selected={(config.semanticFilters[qualityKey] as string[]).includes(q)}
                onToggle={() => toggle(qualityKey, q)}
                keywords={
                  (config.semanticFilters[qualityKeywordsKey] as Record<string, string[]>)[q] || []
                }
                onKeywordsChange={(kw) => updateKw(qualityKeywordsKey, q, kw)}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Logic Toggle */}
      <div className="flex items-center justify-center py-1">
        <Select
          value={config.sectionLogic}
          onValueChange={(v: 'AND' | 'OR') => onConfigChange({ ...config, sectionLogic: v })}
        >
          <SelectTrigger className="w-20 h-7 text-xs bg-white border-slate-200">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="AND">AND</SelectItem>
            <SelectItem value="OR">OR</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Attribute Guardrails Card */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-5">
        <h3 className="text-sm font-semibold text-slate-900">Attribute Guardrails</h3>

        {/* Attribute Rules Sub-section */}
        <div className="space-y-3">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
            Attribute Rules
          </span>
          <div className="space-y-1">
            {config.attributeFilters.rules.map((r) => (
              <NaturalLanguageFilterRow
                key={r.id}
                rule={r}
                attributeOptions={attributeOptions}
                onUpdate={updateAttrRule}
                onDelete={() => deleteAttrRule(r.id)}
              />
            ))}
            <button
              onClick={addAttrRule}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 font-medium text-sm rounded-md border border-blue-200 transition-colors mt-2"
            >
              <Plus className="w-4 h-4" />
              Add guardrail
            </button>
          </div>
        </div>

        {/* Activity Requirements Sub-section */}
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
            Activity Requirements
          </span>
          <div className="space-y-1">
            {activityRules.map((r) => (
              <ActivityFilterRow
                key={r.id}
                rule={r}
                activityOptions={activityOptions}
                onUpdate={updateActRule}
                onDelete={() => deleteActRule(r.id)}
              />
            ))}
            <button
              onClick={addActRule}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 font-medium text-sm rounded-md border border-blue-200 transition-colors mt-2"
            >
              <Plus className="w-4 h-4" />
              Add activity rule
            </button>
          </div>
        </div>
      </div>

      {/* Exclusion Rules Card */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-5">
        <h3 className="text-sm font-semibold text-slate-900">Exclusion Rules</h3>
        <div className="space-y-3">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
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
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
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
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
            Exclude by Attribute
          </span>
          <div className="space-y-1">
            {config.exclusions.attributeRules.map((r) => (
              <NaturalLanguageFilterRow
                key={r.id}
                rule={r}
                attributeOptions={attributeOptions}
                onUpdate={updateExclAttrRule}
                onDelete={() => deleteExclAttrRule(r.id)}
                prefix="Exclude if"
              />
            ))}
            <button
              onClick={addExclAttrRule}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 font-medium text-sm rounded-md border border-blue-200 transition-colors mt-2"
            >
              <Plus className="w-4 h-4" />
              Add exclusion
            </button>
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
        <Button variant="ghost" onClick={onCancel} className="text-slate-600 hover:text-slate-900">
          Cancel
        </Button>
        <Button onClick={onSave} disabled={!config.name.trim()}>
          Save Directive
        </Button>
      </div>
    </div>
  );
};

// ============== Main Component ==============
export const StepRuleSelection = ({
  agentType,
  cohort,
  selectedRuleSets,
  onRuleSetsChange,
  onBack,
  onContinue,
}: StepRuleSelectionProps) => {
  const isPhoenix = agentType === 'phoenix';

  const [ruleSets, setRuleSets] = useState<RuleSetState[]>([]);
  const [originalRuleMap, setOriginalRuleMap] = useState<Record<string, RuleSetState>>({});
  const [ruleSetsLoading, setRuleSetsLoading] = useState(false);
  const [ruleSetsError, setRuleSetsError] = useState<string | null>(null);

  const [attributeOptions, setAttributeOptions] = useState<AttributeOption[]>(
    isPhoenix ? FALLBACK_DEAL_ATTRIBUTE_OPTIONS : FALLBACK_LEAD_ATTRIBUTE_OPTIONS
  );
  const [activityOptions, setActivityOptions] =
    useState<ActivityOption[]>(FALLBACK_ACTIVITY_FIELDS);
  const [calibrationError, setCalibrationError] = useState<string | null>(null);

  const [isCreatingCustom, setIsCreatingCustom] = useState(false);
  const [draftRuleId, setDraftRuleId] = useState<string | null>(null);
  const [draftRuleConfig, setDraftRuleConfig] = useState<ResurrectionRuleSetConfig | null>(null);
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(null);
  const [expandedInRecommendation, setExpandedInRecommendation] = useState(false);

  const [recommendedRuleId, setRecommendedRuleId] = useState<string | null>(null);
  const [suggestedRuleSetId, setSuggestedRuleSetId] = useState<string | null>(null);
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const fetchRuleSets = async () => {
      setRuleSetsLoading(true);
      setRuleSetsError(null);
      try {
        const data = await apiGet<AgentsSettingsResponse>('/api/settings/agents');
        if (!active) return;
        const organized = data?.organized || {};
        const agentKey = isPhoenix ? 'phoenix' : 'ember';
        const rawRuleSets = (organized[agentKey]?.rule_sets || []) as RuleSetState[];
        const enabledRuleSets = rawRuleSets.filter((r) => r.enabled);
        const normalized = enabledRuleSets.map((r) => {
          const baseConfig = r.config || getDefaultConfig();
          const withName = { ...baseConfig, name: baseConfig.name || r.name };
          return {
            id: r.id,
            name: r.name || withName.name,
            enabled: r.enabled,
            is_preset: r.is_preset,
            preset_id: r.preset_id ?? null,
            is_modified: r.is_modified ?? false,
            config: withName,
          } as RuleSetState;
        });
        setRuleSets(normalized);
        const originalMap: Record<string, RuleSetState> = {};
        normalized.forEach((r) => {
          originalMap[r.id] = JSON.parse(JSON.stringify(r));
        });
        setOriginalRuleMap(originalMap);
      } catch (error) {
        if (!active) return;
        setRuleSetsError(error instanceof Error ? error.message : 'Failed to load rule sets');
      } finally {
        if (active) setRuleSetsLoading(false);
      }
    };

    fetchRuleSets();
    return () => {
      active = false;
    };
  }, [isPhoenix]);

  useEffect(() => {
    let active = true;

    const fetchCalibrationData = async () => {
      setCalibrationError(null);
      try {
        const data = await apiGet<CalibrationDataResponse>('/api/onboarding/get-calibration-data');
        if (!active) return;

        const rawAttributes = (isPhoenix ? data?.deal_attributes : data?.lead_attributes) || [];
        const supportedKeys = isPhoenix
          ? SUPPORTED_DEAL_ATTRIBUTE_SCHEMA_KEYS
          : SUPPORTED_LEAD_ATTRIBUTE_SCHEMA_KEYS;

        const mappedAttributes: AttributeOption[] = rawAttributes
          .filter(
            (attr: CalibrationAttribute) =>
              attr && typeof attr.key === 'string' && !attr.nested_attributes
          )
          .filter((attr: CalibrationAttribute) => supportedKeys.has(attr.key))
          .map((attr: CalibrationAttribute) => ({
            value: attr.key,
            label: attr.label || attr.key,
            dataType: attr.data_type,
            operators: attr.onboarding_operators || null,
            options: attr.options || null,
          }));

        if (!isPhoenix && !mappedAttributes.find((a) => a.value === 'full_name')) {
          mappedAttributes.push({ value: 'full_name', label: 'Full Name', dataType: 'string' });
        }

        const fallbackAttributes = isPhoenix
          ? FALLBACK_DEAL_ATTRIBUTE_OPTIONS
          : FALLBACK_LEAD_ATTRIBUTE_OPTIONS;
        setAttributeOptions(mappedAttributes.length > 0 ? mappedAttributes : fallbackAttributes);

        const activityTypes = data?.activity_types || [];
        const mappedActivityOptions: ActivityOption[] = activityTypes
          .filter((activity) => activity?.is_human)
          .map((activity) => {
            const normalized = normalizeActivitySchemaKey(activity.type || '');
            if (!normalized) return null;
            return { value: normalized, label: activity.label || activity.type };
          })
          .filter(Boolean) as ActivityOption[];

        const uniqueActivityOptions = Array.from(
          new Map(mappedActivityOptions.map((o) => [o.value, o])).values()
        );

        const withAll = [
          { value: 'all_human_touchpoints', label: 'All human touchpoints' },
          ...uniqueActivityOptions,
        ];

        setActivityOptions(uniqueActivityOptions.length > 0 ? withAll : FALLBACK_ACTIVITY_FIELDS);
      } catch (error) {
        if (!active) return;
        setCalibrationError(
          error instanceof Error ? error.message : 'Failed to load calibration data'
        );
        setAttributeOptions(
          isPhoenix ? FALLBACK_DEAL_ATTRIBUTE_OPTIONS : FALLBACK_LEAD_ATTRIBUTE_OPTIONS
        );
        setActivityOptions(FALLBACK_ACTIVITY_FIELDS);
      }
    };

    fetchCalibrationData();

    return () => {
      active = false;
    };
  }, [isPhoenix]);

  useEffect(() => {
    let active = true;
    const fetchRecommendation = async () => {
      setRecommendationLoading(true);
      setRecommendationError(null);
      try {
        const data = await apiGet<RecommendationResponse>(
          `/api/cohort-snapshots/recommendation?agent_type=${agentType}`
        );
        if (!active) return;
        const suggested = data?.suggested_rule_sets || [];
        const suggestedId = suggested[0]?.ruleSetId || null;
        setSuggestedRuleSetId(suggestedId);
      } catch (error) {
        if (!active) return;
        setRecommendationError(
          error instanceof Error ? error.message : 'Failed to load recommendation'
        );
      } finally {
        if (active) setRecommendationLoading(false);
      }
    };

    fetchRecommendation();
    return () => {
      active = false;
    };
  }, [agentType]);

  useEffect(() => {
    const enabledRuleIds = new Set(
      ruleSets.map((r) => r.id).concat(ruleSets.map((r) => r.preset_id || ''))
    );
    let resolvedId: string | null = null;
    if (suggestedRuleSetId && enabledRuleIds.has(suggestedRuleSetId)) {
      const match = ruleSets.find(
        (r) => r.id === suggestedRuleSetId || r.preset_id === suggestedRuleSetId
      );
      resolvedId = match?.id || null;
    }
    if (!resolvedId && ruleSets.length > 0) {
      resolvedId = ruleSets[0].id;
    }
    setRecommendedRuleId(resolvedId);
  }, [suggestedRuleSetId, ruleSets]);

  const recommendedRule = useMemo(() => {
    if (!recommendedRuleId) return null;
    return ruleSets.find((r) => r.id === recommendedRuleId) || null;
  }, [recommendedRuleId, ruleSets]);

  const presetRuleSets = useMemo(() => ruleSets.filter((r) => r.is_preset), [ruleSets]);
  const customRuleSets = useMemo(() => ruleSets.filter((r) => !r.is_preset), [ruleSets]);

  const selectedValue = selectedRuleSets[0]?.id || '';

  const selectRuleById = (ruleId: string) => {
    const rule = ruleSets.find((r) => r.id === ruleId);
    if (!rule) return;
    onRuleSetsChange([{ id: rule.id, name: rule.name }]);
  };

  const handleSelectRule = (ruleId: string) => {
    selectRuleById(ruleId);
  };

  const closeDraft = () => {
    setIsCreatingCustom(false);
    setDraftRuleId(null);
    setDraftRuleConfig(null);
    setExpandedRuleId(null);
    setExpandedInRecommendation(false);
  };

  const handleAcceptRecommendation = () => {
    if (!recommendedRule) return;
    selectRuleById(recommendedRule.id);
    handleContinueWithSave(recommendedRule.id);
  };

  const handleAddNewRuleSet = () => {
    const newId = `custom-${Date.now()}`;
    setDraftRuleConfig(getDefaultConfig());
    setDraftRuleId(newId);
    setIsCreatingCustom(true);
    setExpandedRuleId(null);
    setExpandedInRecommendation(false);
  };

  const handleExpandRule = (ruleId: string) => {
    if (expandedRuleId === ruleId) {
      closeDraft();
      return;
    }
    const rule = ruleSets.find((r) => r.id === ruleId);
    if (!rule) return;
    selectRuleById(ruleId);
    setExpandedRuleId(ruleId);
    setExpandedInRecommendation(false);
    setIsCreatingCustom(false);
    setDraftRuleId(ruleId);
    setDraftRuleConfig(JSON.parse(JSON.stringify(rule.config)));
  };

  const handleExpandRecommendation = () => {
    if (!recommendedRule) return;
    if (expandedInRecommendation && draftRuleId === recommendedRule.id) {
      closeDraft();
      return;
    }
    selectRuleById(recommendedRule.id);
    setExpandedInRecommendation(true);
    setExpandedRuleId(null);
    setIsCreatingCustom(false);
    setDraftRuleId(recommendedRule.id);
    setDraftRuleConfig(JSON.parse(JSON.stringify(recommendedRule.config)));
  };

  const handleSaveDraft = () => {
    if (!draftRuleConfig || !draftRuleId) return;
    const trimmedName = draftRuleConfig.name?.trim() || 'Rule Set';
    const finalizedConfig = { ...draftRuleConfig, name: trimmedName };

    if (isCreatingCustom) {
      const newRule: RuleSetState = {
        id: draftRuleId,
        name: trimmedName,
        enabled: true,
        is_preset: false,
        preset_id: null,
        is_modified: false,
        is_new: true,
        config: finalizedConfig,
      };
      setRuleSets((prev) => [...prev, newRule]);
      onRuleSetsChange([{ id: newRule.id, name: newRule.name }]);
    } else {
      setRuleSets((prev) =>
        prev.map((r) =>
          r.id === draftRuleId ? { ...r, name: trimmedName, config: finalizedConfig } : r
        )
      );
      onRuleSetsChange([{ id: draftRuleId, name: trimmedName }]);
    }

    closeDraft();
  };

  const handleCancelDraft = () => {
    closeDraft();
  };

  const buildSavePayload = () => {
    const updates: Array<{
      id: string;
      name: string;
      is_modified?: boolean;
      config: ResurrectionRuleSetConfig;
    }> = [];
    const inserts: Array<{
      client_id: string;
      name: string;
      is_preset: boolean;
      preset_id?: string | null;
      enabled: boolean;
      is_modified?: boolean;
      config: ResurrectionRuleSetConfig;
    }> = [];

    for (const rule of ruleSets) {
      if (rule.is_new) {
        inserts.push({
          client_id: rule.id,
          name: rule.name,
          is_preset: false,
          preset_id: null,
          enabled: true,
          is_modified: false,
          config: rule.config,
        });
        continue;
      }
      const original = originalRuleMap[rule.id];
      if (!original) continue;
      const hasChanged =
        JSON.stringify(original.config) !== JSON.stringify(rule.config) ||
        original.name !== rule.name;
      if (hasChanged) {
        updates.push({
          id: rule.id,
          name: rule.name,
          is_modified: rule.is_preset ? true : (rule.is_modified ?? false),
          config: rule.config,
        });
      }
    }

    return { updates, inserts };
  };

  const handleContinueWithSave = async (overrideSelectedId?: string) => {
    setSaveError(null);
    setIsSaving(true);
    try {
      const selectedId = overrideSelectedId || selectedValue;
      if (!selectedId) {
        setIsSaving(false);
        return;
      }
      const { updates, inserts } = buildSavePayload();
      const selectedRule = ruleSets.find((r) => r.id === selectedId);
      const selectedName = selectedRule?.name || selectedRuleSets[0]?.name || 'Rule Set';

      if (updates.length === 0 && inserts.length === 0) {
        onRuleSetsChange([{ id: selectedId, name: selectedName }]);
        onContinue();
        return;
      }
      const payload = {
        agent_type: agentType,
        updates,
        inserts,
        selected_client_id: selectedId,
      };
      const response = await apiPost<SaveRuleSetChangesResponse>(
        '/api/resurrection/rule-sets/save-changes',
        payload
      );
      const insertedMappings = response?.inserted_mappings || [];
      const selectedRuleSetId = response?.selected_rule_set_id || selectedId;

      if (insertedMappings.length > 0) {
        const mapping = new Map<string, string>(insertedMappings.map((m) => [m.client_id, m.id]));
        const updatedRuleSets = ruleSets.map((r) =>
          mapping.has(r.id) ? { ...r, id: mapping.get(r.id)!, is_new: false } : r
        );
        setRuleSets(updatedRuleSets);
        setOriginalRuleMap(() => {
          const next: Record<string, RuleSetState> = {};
          updatedRuleSets.forEach((r) => {
            next[r.id] = JSON.parse(JSON.stringify(r));
          });
          return next;
        });
      } else if (updates.length > 0) {
        setOriginalRuleMap((prev) => {
          const next = { ...prev };
          updates.forEach((update) => {
            const rule = ruleSets.find((r) => r.id === update.id);
            if (rule) {
              next[rule.id] = JSON.parse(JSON.stringify(rule));
            }
          });
          return next;
        });
      }

      if (selectedRuleSetId) {
        onRuleSetsChange([{ id: selectedRuleSetId, name: selectedName }]);
      }

      onContinue();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to save rule set changes');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* AI Recommendation Card */}
      <AIRecommendationCard
        title="Recommendation"
        content={
          <div>
            <p className="mb-3">
              For {cohort.segment} {isPhoenix ? 'deals' : 'leads'} from {cohort.period}, I
              recommend:
            </p>
            {recommendationLoading && (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="text-sm">Analyzing recommendation...</span>
              </div>
            )}
            {!recommendationLoading && recommendationError && (
              <p className="text-sm text-slate-600">Recommendation unavailable.</p>
            )}
            {!recommendationLoading && !recommendationError && recommendedRule && (
              <button
                type="button"
                onClick={handleExpandRecommendation}
                className={cn(
                  'flex items-center gap-2 w-full bg-white/50 rounded-lg px-3 py-2 text-left',
                  expandedInRecommendation ? 'border border-stone-300' : 'border border-transparent'
                )}
              >
                <div className="w-4 h-4 rounded-full border-2 border-primary flex items-center justify-center">
                  <div className="w-2 h-2 rounded-full bg-primary" />
                </div>
                <span className="font-medium text-slate-900">{recommendedRule.name}</span>
              </button>
            )}
            {!recommendationLoading && !recommendationError && !recommendedRule && (
              <p className="text-sm text-slate-600">No enabled rule sets available.</p>
            )}
            {expandedInRecommendation && draftRuleConfig && recommendedRule && (
              <div className="mt-4">
                <InlineDirectiveBuilder
                  agentType={agentType}
                  config={draftRuleConfig}
                  onConfigChange={setDraftRuleConfig}
                  onSave={handleSaveDraft}
                  onCancel={handleCancelDraft}
                  attributeOptions={attributeOptions}
                  activityOptions={activityOptions}
                  isPhoenix={isPhoenix}
                />
              </div>
            )}
          </div>
        }
        primaryAction={
          recommendedRule
            ? {
                label: 'Accept Recommendation',
                onClick: handleAcceptRecommendation,
              }
            : undefined
        }
        className={expandedInRecommendation ? 'border-stone-300' : undefined}
      />

      {/* Divider */}
      <div className="border-t border-border" />

      <RadioGroup value={selectedValue} onValueChange={handleSelectRule} className="space-y-6">
        {/* Pre-set Rules Section */}
        <div className="space-y-4">
          <Label className="block text-sm font-semibold text-slate-900">Pre-set Rules</Label>
          {ruleSetsLoading && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm">Orchestrating logic...</span>
            </div>
          )}
          {!ruleSetsLoading && ruleSetsError && (
            <p className="text-sm text-red-600">Failed to load rule sets: {ruleSetsError}</p>
          )}
          {!ruleSetsLoading && !ruleSetsError && presetRuleSets.length === 0 && (
            <p className="text-sm text-slate-500 italic">No enabled preset rule sets</p>
          )}
          {!ruleSetsLoading && !ruleSetsError && (
            <div className="space-y-3">
              {presetRuleSets.map((ruleSet) => (
                <div key={ruleSet.id} className="space-y-2">
                  <div className="flex items-center gap-3">
                    <RadioGroupItem value={ruleSet.id} id={ruleSet.id} />
                    <label
                      htmlFor={ruleSet.id}
                      onClick={(e) => {
                        e.preventDefault();
                        handleExpandRule(ruleSet.id);
                      }}
                      className="text-sm text-indigo-600 font-medium border-b-2 border-dotted border-indigo-400 hover:text-indigo-700 hover:border-indigo-500 transition-colors cursor-pointer"
                    >
                      {ruleSet.name}
                    </label>
                  </div>
                  {expandedRuleId === ruleSet.id &&
                    draftRuleConfig &&
                    draftRuleId === ruleSet.id && (
                      <InlineDirectiveBuilder
                        agentType={agentType}
                        config={draftRuleConfig}
                        onConfigChange={setDraftRuleConfig}
                        onSave={handleSaveDraft}
                        onCancel={handleCancelDraft}
                        attributeOptions={attributeOptions}
                        activityOptions={activityOptions}
                        isPhoenix={isPhoenix}
                      />
                    )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="border-t border-border" />

        {/* Custom Rule Sets Section */}
        <div className="space-y-4">
          <Label className="block text-sm font-semibold text-slate-900">Custom Rule Sets</Label>
          <div className="space-y-3">
            {customRuleSets.length === 0 && !isCreatingCustom && (
              <p className="text-sm text-slate-500 italic">No custom rule sets yet</p>
            )}
            {customRuleSets.map((ruleSet) => (
              <div key={ruleSet.id} className="space-y-2">
                <div className="flex items-center gap-3">
                  <RadioGroupItem value={ruleSet.id} id={ruleSet.id} />
                  <label
                    htmlFor={ruleSet.id}
                    onClick={(e) => {
                      e.preventDefault();
                      handleExpandRule(ruleSet.id);
                    }}
                    className="text-sm text-indigo-600 font-medium border-b-2 border-dotted border-indigo-400 hover:text-indigo-700 hover:border-indigo-500 transition-colors cursor-pointer"
                  >
                    {ruleSet.name}
                  </label>
                </div>
                {expandedRuleId === ruleSet.id && draftRuleConfig && draftRuleId === ruleSet.id && (
                  <InlineDirectiveBuilder
                    agentType={agentType}
                    config={draftRuleConfig}
                    onConfigChange={setDraftRuleConfig}
                    onSave={handleSaveDraft}
                    onCancel={handleCancelDraft}
                    attributeOptions={attributeOptions}
                    activityOptions={activityOptions}
                    isPhoenix={isPhoenix}
                  />
                )}
              </div>
            ))}
            {!isCreatingCustom && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-start text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 px-2"
                onClick={handleAddNewRuleSet}
              >
                <Plus className="h-4 w-4 mr-1.5" />
                Add a new rule set
              </Button>
            )}
          </div>

          {/* Inline Directive Builder for new custom */}
          {isCreatingCustom && draftRuleConfig && !expandedInRecommendation && (
            <InlineDirectiveBuilder
              agentType={agentType}
              config={draftRuleConfig}
              onConfigChange={setDraftRuleConfig}
              onSave={handleSaveDraft}
              onCancel={handleCancelDraft}
              attributeOptions={attributeOptions}
              activityOptions={activityOptions}
              isPhoenix={isPhoenix}
            />
          )}
        </div>
      </RadioGroup>

      {saveError && (
        <div className="p-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md">
          {saveError}
        </div>
      )}

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={isSaving}>
          Back
        </Button>
        <Button onClick={() => handleContinueWithSave()} disabled={!selectedValue || isSaving}>
          {isSaving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Saving...
            </>
          ) : (
            'Continue'
          )}
        </Button>
      </div>
    </div>
  );
};
