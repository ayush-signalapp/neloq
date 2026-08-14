/**
 * Data Types & Utilities for Home Screen and Findings Page
 *
 * Contains type definitions and formatting utilities used across
 * the inbox, findings, and agent summary components.
 */

import type { AgentId } from './agents';
import { formatCurrencyWithZero } from './currency';

// ============================================
// Type Definitions
// ============================================

/**
 * A single finding (deal or lead at risk/stalled)
 */
export interface Finding {
  id: string;
  entityType: 'deal' | 'lead';
  entityName: string;
  companyName: string;
  value: number;
  currency: string;
  signal: 'At Risk' | 'Stalled' | 'Resurface';
  signalCategory: string; // Pricing, Ghosting, Competitor, etc.
  explanation: string;
  ownerName: string;
  ownerInitials: string;
  ownerEmail: string;
  flaggedAt: string;
  daysInactive: number;
  team: string; // Which team owns this finding
  aiDescription: string; // AI-generated summary line
}

/**
 * Metrics for a single agent
 */
export interface AgentMetrics {
  totalFindings: number;
  atRiskCount: number;
  stalledCount: number;
  totalValue: number;
  currency: string;
}

/**
 * Top insight for summary panel
 */
export interface AgentInsight {
  text: string;
  priority: 'high' | 'medium' | 'low';
}

/**
 * Complete agent state for home screen
 */
export interface AgentState {
  agentId: AgentId;
  hasConfig?: boolean;
  status: 'LIVE' | 'Manual' | 'Disabled';
  runState?: 'idle' | 'pending' | 'running' | 'failed';
  lastRun: string;
  metrics: AgentMetrics;
  topInsight: AgentInsight;
  latestFindings: Finding[]; // 3-5 items for summary panel
}

/**
 * Global summary metrics for top tiles
 */
export interface GlobalMetrics {
  atRiskCount: number;
  atRiskValue: number;
  stalledCount: number;
  stalledValue: number;
  resurrectCount: number;
  resurrectValue: number;
  totalValue: number;
  currency: string;
}

// ============================================
// Formatting Utilities
// ============================================

/**
 * Format value in Lakhs (Indian numbering)
 */
export const formatValueInLakhs = (value: number): string => {
  return formatCurrencyWithZero(value, 'INR');
};
