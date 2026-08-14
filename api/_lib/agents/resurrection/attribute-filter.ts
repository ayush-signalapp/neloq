/**
 * Attribute Filter Evaluation
 *
 * Fast, code-based evaluation of attribute filters against entity properties.
 * This module is designed to run BEFORE any LLM calls to minimize cost.
 *
 * Supports:
 * - Numeric comparisons (>, >=, <, <=, ==, !=)
 * - String operations (equals, contains, is_any_of, is_none_of)
 * - Null checks (is_known, is_unknown)
 * - Date operations (before, after, last_n_days, current_month, current_quarter, since_creation)
 * - Nested field paths (e.g., 'company.revenue', 'associated_contacts.numemployees')
 *
 * Uses shared operators module from api/_lib/shared/operators for:
 * - isDateOperator() - checking if operator is date-based
 * - evaluateDateOperator() - date comparison logic
 * - evaluateValueOperator() - value comparison logic
 * - normalizeOperator() - operator alias resolution
 */

import type {
  AttributeFilterRule,
  AttributeFilterResult,
  AttributeOperator,
  EntityForEvaluation,
} from './types.js';
import {
  isDateOperator as sharedIsDateOperator,
  evaluateDateOperator as sharedEvaluateDateOperator,
  evaluateValueOperator as sharedEvaluateValueOperator,
  normalizeOperator,
} from '../../shared/operators/index.js';

// Re-export types for convenient importing
export type { AttributeFilterResult } from './types.js';

// =============================================================================
// MAIN EVALUATION FUNCTION
// =============================================================================

/**
 * Evaluate attribute filters against entity properties.
 *
 * @param entity - The entity (deal or lead) to evaluate
 * @param rules - Array of attribute filter rules
 * @returns AttributeFilterResult indicating pass/fail and details
 *
 * @example
 * ```typescript
 * const result = evaluateAttributeFilters(deal, [
 *   { id: '1', field: 'amount', operator: 'greater_than', value: '10000' },
 *   { id: '2', field: 'employee_count', operator: 'is_any_of', value: ['51-200', '201-500'] },
 * ]);
 * ```
 */
export function evaluateAttributeFilters(
  entity: EntityForEvaluation | Record<string, any>,
  rules: AttributeFilterRule[]
): AttributeFilterResult {
  if (!rules || rules.length === 0) {
    return {
      passes: true,
      matchedRules: [],
      explanation: 'No attribute filters to evaluate',
    };
  }

  const matchedRules: string[] = [];

  for (const rule of rules) {
    try {
      const fieldPath = rule.fieldPath || rule.field;

      // Get the entity value using nested path support
      const entityValue = getNestedValue(entity, fieldPath);

      // Normalize the operator
      const normalizedOp = normalizeOperatorLocal(rule.operator);

      // Evaluate the rule
      const passes = evaluateOperator(entityValue, normalizedOp, rule.value, rule.dataType);

      if (!passes) {
        return {
          passes: false,
          matchedRules,
          failedRule: rule,
          explanation: `Failed: ${fieldPath} ${rule.operator} ${formatValue(rule.value)} (actual: ${formatValue(entityValue)})`,
        };
      }

      matchedRules.push(`${fieldPath} ${rule.operator} ${formatValue(rule.value)}`);
    } catch (error) {
      // If evaluation fails (e.g., bad field path), treat as failed
      return {
        passes: false,
        matchedRules,
        failedRule: rule,
        explanation: `Error evaluating rule: ${rule.fieldPath || rule.field} - ${error instanceof Error ? error.message : 'Unknown error'}`,
      };
    }
  }

  return {
    passes: true,
    matchedRules,
    explanation: `All ${rules.length} attribute filters passed`,
  };
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Get a value from an object using dot notation path.
 * Supports nested paths like 'company.revenue' or 'contacts[0].email'.
 *
 * @param obj - The object to traverse
 * @param path - Dot-separated path to the value
 * @returns The value at the path, or undefined if not found
 */
export function getNestedValue(obj: Record<string, any>, path: string): any {
  if (!obj || !path) {
    return undefined;
  }

  // Split by dot, handling array notation
  const parts = path.split('.').reduce<string[]>((acc, part) => {
    // Handle array notation like 'contacts[0]'
    const arrayMatch = part.match(/^(\w+)\[(\d+)\]$/);
    if (arrayMatch) {
      acc.push(arrayMatch[1], arrayMatch[2]);
    } else {
      acc.push(part);
    }
    return acc;
  }, []);

  return parts.reduce((current: any, key: string) => {
    if (current === null || current === undefined) {
      return undefined;
    }
    return current[key];
  }, obj);
}

/**
 * Normalize operator to standard form using shared normalizer.
 */
function normalizeOperatorLocal(operator: string): AttributeOperator {
  return normalizeOperator(operator) as AttributeOperator;
}

/**
 * Evaluate a single operator comparison.
 *
 * Uses shared operator evaluation functions for consistency across the codebase.
 *
 * @param entityValue - The value from the entity
 * @param operator - The operator to apply
 * @param filterValue - The value to compare against
 * @param dataType - Optional data type hint (used for local compareValues fallback)
 * @returns boolean indicating if the comparison passes
 */
export function evaluateOperator(
  entityValue: any,
  operator: AttributeOperator,
  filterValue: string | string[],
  dataType?: string
): boolean {
  // Handle date-based operators using shared evaluator
  if (sharedIsDateOperator(operator)) {
    // For last_n_days, parse the value as days count
    if (operator === 'last_n_days') {
      const days = parseInt(String(filterValue), 10);
      return sharedEvaluateDateOperator(entityValue, operator, isNaN(days) ? undefined : days);
    }
    return sharedEvaluateDateOperator(entityValue, operator, filterValue as string);
  }

  // Use shared value operator evaluator for all other operators
  // This handles: is_known, is_unknown, is_any_of, is_none_of, contains,
  // does_not_contain, equals, not_equals, greater_than, etc.
  return sharedEvaluateValueOperator(entityValue, operator, filterValue);
}

// Note: compareValues, isDateOperator, evaluateDateOperator, and inferDataType
// have been replaced by shared operators module functions:
// - sharedIsDateOperator() for date operator detection
// - sharedEvaluateDateOperator() for date comparisons
// - sharedEvaluateValueOperator() for value comparisons

/**
 * Format a value for display in explanations.
 */
function formatValue(value: any): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return `[${value.join(', ')}]`;
  if (typeof value === 'string' && value.length > 50) {
    return `"${value.substring(0, 47)}..."`;
  }
  return String(value);
}

// =============================================================================
// BATCH EVALUATION
// =============================================================================

/**
 * Evaluate attribute filters for multiple entities.
 * Returns entities that pass all filters.
 *
 * @param entities - Array of entities to evaluate
 * @param rules - Attribute filter rules
 * @returns Object with passing entity IDs and detailed results
 */
export function batchEvaluateAttributeFilters(
  entities: (EntityForEvaluation | Record<string, any>)[],
  rules: AttributeFilterRule[]
): {
  passingIds: string[];
  results: Map<string, AttributeFilterResult>;
} {
  const results = new Map<string, AttributeFilterResult>();
  const passingIds: string[] = [];

  for (const entity of entities) {
    const entityId = (entity as any).id;
    const result = evaluateAttributeFilters(entity, rules);
    results.set(entityId, result);

    if (result.passes) {
      passingIds.push(entityId);
    }
  }

  return { passingIds, results };
}
