/**
 * Tests for Outcome Detection Logic
 *
 * Tests the core outcome determination logic imported from detect-outcome.ts.
 *
 * Key behaviors tested:
 * 1. Deal outcome priority: won > progressed > dismissed > no_activity > engaged > still_flagged
 * 2. Lead outcome with lifecyclestage-based "won" detection + safety guard
 * 3. Null/undefined lifecyclestage handling (P0 fix)
 * 4. Human activity (last_human_activity_at) based outcome detection
 */

import { describe, expect, it, vi } from 'vitest';

// Mock supabase client to prevent import-time errors
vi.mock('../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));

import {
  determineDealOutcome,
  determineLeadOutcome,
  computeNotifiedCount,
  type EntityOutcome,
  type EntitySnapshot,
  type DealState,
  type LeadState,
} from './detect-outcome.js';

// =============================================================================
// LOCAL HELPERS (not exported from source — test-specific adapters)
// =============================================================================

/**
 * Simplified resurrection lead outcome logic.
 * This is a test-local helper that mirrors the resurrection-specific behavior:
 * no status/progressed check, defaults to 'no_activity' instead of 'still_flagged'.
 */
function determineResurrectionLeadOutcome(
  lead: { lifecyclestage: string | null; last_human_activity_at: string | null },
  snapshot: EntitySnapshot | null,
  findingCreatedAt: string,
  allDismissed: boolean
): EntityOutcome {
  const wonLifecyclestages = ['opportunity', 'customer'];
  let entityOutcome: string | null = null;

  if (lead.lifecyclestage && wonLifecyclestages.includes(lead.lifecyclestage.toLowerCase())) {
    const snapshotLifecyclestage = snapshot?.lifecyclestage;
    if (
      snapshotLifecyclestage !== undefined &&
      snapshotLifecyclestage !== null &&
      !wonLifecyclestages.includes(snapshotLifecyclestage.toLowerCase())
    ) {
      entityOutcome = 'won';
    }
  }

  if (entityOutcome === 'won') {
    return 'won';
  } else if (allDismissed) {
    return 'dismissed';
  } else if (
    lead.last_human_activity_at &&
    findingCreatedAt &&
    new Date(lead.last_human_activity_at) > new Date(findingCreatedAt)
  ) {
    return 'engaged';
  } else {
    return 'no_activity';
  }
}

/**
 * Test-local wrapper: the source computeNotifiedCount takes a pre-built Map,
 * but these tests provide a flat array. This adapter builds the Map first.
 */
interface FindingWithNotification {
  id: string;
  deal_id: string | null;
  lead_id: string | null;
  owner_notified_at: string | null;
}

function computeNotifiedCountFromArray(findings: FindingWithNotification[]): number {
  const entityMap = new Map<string, FindingWithNotification[]>();
  for (const f of findings) {
    const entityId = f.deal_id || f.lead_id;
    if (!entityId) continue;
    if (!entityMap.has(entityId)) entityMap.set(entityId, []);
    entityMap.get(entityId)!.push(f);
  }
  return computeNotifiedCount(entityMap as any);
}

// =============================================================================
// TESTS
// =============================================================================

describe('Deal Outcome Detection', () => {
  const now = new Date().toISOString();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();

  it('detects "won" when deal is closed won', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'closedwon',
      amount: 5000,
      last_human_activity_at: null,
      is_closed_won: true,
      is_closed_lost: false,
    };
    expect(determineDealOutcome(deal, { stage: 'negotiation' }, thirtyDaysAgo, false, true)).toBe(
      'won'
    );
  });

  it('"won" takes priority over "progressed"', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'closedwon',
      amount: 5000,
      last_human_activity_at: now,
      is_closed_won: true,
      is_closed_lost: false,
    };
    // Stage changed AND closed won — won should win
    expect(determineDealOutcome(deal, { stage: 'negotiation' }, thirtyDaysAgo, false, true)).toBe(
      'won'
    );
  });

  it('detects "progressed" when deal stage changed', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'negotiation',
      amount: 5000,
      last_human_activity_at: now,
      is_closed_won: false,
      is_closed_lost: false,
    };
    expect(determineDealOutcome(deal, { stage: 'qualification' }, thirtyDaysAgo, false, true)).toBe(
      'progressed'
    );
  });

  it('detects "dismissed" when all findings dismissed', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'qualification',
      amount: 5000,
      last_human_activity_at: null,
      is_closed_won: false,
      is_closed_lost: false,
    };
    expect(determineDealOutcome(deal, { stage: 'qualification' }, thirtyDaysAgo, true, false)).toBe(
      'dismissed'
    );
  });

  it('detects "engaged" when human activity happened after finding', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'qualification',
      amount: 5000,
      last_human_activity_at: now,
      is_closed_won: false,
      is_closed_lost: false,
    };
    expect(determineDealOutcome(deal, { stage: 'qualification' }, thirtyDaysAgo, false, true)).toBe(
      'engaged'
    );
  });

  it('detects "no_activity" when no human activity and finding is old (>14 days)', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'qualification',
      amount: 5000,
      last_human_activity_at: thirtyDaysAgo,
      is_closed_won: false,
      is_closed_lost: false,
    };
    // last_human_activity_at <= findingCreatedAt, and finding > 14 days old
    const oldFinding = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    expect(determineDealOutcome(deal, { stage: 'qualification' }, oldFinding, false, true)).toBe(
      'no_activity'
    );
  });

  it('returns "still_flagged" when finding is recent (<14 days) with no new activity', () => {
    const deal: DealState = {
      id: 'd1',
      stage: 'qualification',
      amount: 5000,
      last_human_activity_at: null,
      is_closed_won: false,
      is_closed_lost: false,
    };
    expect(determineDealOutcome(deal, { stage: 'qualification' }, fiveDaysAgo, false, true)).toBe(
      'still_flagged'
    );
  });
});

describe('Lead Outcome Detection — Lifecyclestage Won', () => {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  it('detects "won" when lifecyclestage changed from subscriber to opportunity', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'opportunity',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'subscriber' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('won');
  });

  it('detects "won" when lifecyclestage changed from lead to customer', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'customer',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'lead' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('won');
  });

  it('does NOT detect won when lifecyclestage was already opportunity at flag time', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'opportunity',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'opportunity' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('does NOT detect won when lifecyclestage was already customer at flag time', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'customer',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'customer' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('"won" takes priority over "progressed" (status change)', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'contacted',
      lifecyclestage: 'opportunity',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'subscriber' };
    // Both status changed AND lifecyclestage changed → won should win
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('won');
  });
});

describe('Lead Outcome Detection — Lifecyclestage Safety Guard (P0 fix)', () => {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  it('does NOT crash when snapshot lifecyclestage is null', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'opportunity',
      last_human_activity_at: null,
    };
    // Snapshot exists but lifecyclestage is null (not undefined)
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: undefined };
    // Explicitly set to null to simulate the DB returning null
    (snapshot as any).lifecyclestage = null;

    // Should NOT crash and should NOT return "won" (safety guard)
    expect(() => determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toThrow();
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('does NOT crash when snapshot lifecyclestage is undefined (pre-feature finding)', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'customer',
      last_human_activity_at: null,
    };
    // Snapshot from before lifecyclestage feature — no lifecyclestage property
    const snapshot: EntitySnapshot = { status: 'open' };

    expect(() => determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toThrow();
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('does NOT detect won when snapshot is null entirely', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'opportunity',
      last_human_activity_at: null,
    };
    // No snapshot at all
    expect(() => determineLeadOutcome(lead, null, thirtyDaysAgo, false, true)).not.toThrow();
    expect(determineLeadOutcome(lead, null, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('falls through to other checks when safety guard blocks won detection', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'opportunity',
      last_human_activity_at: now, // Has activity after finding
    };
    // Pre-feature snapshot (no lifecyclestage) — won blocked, should fall through to engaged
    const snapshot: EntitySnapshot = { status: 'open' };

    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('engaged');
  });

  it('resurrection: does NOT crash when snapshot lifecyclestage is null', () => {
    const lead = {
      lifecyclestage: 'opportunity' as string | null,
      last_human_activity_at: null as string | null,
    };
    const snapshot: EntitySnapshot = { status: 'open' };
    (snapshot as any).lifecyclestage = null;

    expect(() =>
      determineResurrectionLeadOutcome(lead, snapshot, thirtyDaysAgo, false)
    ).not.toThrow();
    expect(determineResurrectionLeadOutcome(lead, snapshot, thirtyDaysAgo, false)).not.toBe('won');
  });

  it('resurrection: does NOT crash when snapshot lifecyclestage is undefined', () => {
    const lead = {
      lifecyclestage: 'customer' as string | null,
      last_human_activity_at: null as string | null,
    };
    const snapshot: EntitySnapshot = { status: 'open' }; // No lifecyclestage

    expect(() =>
      determineResurrectionLeadOutcome(lead, snapshot, thirtyDaysAgo, false)
    ).not.toThrow();
    expect(determineResurrectionLeadOutcome(lead, snapshot, thirtyDaysAgo, false)).not.toBe('won');
  });

  it('resurrection: detects won when snapshot has non-won lifecyclestage', () => {
    const lead = {
      lifecyclestage: 'customer' as string | null,
      last_human_activity_at: null as string | null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'lead' };

    expect(determineResurrectionLeadOutcome(lead, snapshot, thirtyDaysAgo, false)).toBe('won');
  });
});

describe('Lead Outcome Detection — Human Activity', () => {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  it('detects "engaged" when human activity happened after finding', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: null,
      last_human_activity_at: now,
    };
    const snapshot: EntitySnapshot = { status: 'open' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('engaged');
  });

  it('detects "no_activity" when no human activity after finding (>14 days)', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: null,
      last_human_activity_at: thirtyDaysAgo,
    };
    const snapshot: EntitySnapshot = { status: 'open' };
    const oldFinding = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    expect(determineLeadOutcome(lead, snapshot, oldFinding, false, true)).toBe('no_activity');
  });

  it('returns "still_flagged" when null human activity and recent finding', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: null,
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open' };
    expect(determineLeadOutcome(lead, snapshot, fiveDaysAgo, false, true)).toBe('still_flagged');
  });

  it('"progressed" (status change) takes priority over "engaged"', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'contacted',
      lifecyclestage: null,
      last_human_activity_at: now,
    };
    const snapshot: EntitySnapshot = { status: 'open' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('progressed');
  });
});

describe('Lead Outcome Detection — Current lifecyclestage is not a won stage', () => {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  it('does NOT detect won when current lifecyclestage is null', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: null,
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'subscriber' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('does NOT detect won when current lifecyclestage is subscriber', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'subscriber',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'lead' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).not.toBe('won');
  });

  it('case insensitive: detects won with "Opportunity" (mixed case)', () => {
    const lead: LeadState = {
      id: 'l1',
      status: 'open',
      lifecyclestage: 'Opportunity',
      last_human_activity_at: null,
    };
    const snapshot: EntitySnapshot = { status: 'open', lifecyclestage: 'subscriber' };
    expect(determineLeadOutcome(lead, snapshot, thirtyDaysAgo, false, true)).toBe('won');
  });
});

// =============================================================================
// NOTIFIED COUNT TESTS
// Uses computeNotifiedCountFromArray (local wrapper) which builds a Map from
// a flat array and delegates to the imported computeNotifiedCount.
// =============================================================================

describe('Notified Count — owner_notified_at logic', () => {
  it('returns 0 when no findings have owner_notified_at', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, owner_notified_at: null },
      { id: 'f2', deal_id: 'd2', lead_id: null, owner_notified_at: null },
    ];
    expect(computeNotifiedCountFromArray(findings)).toBe(0);
  });

  it('counts entities where at least one finding is notified', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f2', deal_id: 'd2', lead_id: null, owner_notified_at: null },
      { id: 'f3', deal_id: 'd3', lead_id: null, owner_notified_at: '2026-01-16T10:00:00Z' },
    ];
    expect(computeNotifiedCountFromArray(findings)).toBe(2);
  });

  it('counts entity only once even with multiple notified findings', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f2', deal_id: 'd1', lead_id: null, owner_notified_at: '2026-01-16T10:00:00Z' },
      { id: 'f3', deal_id: 'd1', lead_id: null, owner_notified_at: null },
    ];
    // Same entity d1 — only counted once
    expect(computeNotifiedCountFromArray(findings)).toBe(1);
  });

  it('counts entity as notified if any of its findings has owner_notified_at', () => {
    const findings: FindingWithNotification[] = [
      // Entity d1: 3 findings, only 1 notified → entity is notified
      { id: 'f1', deal_id: 'd1', lead_id: null, owner_notified_at: null },
      { id: 'f2', deal_id: 'd1', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f3', deal_id: 'd1', lead_id: null, owner_notified_at: null },
      // Entity d2: 2 findings, none notified → entity is NOT notified
      { id: 'f4', deal_id: 'd2', lead_id: null, owner_notified_at: null },
      { id: 'f5', deal_id: 'd2', lead_id: null, owner_notified_at: null },
    ];
    expect(computeNotifiedCountFromArray(findings)).toBe(1);
  });

  it('works with leads (lead_id instead of deal_id)', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: null, lead_id: 'l1', owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f2', deal_id: null, lead_id: 'l2', owner_notified_at: null },
    ];
    expect(computeNotifiedCountFromArray(findings)).toBe(1);
  });

  it('handles empty findings array', () => {
    expect(computeNotifiedCountFromArray([])).toBe(0);
  });

  it('handles findings with no entity id (skipped)', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: null, lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
    ];
    // No entity id → skipped entirely
    expect(computeNotifiedCountFromArray(findings)).toBe(0);
  });

  it('handles mix of deals and leads', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f2', deal_id: null, lead_id: 'l1', owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f3', deal_id: 'd2', lead_id: null, owner_notified_at: null },
      { id: 'f4', deal_id: null, lead_id: 'l2', owner_notified_at: null },
    ];
    expect(computeNotifiedCountFromArray(findings)).toBe(2);
  });

  it('notified count is always <= flagged count (entity count)', () => {
    const findings: FindingWithNotification[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f2', deal_id: 'd2', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
      { id: 'f3', deal_id: 'd3', lead_id: null, owner_notified_at: '2026-01-15T10:00:00Z' },
    ];
    const entityMap = new Map<string, FindingWithNotification[]>();
    for (const f of findings) {
      const entityId = f.deal_id || f.lead_id;
      if (!entityId) continue;
      if (!entityMap.has(entityId)) entityMap.set(entityId, []);
      entityMap.get(entityId)!.push(f);
    }
    const flaggedCount = entityMap.size;
    const notifiedCount = computeNotifiedCountFromArray(findings);
    expect(notifiedCount).toBeLessThanOrEqual(flaggedCount);
  });
});
