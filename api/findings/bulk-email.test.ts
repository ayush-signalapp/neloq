/**
 * Tests for Bulk Email — owner_notified_at stamping logic
 *
 * Since the handler requires Supabase, auth middleware, and email service,
 * we extract and test the core data-flow logic:
 *
 * 1. Finding-to-owner grouping with findingIds tracking
 * 2. Stamping logic: only stamp findings for successfully-emailed owners
 * 3. Edge cases: skipped owners (no email), failed sends, mixed results
 */

import { describe, expect, it } from 'vitest';

// =============================================================================
// REPLICATE TYPES AND GROUPING LOGIC FROM bulk-email.ts
// =============================================================================

interface FindingRecord {
  id: string;
  deal_id: string | null;
  lead_id: string | null;
  entity_type: string;
}

interface OwnerGroup {
  ownerName: string;
  ownerEmail: string | null;
  findingIds: string[];
}

interface EmailResult {
  ownerId: string;
  success: boolean;
}

/**
 * Replicate the grouping logic from bulk-email.ts Step 6.
 * Groups findings by owner and tracks finding IDs for notification stamping.
 */
function groupFindingsByOwner(
  findings: FindingRecord[],
  dealOwnerMap: Map<string, { owner_id: string }>,
  leadOwnerMap: Map<string, { owner_id: string }>,
  ownerInfoMap: Map<string, { name: string; email: string | null }>
): Map<string, OwnerGroup> {
  const findingsByOwner = new Map<string, OwnerGroup>();

  for (const finding of findings) {
    const deal = finding.deal_id ? dealOwnerMap.get(finding.deal_id) : null;
    const lead = finding.lead_id ? leadOwnerMap.get(finding.lead_id) : null;

    const ownerId = deal?.owner_id || lead?.owner_id;
    if (!ownerId) continue;

    const owner = ownerInfoMap.get(ownerId);
    if (!owner) continue;

    if (!findingsByOwner.has(ownerId)) {
      findingsByOwner.set(ownerId, {
        ownerName: owner.name,
        ownerEmail: owner.email,
        findingIds: [],
      });
    }
    findingsByOwner.get(ownerId)!.findingIds.push(finding.id);
  }

  return findingsByOwner;
}

/**
 * Replicate the stamping decision logic:
 * Returns finding IDs that should have owner_notified_at stamped.
 * Only includes findings for owners whose email was sent successfully.
 */
function getIdsToStamp(
  findingsByOwner: Map<string, OwnerGroup>,
  emailResults: EmailResult[]
): string[] {
  const successOwners = new Set(emailResults.filter((r) => r.success).map((r) => r.ownerId));

  const idsToStamp: string[] = [];
  for (const [ownerId, ownerData] of findingsByOwner) {
    // Skip owners without email (they wouldn't have been emailed)
    if (!ownerData.ownerEmail) continue;
    // Only stamp for successful sends
    if (successOwners.has(ownerId)) {
      idsToStamp.push(...ownerData.findingIds);
    }
  }

  return idsToStamp;
}

// =============================================================================
// TESTS
// =============================================================================

describe('Bulk Email — Finding-to-Owner Grouping', () => {
  const dealOwnerMap = new Map([
    ['d1', { owner_id: 'owner-1' }],
    ['d2', { owner_id: 'owner-2' }],
    ['d3', { owner_id: 'owner-1' }], // Same owner as d1
  ]);

  const leadOwnerMap = new Map([['l1', { owner_id: 'owner-3' }]]);

  const ownerInfoMap = new Map([
    ['owner-1', { name: 'Alice', email: 'alice@example.com' }],
    ['owner-2', { name: 'Bob', email: 'bob@example.com' }],
    ['owner-3', { name: 'Charlie', email: null }], // No email
  ]);

  it('groups findings by owner and tracks finding IDs', () => {
    const findings: FindingRecord[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, entity_type: 'deal' },
      { id: 'f2', deal_id: 'd2', lead_id: null, entity_type: 'deal' },
    ];

    const grouped = groupFindingsByOwner(findings, dealOwnerMap, leadOwnerMap, ownerInfoMap);

    expect(grouped.size).toBe(2);
    expect(grouped.get('owner-1')!.findingIds).toEqual(['f1']);
    expect(grouped.get('owner-2')!.findingIds).toEqual(['f2']);
  });

  it('groups multiple findings for the same owner', () => {
    const findings: FindingRecord[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, entity_type: 'deal' },
      { id: 'f2', deal_id: 'd3', lead_id: null, entity_type: 'deal' }, // Same owner-1
    ];

    const grouped = groupFindingsByOwner(findings, dealOwnerMap, leadOwnerMap, ownerInfoMap);

    expect(grouped.size).toBe(1);
    expect(grouped.get('owner-1')!.findingIds).toEqual(['f1', 'f2']);
  });

  it('includes owners with null email (they get grouped but skipped later)', () => {
    const findings: FindingRecord[] = [
      { id: 'f1', deal_id: null, lead_id: 'l1', entity_type: 'lead' },
    ];

    const grouped = groupFindingsByOwner(findings, dealOwnerMap, leadOwnerMap, ownerInfoMap);

    expect(grouped.size).toBe(1);
    expect(grouped.get('owner-3')!.ownerEmail).toBeNull();
    expect(grouped.get('owner-3')!.findingIds).toEqual(['f1']);
  });

  it('skips findings without an owner', () => {
    const findings: FindingRecord[] = [
      { id: 'f1', deal_id: 'd999', lead_id: null, entity_type: 'deal' }, // Unknown deal
    ];

    const grouped = groupFindingsByOwner(findings, dealOwnerMap, leadOwnerMap, ownerInfoMap);
    expect(grouped.size).toBe(0);
  });

  it('skips findings with unknown owner (not in ownerInfoMap)', () => {
    const dealMap = new Map([['d1', { owner_id: 'owner-unknown' }]]);

    const findings: FindingRecord[] = [
      { id: 'f1', deal_id: 'd1', lead_id: null, entity_type: 'deal' },
    ];

    const grouped = groupFindingsByOwner(findings, dealMap, leadOwnerMap, ownerInfoMap);
    expect(grouped.size).toBe(0);
  });
});

describe('Bulk Email — Notification Stamping Logic', () => {
  it('stamps findings only for owners with successful email sends', () => {
    const findingsByOwner = new Map<string, OwnerGroup>([
      [
        'owner-1',
        { ownerName: 'Alice', ownerEmail: 'alice@example.com', findingIds: ['f1', 'f2'] },
      ],
      ['owner-2', { ownerName: 'Bob', ownerEmail: 'bob@example.com', findingIds: ['f3'] }],
    ]);

    const emailResults: EmailResult[] = [
      { ownerId: 'owner-1', success: true },
      { ownerId: 'owner-2', success: false }, // Failed
    ];

    const idsToStamp = getIdsToStamp(findingsByOwner, emailResults);
    expect(idsToStamp).toEqual(['f1', 'f2']);
    expect(idsToStamp).not.toContain('f3');
  });

  it('does NOT stamp findings for owners with no email (skipped)', () => {
    const findingsByOwner = new Map<string, OwnerGroup>([
      ['owner-1', { ownerName: 'Alice', ownerEmail: null, findingIds: ['f1'] }],
    ]);

    const emailResults: EmailResult[] = []; // No sends attempted

    const idsToStamp = getIdsToStamp(findingsByOwner, emailResults);
    expect(idsToStamp).toEqual([]);
  });

  it('stamps all findings when all emails succeed', () => {
    const findingsByOwner = new Map<string, OwnerGroup>([
      [
        'owner-1',
        { ownerName: 'Alice', ownerEmail: 'alice@example.com', findingIds: ['f1', 'f2'] },
      ],
      ['owner-2', { ownerName: 'Bob', ownerEmail: 'bob@example.com', findingIds: ['f3'] }],
    ]);

    const emailResults: EmailResult[] = [
      { ownerId: 'owner-1', success: true },
      { ownerId: 'owner-2', success: true },
    ];

    const idsToStamp = getIdsToStamp(findingsByOwner, emailResults);
    expect(idsToStamp).toEqual(['f1', 'f2', 'f3']);
  });

  it('returns empty array when all emails fail', () => {
    const findingsByOwner = new Map<string, OwnerGroup>([
      ['owner-1', { ownerName: 'Alice', ownerEmail: 'alice@example.com', findingIds: ['f1'] }],
      ['owner-2', { ownerName: 'Bob', ownerEmail: 'bob@example.com', findingIds: ['f2'] }],
    ]);

    const emailResults: EmailResult[] = [
      { ownerId: 'owner-1', success: false },
      { ownerId: 'owner-2', success: false },
    ];

    const idsToStamp = getIdsToStamp(findingsByOwner, emailResults);
    expect(idsToStamp).toEqual([]);
  });

  it('handles empty findingsByOwner', () => {
    const findingsByOwner = new Map<string, OwnerGroup>();
    const emailResults: EmailResult[] = [];

    const idsToStamp = getIdsToStamp(findingsByOwner, emailResults);
    expect(idsToStamp).toEqual([]);
  });

  it('mixed scenario: some succeed, some fail, some skipped (no email)', () => {
    const findingsByOwner = new Map<string, OwnerGroup>([
      [
        'owner-1',
        { ownerName: 'Alice', ownerEmail: 'alice@example.com', findingIds: ['f1', 'f2'] },
      ],
      ['owner-2', { ownerName: 'Bob', ownerEmail: 'bob@example.com', findingIds: ['f3', 'f4'] }],
      ['owner-3', { ownerName: 'Charlie', ownerEmail: null, findingIds: ['f5'] }], // Skipped
    ]);

    const emailResults: EmailResult[] = [
      { ownerId: 'owner-1', success: true },
      { ownerId: 'owner-2', success: false },
      // owner-3 not in results (skipped due to no email)
    ];

    const idsToStamp = getIdsToStamp(findingsByOwner, emailResults);
    expect(idsToStamp).toEqual(['f1', 'f2']);
    expect(idsToStamp).not.toContain('f3');
    expect(idsToStamp).not.toContain('f4');
    expect(idsToStamp).not.toContain('f5');
  });
});
