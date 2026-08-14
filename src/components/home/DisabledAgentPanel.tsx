/**
 * DisabledAgentPanel Component
 *
 * Shown in the right panel when a disabled agent (Atlas or Iris) is selected.
 * Provides clear messaging about the paused state and a direct CTA to re-enable.
 *
 * Re-enable flow:
 * 1. User clicks "Enable {Name}"
 * 2. Button shows spinner + "Enabling {Name}..."
 * 3. API call to PUT /api/settings/agents
 * 4. On success: intermediate "activating" state with pulsing dot
 * 5. Toast confirmation
 * 6. Parent re-fetches agent states on next poll
 */

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { toast } from 'sonner';
import { fetchWithAuth } from '@/lib/api';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import { cn } from '@/lib/utils';

// Import agent avatars
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';

const AGENT_AVATARS: Record<string, string> = {
  'deal-guardian': atlasAvatar,
  'lead-monitor': irisAvatar,
};

// Agent-specific disabled copy
const DISABLED_COPY: Record<string, string> = {
  'deal-guardian':
    'Your active deals are not being monitored for competitor mentions, pricing risks, or stalled activity.',
  'lead-monitor':
    'Your active leads are not being monitored for engagement drops, intent signals, or declining activity.',
};

// Agent-specific toast messages
const ENABLED_TOAST: Record<string, string> = {
  'deal-guardian': 'Atlas is now monitoring your deals',
  'lead-monitor': 'Iris is now monitoring your leads',
};

type PanelState = 'disabled' | 'enabling' | 'activating';

interface DisabledAgentPanelProps {
  agentId: AgentId;
  onEnabled?: () => void;
}

export const DisabledAgentPanel = ({ agentId, onEnabled }: DisabledAgentPanelProps) => {
  const [state, setState] = useState<PanelState>('disabled');
  const metadata = AGENT_METADATA[agentId];

  const handleEnable = async () => {
    setState('enabling');

    try {
      // Build the enable payload — we only toggle the specific agent
      const payload: Record<string, unknown> = {};
      if (agentId === 'deal-guardian') {
        payload.deal_guardian_enabled = true;
      } else if (agentId === 'lead-monitor') {
        payload.lead_monitor_enabled = true;
      }

      const response = await fetchWithAuth('/api/settings/agents', {
        method: 'PUT',
        body: JSON.stringify({ agents: payload }),
      });

      if (!response.ok) {
        throw new Error(`Failed to enable agent (${response.status})`);
      }

      // Show activating state
      setState('activating');
      toast.success(ENABLED_TOAST[agentId] || `${metadata.name} is now active`);
      onEnabled?.();
    } catch (error) {
      console.error(`[DisabledAgentPanel] Failed to enable ${agentId}:`, error);
      toast.error(`Failed to enable ${metadata.name}. Please try again.`);
      setState('disabled');
    }
  };

  // Activating state — shows pulsing indicator while waiting for next poll
  if (state === 'activating') {
    return (
      <Card className="h-full flex flex-col items-center justify-center bg-white border border-border">
        <div className="text-center max-w-sm">
          {/* Pulsing indicator */}
          <div className="flex items-center justify-center mb-6">
            <span className="relative flex h-4 w-4">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-4 w-4 bg-emerald-500" />
            </span>
          </div>

          <h3 className="text-lg font-semibold text-foreground">{metadata.name} is now active.</h3>
          <p className="text-sm text-muted-foreground mt-2">
            We'll notify you when the first insights are ready.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <Card className="h-full flex flex-col items-center justify-center bg-white border border-border">
      <div className="text-center max-w-sm">
        {/* Agent Avatar - Hero size, desaturated */}
        <div className="flex items-center justify-center mb-6">
          <img
            src={AGENT_AVATARS[agentId]}
            alt={metadata.name}
            className="w-16 h-16 rounded-full object-cover opacity-40 grayscale"
          />
        </div>

        {/* Heading */}
        <h3 className="text-lg font-semibold text-foreground">
          {metadata.name} is currently paused.
        </h3>

        {/* Description */}
        <p className="text-sm text-muted-foreground mt-2">{DISABLED_COPY[agentId]}</p>

        {/* Enable CTA */}
        <Button
          variant="default"
          className="mt-6"
          onClick={handleEnable}
          disabled={state === 'enabling'}
        >
          {state === 'enabling' ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Enabling {metadata.name}...
            </>
          ) : (
            `Enable ${metadata.name}`
          )}
        </Button>

        {/* Helper text */}
        <p className="text-xs text-[#A8A29E] mt-4">
          You can also enable {metadata.name} from Settings &gt; Agents.
        </p>
      </div>
    </Card>
  );
};
