/**
 * Column Definitions for Findings Table
 *
 * Each standard column is extracted from the hardcoded JSX in Findings.tsx.
 * Custom columns are generated dynamically from crm_attributes.
 */

import { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { ThumbsDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatCurrencyWithZero } from '@/lib/currency';
import type { Finding } from '@/hooks/queries/useFindingsList';
import type { CustomFilterField } from '@/hooks/queries/useCustomFilterFields';
import type { FilterFieldType } from '../../../api/_lib/findings/filter-types';
import {
  getSignalBadgeStyle,
  formatSignalDisplay,
  getOutcomeBadgeStyle,
  formatOutcomeDisplay,
  getCategoryBadgeStyle,
} from './badge-styles';
import hubspotLogo from '@/assets/hubspot-logo.svg';

// ─── Types ────────────────────────────────────────────────────────────

export type RenderContext = {
  agentType: string;
  currency: string;
  selectAllMode: boolean;
  selectedItems: Set<string>;
  dismissingIds: Set<string>;
  dismissedIds: Set<string>;
  onSelectItem: (id: string, checked: boolean) => void;
  onDismiss: (id: string) => void;
  allOnPageSelected: boolean;
  someOnPageSelected: boolean;
  onSelectAllOnPage: (checked: boolean) => void;
};

export type ColumnDefinition = {
  key: string;
  label: string;
  width?: string;
  minWidth?: number;
  hideable: boolean;
  removable: boolean;
  renderHeader: (agentType: string, ctx: RenderContext) => ReactNode;
  renderCell: (finding: Finding, ctx: RenderContext) => ReactNode;
};

// ─── Standard Columns ─────────────────────────────────────────────────

export const STANDARD_COLUMNS: ColumnDefinition[] = [
  // 1. Checkbox (selection)
  {
    key: 'selection',
    label: '',
    width: 'w-12',
    hideable: false,
    removable: false,
    renderHeader: (_agentType, ctx) => (
      <Checkbox
        checked={ctx.allOnPageSelected}
        onCheckedChange={ctx.onSelectAllOnPage}
        aria-label="Select all on this page"
        ref={(el) => {
          if (el) {
            (el as HTMLButtonElement & { indeterminate?: boolean }).indeterminate =
              ctx.someOnPageSelected;
          }
        }}
      />
    ),
    renderCell: (finding, ctx) => (
      <Checkbox
        checked={ctx.selectAllMode || ctx.selectedItems.has(finding.id)}
        onCheckedChange={(checked) => ctx.onSelectItem(finding.id, checked as boolean)}
        aria-label={`Select ${finding.entityName}`}
      />
    ),
  },

  // 2. Entity Name (Deal/Lead)
  {
    key: 'entity_name',
    label: 'Name',
    minWidth: 200,
    hideable: true,
    removable: false,
    renderHeader: (agentType) => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
        {agentType.includes('lead') ? 'Lead' : 'Deal'}
      </span>
    ),
    renderCell: (finding) => (
      <div>
        <p className="font-medium text-slate-900 text-sm">{finding.entityName}</p>
        <p className="text-xs text-muted-foreground">{finding.companyName}</p>
      </div>
    ),
  },

  // 3. Value
  {
    key: 'value',
    label: 'Value',
    minWidth: 100,
    hideable: true,
    removable: false,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Value</span>
    ),
    renderCell: (finding, ctx) => (
      <span className="text-sm font-semibold text-slate-700">
        {finding.signal === 'not_flagged' ? (
          <span className="text-slate-400 font-normal">--</span>
        ) : (
          formatCurrencyWithZero(finding.value, ctx.currency)
        )}
      </span>
    ),
  },

  // 4. Signal
  {
    key: 'signal',
    label: 'Signal',
    minWidth: 90,
    hideable: true,
    removable: false,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Signal</span>
    ),
    renderCell: (finding) => (
      <Badge
        variant="outline"
        className={cn('text-xs font-medium whitespace-nowrap', getSignalBadgeStyle(finding.signal))}
      >
        {formatSignalDisplay(finding.signal)}
      </Badge>
    ),
  },

  // 5. Outcome
  {
    key: 'outcome',
    label: 'Outcome',
    minWidth: 100,
    hideable: true,
    removable: false,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Outcome</span>
    ),
    renderCell: (finding) =>
      finding.signal === 'not_flagged' ? (
        <span className="text-xs text-slate-400">N/A</span>
      ) : (
        <Badge
          variant="outline"
          className={cn(
            'text-xs font-medium whitespace-nowrap',
            getOutcomeBadgeStyle(finding.outcome)
          )}
        >
          {formatOutcomeDisplay(finding.outcome)}
        </Badge>
      ),
  },

  // 6. Reason (Category + Explanation)
  {
    key: 'reason',
    label: 'Reason',
    minWidth: 380,
    hideable: true,
    removable: false,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Reason</span>
    ),
    renderCell: (finding) => (
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap gap-1">
          {finding.signalCategory.split(', ').map((category) => (
            <span
              key={category}
              className={cn(
                'text-[10px] font-medium px-2 py-0.5 rounded-full border w-fit whitespace-nowrap',
                getCategoryBadgeStyle()
              )}
            >
              {category}
            </span>
          ))}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <p className="text-sm text-slate-600 leading-snug line-clamp-2 cursor-default">
              {finding.explanation}
            </p>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-sm whitespace-normal text-sm">
            <p>{finding.explanation}</p>
          </TooltipContent>
        </Tooltip>
      </div>
    ),
  },

  // 7. Owner
  {
    key: 'owner',
    label: 'Owner',
    width: 'w-16',
    hideable: true,
    removable: false,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">Owner</span>
    ),
    renderCell: (finding) => (
      <Tooltip>
        <TooltipTrigger asChild>
          <div>
            <Avatar className="h-7 w-7">
              <AvatarFallback className="bg-slate-100 text-slate-600 text-xs font-medium">
                {finding.ownerInitials}
              </AvatarFallback>
            </Avatar>
          </div>
        </TooltipTrigger>
        <TooltipContent>
          <p>{finding.ownerName}</p>
        </TooltipContent>
      </Tooltip>
    ),
  },

  // 8. Actions (HubSpot link + Dismiss)
  {
    key: 'actions',
    label: '',
    width: 'w-20',
    hideable: false,
    removable: false,
    renderHeader: () => <span />,
    renderCell: (finding, ctx) => (
      <div className="flex items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            {finding.crmRecordUrl ? (
              <a
                href={finding.crmRecordUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center h-7 w-7 rounded-md grayscale opacity-40 hover:grayscale-0 hover:opacity-100 hover:bg-slate-100 transition-all duration-200"
              >
                <img src={hubspotLogo} alt="HubSpot" className="h-4 w-4" />
              </a>
            ) : (
              <span className="flex items-center justify-center h-7 w-7 rounded-md opacity-20 cursor-not-allowed">
                <img src={hubspotLogo} alt="HubSpot" className="h-4 w-4 grayscale" />
              </span>
            )}
          </TooltipTrigger>
          <TooltipContent>
            <p>{finding.crmRecordUrl ? 'View in HubSpot' : 'No CRM link available'}</p>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => ctx.onDismiss(finding.id)}
              disabled={ctx.dismissingIds.has(finding.id) || ctx.dismissedIds.has(finding.id)}
              className={cn(
                'flex items-center justify-center h-7 w-7 rounded-md transition-all duration-200',
                ctx.dismissedIds.has(finding.id)
                  ? 'text-slate-400 cursor-default'
                  : 'text-slate-300 hover:text-red-500 hover:bg-red-50 cursor-pointer'
              )}
            >
              <ThumbsDown className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{ctx.dismissedIds.has(finding.id) ? 'Feedback recorded' : 'Not relevant'}</p>
          </TooltipContent>
        </Tooltip>
      </div>
    ),
  },
];

// ─── Native Addable Column Definitions ───────────────────────────────
// These represent deal/lead DB columns that aren't in STANDARD_COLUMNS
// but can be added by the user. They flow through createCustomColumn
// (same rendering path as HubSpot custom fields) because the backend
// injects them into customProperties with a 'native.' prefix.

export type NativeColumnDef = {
  key: string; // 'native.deal.stage' — used as customProperties lookup key
  label: string; // 'Deal Stage'
  type: 'text' | 'number' | 'date' | 'enum' | 'boolean';
  entityType: 'deal' | 'lead';
  section: string; // grouping label in the picker (e.g. 'Deal', 'Lead')
  minWidth: number;
};

export const NATIVE_DEAL_COLUMNS: NativeColumnDef[] = [
  {
    key: 'native.deal.stage',
    label: 'Deal Stage',
    type: 'enum',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.pipeline',
    label: 'Pipeline',
    type: 'enum',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.close_date',
    label: 'Close Date',
    type: 'date',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.created_at',
    label: 'Deal Created',
    type: 'date',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.stage_changed_at',
    label: 'Stage Changed',
    type: 'date',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.last_activity_at',
    label: 'Last Activity',
    type: 'date',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.next_task_at',
    label: 'Next Task',
    type: 'date',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 120,
  },
  {
    key: 'native.deal.close_date_push_count',
    label: 'Close Date Pushes',
    type: 'number',
    entityType: 'deal',
    section: 'Deal',
    minWidth: 80,
  },
];

export const NATIVE_LEAD_COLUMNS: NativeColumnDef[] = [
  {
    key: 'native.lead.email',
    label: 'Email',
    type: 'text',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 180,
  },
  {
    key: 'native.lead.phone',
    label: 'Phone',
    type: 'text',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 130,
  },
  {
    key: 'native.lead.status',
    label: 'Lead Status',
    type: 'enum',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 110,
  },
  {
    key: 'native.lead.lifecyclestage',
    label: 'Lifecycle Stage',
    type: 'enum',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 120,
  },
  {
    key: 'native.lead.source',
    label: 'Source',
    type: 'text',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 110,
  },
  {
    key: 'native.lead.company_name',
    label: 'Company',
    type: 'text',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 140,
  },
  {
    key: 'native.lead.created_at',
    label: 'Lead Created',
    type: 'date',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 120,
  },
  {
    key: 'native.lead.assigned_at',
    label: 'Assigned Date',
    type: 'date',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 120,
  },
  {
    key: 'native.lead.last_activity_at',
    label: 'Last Activity',
    type: 'date',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 120,
  },
  {
    key: 'native.lead.next_task_at',
    label: 'Next Task',
    type: 'date',
    entityType: 'lead',
    section: 'Lead',
    minWidth: 120,
  },
];

/** Convert a NativeColumnDef to the shape createCustomColumn expects.
 *  Accepts optional options for enum label resolution (e.g. from useCrmFilterOptions). */
export function nativeToCustomField(
  n: NativeColumnDef,
  options?: Array<{ label: string; value: string }> | null
): CustomFilterField {
  return {
    key: n.key,
    attribute_schema_key: n.key,
    label: n.label,
    description: null,
    group: (n.entityType === 'deal'
      ? 'Deal Custom Fields'
      : 'Lead Custom Fields') as CustomFilterField['group'],
    type: n.type as FilterFieldType,
    entity_type: n.entityType,
    options: options ?? null,
  };
}

// ─── Owner Addable Columns ───────────────────────────────────────────
// These read from top-level Finding fields (not customProperties), so
// they have inline renderers. Available under the "Owner" section in
// the Add Column picker.

export type OwnerColumnDef = {
  key: string;
  label: string;
  section: 'Owner';
  minWidth: number;
  renderCell: (finding: Finding) => ReactNode;
};

export const OWNER_ADDABLE_COLUMNS: OwnerColumnDef[] = [
  {
    key: 'owner_name',
    label: 'Owner Name',
    section: 'Owner',
    minWidth: 140,
    renderCell: (finding) => (
      <span className="text-sm text-slate-600 truncate max-w-[140px] block">
        {finding.ownerName || '--'}
      </span>
    ),
  },
  {
    key: 'owner_initials',
    label: 'Owner Initials',
    section: 'Owner',
    minWidth: 70,
    renderCell: (finding) => (
      <span className="text-sm font-medium text-slate-600">{finding.ownerInitials || '--'}</span>
    ),
  },
  {
    key: 'owner_team',
    label: 'Team',
    section: 'Owner',
    minWidth: 120,
    renderCell: (finding) => (
      <span className="text-sm text-slate-600 truncate max-w-[120px] block">
        {finding.teamName || '--'}
      </span>
    ),
  },
];

export function createOwnerColumn(def: OwnerColumnDef): ColumnDefinition {
  return {
    key: def.key,
    label: def.label,
    minWidth: def.minWidth,
    hideable: true,
    removable: true,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider truncate max-w-[120px]">
        {def.label}
      </span>
    ),
    renderCell: def.renderCell,
  };
}

// ─── Custom Column Factory ────────────────────────────────────────────

export function createCustomColumn(field: CustomFilterField): ColumnDefinition {
  // Build a value→label lookup for enum fields so we display human-readable
  // labels instead of internal IDs (e.g. "Decision Maker Bought-In" vs "decisionmakerboughtin").
  const labelMap: Map<string, string> | null =
    field.type === 'enum' && field.options?.length
      ? new Map(field.options.map((o) => [o.value, o.label]))
      : null;

  return {
    key: field.key,
    label: field.label,
    minWidth: field.type === 'date' ? 120 : field.type === 'number' ? 80 : 130,
    hideable: true,
    removable: true,
    renderHeader: () => (
      <span className="text-xs font-medium text-slate-500 uppercase tracking-wider truncate max-w-[120px]">
        {field.label}
      </span>
    ),
    renderCell: (finding) => {
      const raw = finding.customProperties?.[field.attribute_schema_key];
      if (raw == null) return <span className="text-slate-400 text-sm">--</span>;

      switch (field.type) {
        case 'number':
          return (
            <span className="text-sm tabular-nums text-slate-700">
              {typeof raw === 'number' ? raw.toLocaleString() : String(raw)}
            </span>
          );
        case 'date':
          return (
            <span className="text-sm text-slate-600">
              {new Date(String(raw)).toLocaleDateString()}
            </span>
          );
        case 'boolean':
          return <span className="text-sm text-slate-600">{raw ? '\u2713' : '\u2717'}</span>;
        default: {
          const display = labelMap?.get(String(raw)) ?? String(raw);
          return (
            <span className="text-sm text-slate-600 truncate max-w-[150px] block">{display}</span>
          );
        }
      }
    },
  };
}
