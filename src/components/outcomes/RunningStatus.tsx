import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface RunningStatusProps {
  progress: number;
  analyzedCount: number;
  entityType: 'deals' | 'leads';
  startedAgo?: string;
  className?: string;
}

export function RunningStatus({
  progress,
  analyzedCount,
  entityType,
  startedAgo = '2 min ago',
  className,
}: RunningStatusProps) {
  return (
    <div className={cn('space-y-1', className)}>
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-full bg-blue-100 text-blue-700 border border-blue-200">
        <Loader2 className="w-3 h-3 animate-spin" />
        RUNNING
      </span>
      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-blue-500 transition-all duration-500"
          style={{ width: `${progress}%` }}
        />
      </div>
      <p className="text-xs text-slate-500">
        Started {startedAgo} • Analyzing {analyzedCount} {entityType}
      </p>
    </div>
  );
}
