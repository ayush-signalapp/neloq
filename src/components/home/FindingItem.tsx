/**
 * FindingItem Component
 *
 * Displays a single finding row for the summary panel.
 * Compact layout showing entity name, value, signal, owner, and action.
 */

import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { Finding } from '@/lib/findings';
import { formatCurrencyWithZero } from '@/lib/currency';

interface FindingItemProps {
  finding: Finding;
  compact?: boolean; // For home screen summary panel
}

/**
 * Get badge styling based on signal type
 */
const getSignalBadgeStyle = (signal: Finding['signal']) => {
  switch (signal) {
    case 'At Risk':
      return 'bg-red-50 text-red-700 border-red-200 hover:bg-red-50';
    case 'Stalled':
      return 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-50';
    case 'Resurface':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-50';
    default:
      return 'bg-muted text-foreground border-border hover:bg-muted';
  }
};

/**
 * Get category badge styling
 */
const getCategoryBadgeStyle = (category: string) => {
  const styles: Record<string, string> = {
    Pricing: 'bg-purple-50 text-purple-700 border-purple-200',
    Competitor: 'bg-orange-50 text-orange-700 border-orange-200',
    Ghosting: 'bg-slate-50 text-slate-700 border-slate-200',
    Champion: 'bg-blue-50 text-blue-700 border-blue-200',
    Timeline: 'bg-yellow-50 text-yellow-700 border-yellow-200',
    Velocity: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    'Follow-up': 'bg-pink-50 text-pink-700 border-pink-200',
    Budget: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  };
  return styles[category] || 'bg-slate-50 text-slate-700 border-slate-200';
};

export const FindingItem = ({ finding, compact = false }: FindingItemProps) => {
  return (
    <div className="flex items-center gap-3 py-3 px-4 bg-background rounded-lg border border-border hover:bg-muted/50 transition-colors">
      {/* Entity name and company */}
      <div className="flex-1 min-w-0">
        <Tooltip>
          <TooltipTrigger asChild>
            <p className="font-medium text-foreground truncate cursor-help">{finding.entityName}</p>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs">
            <p className="text-sm">{finding.explanation}</p>
          </TooltipContent>
        </Tooltip>
        <p className="text-xs text-muted-foreground truncate">{finding.companyName}</p>
      </div>

      {/* Value */}
      <div className="text-sm font-semibold text-foreground whitespace-nowrap">
        {formatCurrencyWithZero(finding.value, finding.currency)}
      </div>

      {/* Signal badge */}
      <Badge
        variant="outline"
        className={cn('text-xs whitespace-nowrap', getSignalBadgeStyle(finding.signal))}
      >
        {finding.signal}
      </Badge>

      {/* Category badge(s) - hide in compact mode */}
      {!compact && (
        <div className="flex flex-wrap gap-1">
          {finding.signalCategory.split(', ').map((category) => (
            <Badge
              key={category}
              variant="outline"
              className={cn('text-xs whitespace-nowrap', getCategoryBadgeStyle(category))}
            >
              {category}
            </Badge>
          ))}
        </div>
      )}

      {/* Owner avatar */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Avatar className="h-7 w-7 cursor-help flex-shrink-0">
            <AvatarFallback className="text-xs bg-muted text-muted-foreground">
              {finding.ownerInitials}
            </AvatarFallback>
          </Avatar>
        </TooltipTrigger>
        <TooltipContent side="top">
          <p className="text-sm">{finding.ownerName}</p>
        </TooltipContent>
      </Tooltip>

      {/* Action button - Open in CRM */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-primary flex-shrink-0"
          >
            <ExternalLink className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top">
          <p className="text-sm">Open in CRM</p>
        </TooltipContent>
      </Tooltip>
    </div>
  );
};
