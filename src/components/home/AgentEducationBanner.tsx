/**
 * AgentEducationBanner Component
 *
 * Always-visible education banner that helps users understand what each
 * agent does. Shown at the top of the AgentSummaryPanel (for all agents)
 * and inside the ResurrectionSideView (for Phoenix/Ember).
 *
 * Three visual modes:
 * - Inline (default): Compact banner inside the summary panel
 * - Persistent: Larger card used as empty-state content when no runs exist
 * - With action: Embeds a CTA button inside the banner (used by resurrection header)
 */

import type { ReactNode } from 'react';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import { cn } from '@/lib/utils';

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

// Agent-specific education copy
const EDUCATION_COPY: Record<AgentId, string> = {
  'deal-guardian':
    'Atlas monitors your active deals daily. It watches for competitor mentions, pricing risk, and stalled conversations so you can act before deals slip.',
  'lead-monitor':
    'Iris monitors your active leads daily. It flags engagement drops, intent signals, and leads going cold so your team can follow up at the right time.',
  'deal-resurrection':
    "Phoenix mines deals you've closed-lost or gone dark on. It looks for new signals like a champion changing roles, a competitor losing ground, or budget cycles resetting, and surfaces the ones worth reviving.",
  'lead-resurrection':
    'Ember resurfaces leads that went cold. It looks for re-engagement signals like website revisits, company growth, and role changes to find the contacts worth reaching out to again.',
};

// CTA text for empty-state resurrection agents
const RESURRECTION_CTA: Record<string, string> = {
  'deal-resurrection':
    'Trigger your first run to find opportunities hiding in your closed pipeline.',
  'lead-resurrection': 'Trigger your first run to find leads worth a second look.',
};

// Agent background colors from design system deep calm palette
const AGENT_BG_COLORS: Record<AgentId, string> = {
  'deal-guardian': 'bg-[#475569]/10', // Slate
  'lead-monitor': 'bg-[#0D7377]/10', // Ocean
  'deal-resurrection': 'bg-[#5B6B4F]/10', // Sage
  'lead-resurrection': 'bg-[#86198F]/10', // Berry
};

interface AgentEducationBannerProps {
  agentId: AgentId;
  /** If true, uses larger empty-state styling with CTA text */
  persistent?: boolean;
  /** Optional action element (e.g. trigger button) embedded inside the banner */
  action?: ReactNode;
  /** Additional CSS class */
  className?: string;
}

export const AgentEducationBanner = ({
  agentId,
  persistent = false,
  action,
  className,
}: AgentEducationBannerProps) => {
  const metadata = AGENT_METADATA[agentId];
  const isResurrection = agentId === 'deal-resurrection' || agentId === 'lead-resurrection';
  const ctaText = isResurrection ? RESURRECTION_CTA[agentId] : null;

  return (
    <div
      className={cn(
        'rounded-lg',
        persistent
          ? 'bg-white border border-slate-200 p-6'
          : action
            ? 'bg-slate-50 border border-slate-200 py-5 px-5 mb-6'
            : 'bg-slate-50 border border-slate-200 p-4 mb-6',
        className
      )}
    >
      <div className="flex items-start gap-3">
        {/* Agent Avatar */}
        <div
          className={cn(
            'flex-shrink-0 rounded-full flex items-center justify-center',
            persistent ? 'w-10 h-10' : 'w-8 h-8',
            AGENT_BG_COLORS[agentId]
          )}
        >
          <img
            src={AGENT_AVATARS[agentId]}
            alt={metadata.name}
            className={cn('rounded-full object-cover', persistent ? 'w-8 h-8' : 'w-6 h-6')}
          />
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <p className="text-sm text-slate-700 leading-relaxed">{EDUCATION_COPY[agentId]}</p>

          {/* CTA for resurrection empty states */}
          {persistent && ctaText && <p className="text-sm text-slate-500 mt-4">{ctaText}</p>}

          {/* Embedded action (e.g. trigger button) */}
          {action && <div className="mt-4 flex justify-end">{action}</div>}
        </div>
      </div>
    </div>
  );
};
