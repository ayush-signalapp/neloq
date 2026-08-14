import type { ZodType } from 'zod';

export type JsonParseSource = 'raw' | 'repaired' | 'none';

export interface JsonValidationResult<T> {
  parsed: T | null;
  isValid: boolean;
  source: JsonParseSource;
  error?: string;
}

function repairJsonCandidate(candidate: string): string {
  return candidate
    .trim()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\bTrue\b/g, 'true')
    .replace(/\bFalse\b/g, 'false')
    .replace(/\bNone\b/g, 'null')
    .replace(/([{,]\s*)'([^']+?)'\s*:/g, '$1"$2":')
    .replace(/:\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_match, group: string) => {
      const escaped = group.replace(/"/g, '\\"');
      return `: "${escaped}"`;
    })
    .replace(/,\s*([}\]])/g, '$1');
}

function extractFromCodeFence(raw: string): string | null {
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = fenceRegex.exec(raw);

  while (match) {
    const content = match[1]?.trim() || '';
    const extracted = extractBalancedObject(content);
    if (extracted) {
      return extracted;
    }
    match = fenceRegex.exec(raw);
  }

  return null;
}

function extractBalancedObject(raw: string): string | null {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) {
        start = i;
      }
      depth++;
      continue;
    }

    if (ch === '}') {
      if (depth === 0) {
        continue;
      }
      depth--;
      if (depth === 0 && start >= 0) {
        return raw.slice(start, i + 1);
      }
    }
  }

  return null;
}

function extractJsonCandidate(raw: string): string | null {
  const fromFence = extractFromCodeFence(raw);
  if (fromFence) {
    return fromFence;
  }

  const balanced = extractBalancedObject(raw);
  if (balanced) {
    return balanced;
  }

  const fallbackMatch = raw.match(/\{[\s\S]*\}/);
  return fallbackMatch?.[0] || null;
}

export function parseAndValidateJson<T>(
  rawResponse: string,
  schema: ZodType<T>
): JsonValidationResult<T> {
  const candidate = extractJsonCandidate(rawResponse);

  if (!candidate) {
    return {
      parsed: null,
      isValid: false,
      source: 'none',
      error: 'No JSON object found in LLM response',
    };
  }

  try {
    const parsed = JSON.parse(candidate);
    const validated = schema.safeParse(parsed);

    if (validated.success) {
      return {
        parsed: validated.data,
        isValid: true,
        source: 'raw',
      };
    }
  } catch {
    // Continue to repair step.
  }

  try {
    const repaired = repairJsonCandidate(candidate);
    const repairedParsed = JSON.parse(repaired);
    const validated = schema.safeParse(repairedParsed);

    if (validated.success) {
      return {
        parsed: validated.data,
        isValid: true,
        source: 'repaired',
      };
    }

    return {
      parsed: null,
      isValid: false,
      source: 'repaired',
      error: validated.error.message,
    };
  } catch (error) {
    return {
      parsed: null,
      isValid: false,
      source: 'repaired',
      error: error instanceof Error ? error.message : 'Unknown JSON parse/repair error',
    };
  }
}
