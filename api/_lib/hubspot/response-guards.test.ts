import { describe, expect, it } from 'vitest';
import {
  normalizeAssociationEnvelope,
  normalizeHubSpotBatchEnvelope,
  normalizeHubSpotResultsEnvelope,
  normalizeHubSpotSearchEnvelope,
  normalizeHubSpotTokenEnvelope,
  parseHubSpotJsonResponse,
  toHubSpotOptions,
  toHubSpotProperties,
} from './response-guards.js';

describe('response-guards', () => {
  it('normalizes missing results/search payloads to safe defaults', () => {
    expect(normalizeHubSpotResultsEnvelope(null)).toEqual({ results: [] });
    expect(normalizeHubSpotSearchEnvelope(undefined)).toEqual({ results: [], total: 0 });
  });

  it('normalizes search paging and total safely', () => {
    const normalized = normalizeHubSpotSearchEnvelope({
      results: [{ id: '1' }],
      total: '12',
      paging: { next: { after: 'abc' } },
    });

    expect(normalized.results).toEqual([{ id: '1' }]);
    expect(normalized.total).toBe(12);
    expect(normalized.paging?.next?.after).toBe('abc');
  });

  it('normalizes batch errors to undefined when invalid', () => {
    expect(normalizeHubSpotBatchEnvelope({ results: [{ id: 'x' }], errors: 'oops' })).toEqual({
      results: [{ id: 'x' }],
    });
  });

  it('validates token envelopes and allows optional refresh token', () => {
    expect(
      normalizeHubSpotTokenEnvelope({ access_token: 'a', expires_in: 3600 }, 'test-token')
    ).toEqual({
      access_token: 'a',
      refresh_token: undefined,
      expires_in: 3600,
    });

    expect(() => normalizeHubSpotTokenEnvelope({ expires_in: 3600 }, 'test-token')).toThrow(
      'missing access_token'
    );
  });

  it('normalizes properties/options and parses JSON safely', async () => {
    expect(
      toHubSpotProperties({
        ok: 'yes',
        num: 2,
        bool: false,
        nested: { a: 1 },
        nil: null,
      })
    ).toEqual({
      ok: 'yes',
      num: '2',
      bool: 'false',
    });

    expect(
      toHubSpotOptions([{ label: 'One', value: '1' }, { label: 'MissingValue' }, null])
    ).toEqual([{ label: 'One', value: '1' }]);

    const response = new Response('{"ok":true}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    await expect(parseHubSpotJsonResponse(response, 'json-test')).resolves.toEqual({ ok: true });
  });

  describe('normalizeAssociationEnvelope', () => {
    it('coerces numeric toObjectId to string', () => {
      const raw = {
        results: [
          {
            from: { id: '206400554695' },
            to: [
              { toObjectId: 247254135511, associationTypes: [{ typeId: 205 }] },
              { toObjectId: 248416557760 },
            ],
          },
        ],
      };

      const normalized = normalizeAssociationEnvelope(raw);
      expect(normalized.results[0].from.id).toBe('206400554695');
      expect(normalized.results[0].to[0].toObjectId).toBe('247254135511');
      expect(normalized.results[0].to[1].toObjectId).toBe('248416557760');
      // Preserves associationTypes when present
      expect(normalized.results[0].to[0].associationTypes).toEqual([{ typeId: 205 }]);
      expect(normalized.results[0].to[1].associationTypes).toBeUndefined();
    });

    it('handles string toObjectId (already correct)', () => {
      const raw = {
        results: [
          {
            from: { id: '100' },
            to: [{ toObjectId: '200' }],
          },
        ],
      };
      expect(normalizeAssociationEnvelope(raw).results[0].to[0].toObjectId).toBe('200');
    });

    it('returns empty results for null/undefined input', () => {
      expect(normalizeAssociationEnvelope(null)).toEqual({ results: [] });
      expect(normalizeAssociationEnvelope(undefined)).toEqual({ results: [] });
    });

    it('handles missing to array gracefully', () => {
      const raw = { results: [{ from: { id: '1' } }] };
      const normalized = normalizeAssociationEnvelope(raw);
      expect(normalized.results[0].to).toEqual([]);
    });

    it('coerces numeric from.id to string', () => {
      const raw = {
        results: [{ from: { id: 12345 }, to: [] }],
      };
      expect(normalizeAssociationEnvelope(raw).results[0].from.id).toBe('12345');
    });
  });
});
