import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface MetricWithTooltipProps {
  label: string;
  tooltip: string;
  className?: string;
}

/**
 * Metric label with an info tooltip.
 * Used in table headers and expanded views to explain metric definitions.
 */
export function MetricWithTooltip({ label, tooltip, className }: MetricWithTooltipProps) {
  return (
    <div className={cn('flex items-center gap-1', className)}>
      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
        {label}
      </span>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">
            <p className="text-sm">{tooltip}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}

/**
 * Metric label for expanded view (larger, with value display).
 */
interface ExpandedMetricProps {
  label: string;
  tooltip: string;
  value: number;
  revenue?: number | null;
  colorClass?: string;
  formatRevenue?: (value: number) => string;
}

export function ExpandedMetric({
  label,
  tooltip,
  value,
  revenue,
  colorClass = 'text-slate-700',
  formatRevenue,
}: ExpandedMetricProps) {
  return (
    <div className="flex justify-between items-baseline py-1">
      <div className="flex items-center gap-1.5">
        <span className="text-sm text-muted-foreground">{label}</span>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="h-3.5 w-3.5 text-muted-foreground/60 cursor-help" />
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <p className="text-sm">{tooltip}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      <div className={cn('text-sm font-medium', colorClass)}>
        <span>{value}</span>
        {revenue != null && revenue > 0 && formatRevenue ? (
          <span className="text-xs text-muted-foreground ml-1">({formatRevenue(revenue)})</span>
        ) : null}
      </div>
    </div>
  );
}
