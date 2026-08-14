import { ReactNode } from 'react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AgentId } from '@/lib/agents';

// Re-export AgentId for backward compatibility
export type { AgentId };

export interface AgentConfig {
  id: AgentId;
  name: string;
  subtitle?: string; // Functional subtitle (e.g., "Active Deal Guardian")
  icon: ReactNode;
  description: string;
  bulletPoints: string[];
  isEnabled: boolean;
  isManual?: boolean; // For resurrection agents - shows "Run manually" instead of toggle
}

interface OnboardingAgentCardProps {
  agent: AgentConfig;
  onToggle: (enabled: boolean) => void;
  onAdjust?: () => void;
  hasAlert?: boolean; // Show alert when keywords need configuration
  className?: string;
}

export const OnboardingAgentCard = ({
  agent,
  onToggle,
  onAdjust,
  hasAlert = false,
  className,
}: OnboardingAgentCardProps) => {
  const { id, name, subtitle, icon, description, bulletPoints, isEnabled, isManual } = agent;

  return (
    <div
      className={cn(
        'bg-background rounded-lg border border-border shadow-sm p-5 transition-all duration-200 flex flex-col h-full',
        isEnabled && !isManual && 'border-primary/30 bg-primary/5',
        className
      )}
    >
      {/* Header Row: Icon, Name, Toggle */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'w-10 h-10 rounded-full flex items-center justify-center overflow-hidden',
              !isEnabled && !isManual && 'opacity-70 grayscale'
            )}
          >
            {icon}
          </div>
          <div>
            <h3 className="text-base font-semibold text-foreground">{name}</h3>
            {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
          </div>
        </div>

        {isManual ? (
          <span className="text-xs font-medium text-muted-foreground bg-muted px-3 py-1 rounded-full">
            Manual
          </span>
        ) : (
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'text-xs font-medium',
                isEnabled ? 'text-primary' : 'text-muted-foreground'
              )}
            >
              {isEnabled ? 'ON' : 'OFF'}
            </span>
            <Switch checked={isEnabled} onCheckedChange={onToggle} aria-label={`Toggle ${name}`} />
          </div>
        )}
      </div>

      {/* Description + Bullet Points - grouped together */}
      <div className="mb-auto">
        <p className="text-sm text-muted-foreground mb-4">{description}</p>

        {bulletPoints.length > 0 && (
          <>
            <p className="text-sm font-medium text-foreground mb-3">
              I'll flag {id.includes('deal') ? 'deals' : 'leads'} that:
            </p>
            <ul className="space-y-2">
              {bulletPoints.map((point, index) => (
                <li key={index} className="flex items-baseline gap-2 text-sm text-muted-foreground">
                  <span className="text-primary text-xs">•</span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Manual agent note */}
      {isManual && (
        <p className="text-sm text-muted-foreground">
          Run manually from the dashboard when you're ready.
        </p>
      )}

      {/* Adjust Button */}
      {onAdjust && (
        <div className="flex justify-end mt-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={onAdjust}
            className={cn(
              'text-primary hover:text-primary hover:bg-primary/10',
              hasAlert && isEnabled && 'text-amber-600 hover:text-amber-600 hover:bg-amber-50'
            )}
          >
            {hasAlert && isEnabled && <AlertTriangle className="h-4 w-4 mr-1.5" />}
            Adjust
          </Button>
        </div>
      )}
    </div>
  );
};

export default OnboardingAgentCard;
