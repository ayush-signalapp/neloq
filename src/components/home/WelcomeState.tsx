/**
 * WelcomeState Component
 *
 * Full-page welcome experience shown after onboarding while agents
 * run their first analysis (~1 hour). Replaces the agent grid + summary
 * panel until first real data arrives.
 *
 * Features:
 * - Personalized greeting with user's first name
 * - 4 agent mini-cards showing analysis/preparation status
 * - Rotating activity text that cycles every 4 seconds
 * - Email notification promise
 *
 * Design: Uses neloq design system deep calm agent palette, Plus Jakarta Sans,
 * warm charcoal neutrals, and restrained motion.
 */

import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import { Mail } from 'lucide-react';

// Import agent avatars
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

const AGENT_AVATARS: Record<AgentId, string> = {
  'deal-guardian': atlasAvatar,
  'lead-monitor': irisAvatar,
  'deal-resurrection': phoenixAvatar,
  'lead-resurrection': emberAvatar,
};

// Agent colors from the deep calm palette (design system)
const AGENT_BORDER_COLORS: Record<AgentId, string> = {
  'deal-guardian': 'border-t-[#475569]', // Slate
  'lead-monitor': 'border-t-[#0D7377]', // Ocean
  'deal-resurrection': 'border-t-[#5B6B4F]', // Sage
  'lead-resurrection': 'border-t-[#86198F]', // Berry
};

// Status text per agent for the mini-cards
const AGENT_STATUS: Record<AgentId, { text: string; isActive: boolean }> = {
  'deal-guardian': { text: 'Analyzing deals...', isActive: true },
  'lead-monitor': { text: 'Scanning leads...', isActive: true },
  'deal-resurrection': { text: 'Preparing snapshots', isActive: false },
  'lead-resurrection': { text: 'Preparing snapshots', isActive: false },
};

// Rotating activity messages (cycles every 4s)
const ACTIVITY_MESSAGES = [
  'Atlas is scanning deal conversations for competitor mentions...',
  'Iris is analyzing lead engagement patterns across your pipeline...',
  'Atlas is checking for pricing objections in active negotiations...',
  'Iris is flagging leads with declining activity...',
];

// Agent card order (matches AgentGrid order)
const AGENT_ORDER: AgentId[] = [
  'deal-guardian',
  'lead-monitor',
  'deal-resurrection',
  'lead-resurrection',
];

export const WelcomeState = () => {
  const { user } = useAuth();
  const [activityIndex, setActivityIndex] = useState(0);
  const [isFading, setIsFading] = useState(false);

  // Extract first name from user metadata or email
  const firstName = (() => {
    const fullName = user?.user_metadata?.full_name || user?.user_metadata?.name;
    if (fullName) return fullName.split(' ')[0];
    const email = user?.email;
    if (email) return email.split('@')[0];
    return 'there';
  })();

  const userEmail = user?.email || '';

  // Rotate activity messages every 4 seconds with fade transition
  useEffect(() => {
    const interval = setInterval(() => {
      setIsFading(true);
      setTimeout(() => {
        setActivityIndex((prev) => (prev + 1) % ACTIVITY_MESSAGES.length);
        setIsFading(false);
      }, 300); // Match the fade-out duration
    }, 4000);

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="h-full flex flex-col bg-white rounded-xl border border-border shadow-sm p-12 animate-cascade-in">
      {/* Top content — vertically centered via flex spacers */}
      <div className="flex-1 flex flex-col justify-center max-w-3xl mx-auto w-full">
        {/* Greeting */}
        <h1 className="text-4xl font-bold text-foreground tracking-tight">
          Welcome to your Inbox, {firstName}.
        </h1>
        <p className="text-lg text-muted-foreground mt-4">
          Your agents are running their first analysis. This typically takes a few hours.
        </p>

        {/* Agent Mini-Cards */}
        <div className="grid grid-cols-4 gap-5 mt-12">
          {AGENT_ORDER.map((agentId, index) => {
            const meta = AGENT_METADATA[agentId];
            const status = AGENT_STATUS[agentId];
            return (
              <div
                key={agentId}
                className={cn(
                  'p-5 rounded-lg border border-border border-t-2 flex flex-col items-center gap-3.5 animate-cascade-in',
                  AGENT_BORDER_COLORS[agentId]
                )}
                style={{ animationDelay: `${index * 80}ms` }}
              >
                <img
                  src={AGENT_AVATARS[agentId]}
                  alt={meta.name}
                  className="w-14 h-14 rounded-full object-cover"
                />
                <span className="text-base font-medium text-foreground">{meta.name}</span>
                <div className="flex items-center gap-1.5">
                  {status.isActive ? (
                    <span className="relative flex h-2 w-2 flex-shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                    </span>
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-muted-foreground flex-shrink-0" />
                  )}
                  <span className="text-sm text-muted-foreground leading-tight text-center">
                    {status.text}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Rotating Activity Text */}
        <div className="mt-12 min-h-[28px] flex items-center justify-center">
          <p
            className={cn(
              'text-base text-muted-foreground text-center transition-opacity duration-300 ease-out',
              isFading ? 'opacity-0' : 'opacity-100'
            )}
          >
            {ACTIVITY_MESSAGES[activityIndex]}
          </p>
        </div>
      </div>

      {/* Bottom — pinned to bottom of the card */}
      <div className="border-t border-border pt-6 max-w-3xl mx-auto w-full">
        {/* Email notification line */}
        <div className="flex items-center justify-center gap-2">
          <Mail className="h-4 w-4 text-muted-foreground" />
          <p className="text-sm text-[#A8A29E]">
            We'll notify you on{' '}
            <span className="font-medium text-muted-foreground">{userEmail}</span> when your first
            insights are ready.
          </p>
        </div>
      </div>
    </div>
  );
};
