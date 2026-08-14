import { useState } from 'react';
import { ChevronDown, ChevronUp, UserX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ActiveLeadLogicCard } from '@/components/config-cards';
import { CrmAttribute } from '@/types/crm-attributes';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import {
  EXCLUDE_UNASSIGNED_FILTER,
  hasExcludeUnassignedFilter,
  withoutExcludeUnassignedFilter,
} from '@/lib/operators/exclusion-filters';

interface LeadScope {
  active_statuses?: string[];
  date_filters?: Array<{ property: string; duration_days: number }>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custom_filters?: Array<{ field: string; operator: string; value: any }>;
}

interface InlineLeadScopeProps {
  leadScope: LeadScope | null;
  attributes: CrmAttribute[];
  onScopeChange: (scope: LeadScope) => void;
  agentName?: string;
}

export const InlineLeadScope = ({
  leadScope,
  attributes,
  onScopeChange,
  agentName = 'Iris',
}: InlineLeadScopeProps) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const excludeUnassigned = hasExcludeUnassignedFilter(leadScope?.custom_filters);

  const toggleExcludeUnassigned = (enabled: boolean) => {
    const current = leadScope || { active_statuses: [], date_filters: [], custom_filters: [] };
    const filtersWithout = withoutExcludeUnassignedFilter(current.custom_filters);

    onScopeChange({
      ...current,
      custom_filters: enabled
        ? ([...filtersWithout, EXCLUDE_UNASSIGNED_FILTER] as typeof filtersWithout)
        : filtersWithout,
    });
  };

  // Pass scope to ActiveLeadLogicCard without the system-managed filter
  const scopeForCard = leadScope
    ? {
        ...leadScope,
        custom_filters: withoutExcludeUnassignedFilter(leadScope.custom_filters),
      }
    : leadScope;

  return (
    <div className="space-y-3">
      {/* Natural language header */}
      <p className="text-sm text-foreground">
        {agentName} will monitor leads matching your configured filters.
      </p>

      {/* Edit Lead Filters button with inline popover */}
      <Popover open={isExpanded} onOpenChange={setIsExpanded}>
        <PopoverTrigger asChild>
          <button
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all border',
              isExpanded
                ? 'bg-blue-50 text-blue-600 border-blue-200 ring-2 ring-blue-200'
                : 'bg-background text-muted-foreground border-border hover:bg-muted/50 hover:text-foreground'
            )}
          >
            Edit Lead Filters
            {isExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[720px] max-w-[95vw] p-4"
          align="start"
          side="bottom"
          sideOffset={4}
        >
          <p className="text-sm font-medium text-muted-foreground mb-3">
            Filter criteria for active leads
          </p>
          <ActiveLeadLogicCard
            compact
            showSaveButton={false}
            attributes={attributes}
            currentScope={scopeForCard}
            onScopeChange={(newScope) => {
              // Re-inject the exclude-unassigned filter if it was enabled
              if (excludeUnassigned) {
                onScopeChange({
                  ...newScope,
                  custom_filters: [
                    ...withoutExcludeUnassignedFilter(newScope.custom_filters),
                    EXCLUDE_UNASSIGNED_FILTER as (typeof newScope.custom_filters)[number],
                  ],
                });
              } else {
                onScopeChange(newScope);
              }
            }}
          />
          <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border">
            <Switch checked={excludeUnassigned} onCheckedChange={toggleExcludeUnassigned} />
            <UserX className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm text-foreground">Skip unassigned leads</span>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
};

export default InlineLeadScope;
