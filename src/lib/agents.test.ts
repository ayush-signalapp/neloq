/**
 * Tests for src/lib/agents.ts — agent metadata constants & helpers
 *
 * Covers:
 * 1. AGENT_METADATA registry completeness
 * 2. getAgentMetadata lookup
 * 3. getActiveAgents / getManualAgents filtering
 * 4. AGENT_COLORS completeness
 */

import { describe, expect, it } from 'vitest';
import {
  AGENT_METADATA,
  AGENT_COLORS,
  getAgentMetadata,
  getActiveAgents,
  getManualAgents,
  type AgentId,
} from './agents';

describe('AGENT_METADATA', () => {
  const allIds: AgentId[] = [
    'deal-guardian',
    'lead-monitor',
    'deal-resurrection',
    'lead-resurrection',
  ];

  it('contains all 4 agents', () => {
    expect(Object.keys(AGENT_METADATA)).toHaveLength(4);
    for (const id of allIds) {
      expect(AGENT_METADATA[id]).toBeDefined();
    }
  });

  it('every agent has required fields', () => {
    for (const agent of Object.values(AGENT_METADATA)) {
      expect(agent.id).toBeTruthy();
      expect(agent.name).toBeTruthy();
      expect(agent.subtitle).toBeTruthy();
      expect(agent.mission).toBeTruthy();
      expect(agent.avatarPath).toBeTruthy();
      expect(agent.color).toBeTruthy();
    }
  });

  it('resurrection agents are marked manual', () => {
    expect(AGENT_METADATA['deal-resurrection'].isManual).toBe(true);
    expect(AGENT_METADATA['lead-resurrection'].isManual).toBe(true);
  });

  it('active monitoring agents are NOT manual', () => {
    expect(AGENT_METADATA['deal-guardian'].isManual).toBeFalsy();
    expect(AGENT_METADATA['lead-monitor'].isManual).toBeFalsy();
  });

  it('each agent has a unique name', () => {
    const names = Object.values(AGENT_METADATA).map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('getAgentMetadata', () => {
  it('returns correct metadata for each agent id', () => {
    expect(getAgentMetadata('deal-guardian').name).toBe('Atlas');
    expect(getAgentMetadata('lead-monitor').name).toBe('Iris');
    expect(getAgentMetadata('deal-resurrection').name).toBe('Phoenix');
    expect(getAgentMetadata('lead-resurrection').name).toBe('Ember');
  });
});

describe('getActiveAgents', () => {
  it('returns only non-manual agents', () => {
    const active = getActiveAgents();
    expect(active).toHaveLength(2);
    expect(active.map((a) => a.id).sort()).toEqual(['deal-guardian', 'lead-monitor']);
  });

  it('none are marked manual', () => {
    for (const agent of getActiveAgents()) {
      expect(agent.isManual).toBeFalsy();
    }
  });
});

describe('getManualAgents', () => {
  it('returns only manual (resurrection) agents', () => {
    const manual = getManualAgents();
    expect(manual).toHaveLength(2);
    expect(manual.map((a) => a.id).sort()).toEqual(['deal-resurrection', 'lead-resurrection']);
  });

  it('all are marked manual', () => {
    for (const agent of getManualAgents()) {
      expect(agent.isManual).toBe(true);
    }
  });
});

describe('AGENT_COLORS', () => {
  it('has colors for all agent color values', () => {
    const usedColors = new Set(Object.values(AGENT_METADATA).map((a) => a.color));
    for (const color of usedColors) {
      expect(AGENT_COLORS[color]).toBeDefined();
      expect(AGENT_COLORS[color].bg).toBeTruthy();
      expect(AGENT_COLORS[color].text).toBeTruthy();
      expect(AGENT_COLORS[color].border).toBeTruthy();
    }
  });
});
