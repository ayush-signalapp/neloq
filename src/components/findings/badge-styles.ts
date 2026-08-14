/**
 * Badge Style Helpers for Findings
 *
 * Shared badge styling and display formatting for signal, outcome, and category badges.
 * Used by Findings.tsx table rendering and column-definitions.tsx.
 */

// ─── Signal Badge ─────────────────────────────────────────────────────

export const getSignalBadgeStyle = (signal: string) => {
  const s = signal?.toLowerCase();
  if (s === 'at_risk' || s === 'at risk') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  if (s === 'stalled') {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (s === 'resurface' || s === 'opportunity') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (s === 'not_flagged') {
    return 'bg-slate-50 text-slate-500 border-slate-200';
  }
  return 'bg-slate-50 text-slate-700 border-slate-200';
};

export const formatSignalDisplay = (signal: string): string => {
  const s = signal?.toLowerCase();
  if (s === 'at_risk') return 'At Risk';
  if (s === 'stalled') return 'Stalled';
  if (s === 'resurface' || s === 'opportunity') return 'Opportunity';
  if (s === 'not_flagged') return 'Not Flagged';
  return signal || 'Unknown';
};

// ─── Category Badge ───────────────────────────────────────────────────

export const getCategoryBadgeStyle = () => {
  return 'bg-slate-100 text-slate-700 border-slate-200';
};

// ─── Outcome Badge ────────────────────────────────────────────────────

export const getOutcomeBadgeStyle = (outcome: string) => {
  switch (outcome) {
    case 'won':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'reopened':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'progressed':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'engaged':
      return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    case 'dismissed':
      return 'bg-slate-50 text-slate-400 border-slate-200';
    case 'no_activity':
      return 'bg-red-50 text-red-600 border-red-200';
    case 'still_flagged':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    default:
      return 'bg-slate-50 text-slate-500 border-slate-200';
  }
};

export const formatOutcomeDisplay = (outcome: string): string => {
  switch (outcome) {
    case 'won':
      return 'Won';
    case 'progressed':
      return 'Progressed';
    case 'engaged':
      return 'Engaged';
    case 'reopened':
      return 'Reopened';
    case 'dismissed':
      return 'Dismissed';
    case 'no_activity':
      return 'No Change';
    case 'still_flagged':
      return 'Pending';
    default:
      return 'Pending';
  }
};
