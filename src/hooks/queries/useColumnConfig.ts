/**
 * useColumnConfig — Per-agent column configuration hook for Findings table
 *
 * Resolves the active column set by merging:
 * 1. User's saved preferences (from API, scoped by agent via viewKey)
 * 2. Available custom fields (from column fields endpoint)
 * 3. Standard column definitions
 *
 * Provides mutation helpers for reorder, visibility toggle, add/remove.
 * Auto-saves with 500ms debounce. Optimistic updates for instant UX.
 *
 * On agent switch the pending save is flushed with the OLD agent's viewKey
 * so column changes are never lost or saved to the wrong agent.
 */

import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPut } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import type { AdvancedFilterGroup } from './useFindingsList';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import {
  STANDARD_COLUMNS,
  createCustomColumn,
  nativeToCustomField,
  createOwnerColumn,
  NATIVE_DEAL_COLUMNS,
  NATIVE_LEAD_COLUMNS,
  OWNER_ADDABLE_COLUMNS,
  type ColumnDefinition,
  type NativeColumnDef,
} from '@/components/findings/column-definitions';
import { useAvailableColumnFields } from './useCustomFilterFields';
import { useCrmFilterOptions } from './useCrmFilterOptions';

// ─── Types ────────────────────────────────────────────────────────────

type ColumnPref = { key: string; visible: boolean };

export type PersistedViewState = {
  signals?: string[];
  teams?: string[];
  pipelines?: string[];
  outcomes?: string[];
  month?: string;
  cohortId?: string;
  advancedFilters?: AdvancedFilterGroup;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
};

type ColumnPrefsResponse = {
  columns: ColumnPref[];
  viewState: PersistedViewState | null;
};

export type ResolvedColumn = ColumnDefinition & { visible: boolean };

export type AddableItem = { key: string; label: string; entityType?: string };
export type AddableSection = { label: string; items: AddableItem[] };

// ─── Default columns (returned during loading to prevent empty colSpan) ──

const DEFAULT_COLUMNS: ResolvedColumn[] = STANDARD_COLUMNS.map((col) => ({
  ...col,
  visible: true,
}));

// ─── Hook ─────────────────────────────────────────────────────────────

export function useColumnConfig(agentType: string) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const viewKey = `findings:${agentType}`;

  // Saved preferences from API — scoped per-agent via viewKey
  const { data: prefsData, isLoading: prefsLoading } = useQuery({
    queryKey: queryKeys.findings.columnPreferences(agentType),
    queryFn: () =>
      apiGet<ColumnPrefsResponse>(
        `/api/findings/column-preferences?viewKey=${encodeURIComponent(viewKey)}`
      ),
    staleTime: 5 * 60 * 1000,
    enabled: !!session,
  });

  // Available custom fields
  const { data: columnFieldsData } = useAvailableColumnFields();

  // CRM enum options for label resolution (deal stages, pipelines, lead statuses, etc.)
  const { options: crmEnumOptions } = useCrmFilterOptions();

  // Local optimistic state (null = use server state)
  const [localColumns, setLocalColumns] = useState<ColumnPref[] | null>(null);

  // Track last known good server state for rollback
  const lastGoodPrefsRef = useRef<ColumnPref[]>([]);
  useEffect(() => {
    if (prefsData?.columns) {
      lastGoodPrefsRef.current = prefsData.columns;
    }
  }, [prefsData]);

  // Clear local optimistic state when agent changes so we don't bleed
  // stale column data from one agent into another.
  useEffect(() => {
    setLocalColumns(null);
  }, [agentType]);

  // Saving state
  const [isSaving, setIsSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingColumnsRef = useRef<ColumnPref[] | undefined>(undefined);
  const pendingViewKeyRef = useRef<string | undefined>(undefined);

  // Mutation — includes viewKey for per-agent scoping
  const saveMutation = useMutation({
    mutationFn: (payload: { columns: ColumnPref[]; viewKey: string }) =>
      apiPut('/api/findings/column-preferences', payload),
    onSuccess: (_data, variables) => {
      lastGoodPrefsRef.current = variables.columns;
      queryClient.invalidateQueries({
        queryKey: queryKeys.findings.columnPreferences(agentType),
      });
      setIsSaving(false);
      setSavedAt(new Date());
    },
    onError: () => {
      // Revert to last known good server state
      setLocalColumns(lastGoodPrefsRef.current.length > 0 ? lastGoodPrefsRef.current : null);
      setIsSaving(false);
      toast({
        title: 'Failed to save',
        description: 'Column preferences could not be saved. Reverted to last saved state.',
        variant: 'destructive',
      });
    },
  });

  // Stable ref so the agentType cleanup effect can flush.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const saveMutationRef = useRef<(payload: any) => void>(null!);
  saveMutationRef.current = saveMutation.mutate;

  // Flush pending column save for the OLD agent on agent switch, then clear.
  useEffect(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      if (pendingColumnsRef.current !== undefined && pendingViewKeyRef.current) {
        saveMutationRef.current({
          columns: pendingColumnsRef.current,
          viewKey: pendingViewKeyRef.current,
        });
      }
      pendingColumnsRef.current = undefined;
      pendingViewKeyRef.current = undefined;
      setIsSaving(false);
    }
  }, [agentType]);

  // Debounced save — captures viewKey at CALL time so agent switches
  // don't corrupt the wrong agent's column preferences.
  // Uses saveMutationRef (not saveMutation directly) so the callback identity
  // is stable and doesn't cause re-renders to trigger extra saves.
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;

  const debouncedSave = useCallback(
    (columns: ColumnPref[]) => {
      const capturedViewKey = viewKeyRef.current;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      pendingColumnsRef.current = columns;
      pendingViewKeyRef.current = capturedViewKey;
      setIsSaving(true);
      saveTimerRef.current = setTimeout(() => {
        pendingColumnsRef.current = undefined;
        pendingViewKeyRef.current = undefined;
        saveMutationRef.current({ columns, viewKey: capturedViewKey });
      }, 500);
    },
    [] // stable — uses refs for mutable values
  );

  // Flush pending column save on unmount (don't lose changes when navigating away)
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        if (pendingColumnsRef.current !== undefined && pendingViewKeyRef.current) {
          saveMutationRef.current({
            columns: pendingColumnsRef.current,
            viewKey: pendingViewKeyRef.current,
          });
          pendingColumnsRef.current = undefined;
          pendingViewKeyRef.current = undefined;
        }
      }
    };
  }, []);

  // Effective preferences (local optimistic > server)
  const effectivePrefs: ColumnPref[] = useMemo(
    () => localColumns ?? prefsData?.columns ?? [],
    [localColumns, prefsData?.columns]
  );

  // ─── Resolve columns ───────────────────────────────────────────────

  const resolvedColumns: ResolvedColumn[] = useMemo(() => {
    // Return defaults during initial load to prevent empty table
    if (prefsLoading && effectivePrefs.length === 0) {
      return DEFAULT_COLUMNS;
    }

    const customFields = columnFieldsData?.fields ?? [];

    // Build a map of all available column definitions
    const allDefs = new Map<string, ColumnDefinition>();
    for (const col of STANDARD_COLUMNS) {
      allDefs.set(col.key, col);
    }
    for (const field of customFields) {
      const isDealAgent = agentType.includes('deal');
      const isLeadAgent = agentType.includes('lead');
      if (field.entity_type === 'deal' && !isDealAgent) continue;
      if (field.entity_type === 'lead' && !isLeadAgent) continue;
      allDefs.set(field.key, createCustomColumn(field));
    }

    // Add native addable columns (reuse createCustomColumn via adapter).
    // Pass CRM enum options for label resolution (e.g. 'native.deal.stage' → options from 'deal.stage').
    const nativeCols: NativeColumnDef[] = agentType.includes('lead')
      ? NATIVE_LEAD_COLUMNS
      : NATIVE_DEAL_COLUMNS;
    for (const native of nativeCols) {
      if (!allDefs.has(native.key)) {
        const optionsKey = native.key.replace(/^native\./, '');
        const options = crmEnumOptions[optionsKey] ?? null;
        const col = {
          ...createCustomColumn(nativeToCustomField(native, options)),
          minWidth: native.minWidth,
        };
        allDefs.set(native.key, col);
      }
    }

    // Add owner addable columns (read from top-level Finding fields)
    for (const ownerDef of OWNER_ADDABLE_COLUMNS) {
      if (!allDefs.has(ownerDef.key)) {
        allDefs.set(ownerDef.key, createOwnerColumn(ownerDef));
      }
    }

    // If user has saved preferences, use that order
    if (effectivePrefs.length > 0) {
      const result: ResolvedColumn[] = [];
      const seen = new Set<string>();

      for (const pref of effectivePrefs) {
        const def = allDefs.get(pref.key);
        if (!def) continue; // field was un-imported or doesn't exist
        result.push({ ...def, visible: pref.visible });
        seen.add(pref.key);
      }

      // Add any standard columns not in saved prefs (new columns added after save)
      for (const col of STANDARD_COLUMNS) {
        if (!seen.has(col.key)) {
          result.push({ ...col, visible: true });
        }
      }

      return result;
    }

    // Default: all standard columns visible
    return DEFAULT_COLUMNS;
  }, [effectivePrefs, columnFieldsData, agentType, prefsLoading, crmEnumOptions]);

  const visibleColumns = useMemo(() => resolvedColumns.filter((c) => c.visible), [resolvedColumns]);

  // ─── Addable columns (sectioned for picker) ───────────────────────

  const addableColumns: AddableSection[] = useMemo(() => {
    const existingKeys = new Set(resolvedColumns.map((c) => c.key));
    const sections: AddableSection[] = [];

    // Section 1: All hidden columns (standard, native, or custom — any column
    // that's in resolvedColumns with visible: false and is hideable)
    const hiddenColumns = resolvedColumns.filter((c) => !c.visible && c.hideable);
    if (hiddenColumns.length > 0) {
      sections.push({
        label: 'Hidden Columns',
        items: hiddenColumns.map((c) => ({ key: c.key, label: c.label || c.key })),
      });
    }

    // Section 2: Native entity columns (filtered by agent type)
    // Exclude if already in resolvedColumns (visible or hidden — hidden ones
    // are shown in the "Hidden Columns" section above)
    const isLeadAgent = agentType.includes('lead');
    const nativeColDefs: NativeColumnDef[] = isLeadAgent
      ? NATIVE_LEAD_COLUMNS
      : NATIVE_DEAL_COLUMNS;
    const nativeSection = isLeadAgent ? 'Lead' : 'Deal';
    const addableNatives = nativeColDefs.filter((n) => !existingKeys.has(n.key));
    if (addableNatives.length > 0) {
      sections.push({
        label: nativeSection,
        items: addableNatives.map((n) => ({
          key: n.key,
          label: n.label,
          entityType: n.entityType,
        })),
      });
    }

    // Section 3: Owner columns (Owner Name, Owner Initials, Team)
    const addableOwner = OWNER_ADDABLE_COLUMNS.filter((o) => !existingKeys.has(o.key));
    if (addableOwner.length > 0) {
      sections.push({
        label: 'Owner',
        items: addableOwner.map((o) => ({ key: o.key, label: o.label })),
      });
    }

    // Section 4+: Custom fields from API, grouped by their group field
    // Exclude columns already in resolvedColumns (visible or hidden — hidden
    // ones appear in the "Hidden Columns" section above)
    const customFields = (columnFieldsData?.fields ?? []).filter((f) => {
      if (f.entity_type === 'deal' && isLeadAgent) return false;
      if (f.entity_type === 'lead' && !isLeadAgent) return false;
      if (existingKeys.has(f.key)) return false;
      return true;
    });

    const grouped = new Map<string, AddableItem[]>();
    for (const f of customFields) {
      const group = f.group;
      if (!grouped.has(group)) grouped.set(group, []);
      grouped.get(group)!.push({ key: f.key, label: f.label, entityType: f.entity_type });
    }
    for (const [label, items] of grouped) {
      sections.push({ label, items });
    }

    return sections;
  }, [resolvedColumns, columnFieldsData, agentType]);

  // ─── Mutation helpers ──────────────────────────────────────────────

  const updateAndSave = useCallback(
    (newPrefs: ColumnPref[]) => {
      setLocalColumns(newPrefs);
      debouncedSave(newPrefs);
    },
    [debouncedSave]
  );

  const currentPrefs = useCallback(
    (): ColumnPref[] => resolvedColumns.map((c) => ({ key: c.key, visible: c.visible })),
    [resolvedColumns]
  );

  const toggleVisibility = useCallback(
    (key: string) => {
      const prefs = currentPrefs();
      const target = prefs.find((p) => p.key === key);
      if (!target) return;

      // Minimum visibility guard: don't hide the last visible hideable column
      if (target.visible) {
        const col = resolvedColumns.find((c) => c.key === key);
        if (col?.hideable) {
          const visibleHideableCount = resolvedColumns.filter(
            (c) => c.hideable && c.visible
          ).length;
          if (visibleHideableCount <= 1) {
            toast({
              title: 'Cannot hide column',
              description: 'At least one column must be visible.',
            });
            return;
          }
        }
      }

      const updated = prefs.map((p) => (p.key === key ? { ...p, visible: !p.visible } : p));
      updateAndSave(updated);
    },
    [currentPrefs, resolvedColumns, updateAndSave, toast]
  );

  const reorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      const prefs = [...currentPrefs()];
      const [moved] = prefs.splice(fromIndex, 1);
      prefs.splice(toIndex, 0, moved);
      updateAndSave(prefs);
    },
    [currentPrefs, updateAndSave]
  );

  const moveColumn = useCallback(
    (key: string, direction: 'left' | 'right') => {
      const prefs = currentPrefs();
      const idx = prefs.findIndex((p) => p.key === key);
      if (idx === -1) return;
      const targetIdx = direction === 'left' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prefs.length) return;
      const newPrefs = [...prefs];
      [newPrefs[idx], newPrefs[targetIdx]] = [newPrefs[targetIdx], newPrefs[idx]];
      updateAndSave(newPrefs);
    },
    [currentPrefs, updateAndSave]
  );

  const addColumn = useCallback(
    (key: string) => {
      const prefs = currentPrefs();
      const existing = prefs.find((p) => p.key === key);

      if (existing) {
        // Column exists in prefs but might be hidden — make it visible
        if (!existing.visible) {
          const updated = prefs.map((p) => (p.key === key ? { ...p, visible: true } : p));
          updateAndSave(updated);
        }
        // If already visible, no-op
        return;
      }

      // New column: insert before actions
      const actionsIdx = prefs.findIndex((p) => p.key === 'actions');
      const insertIdx = actionsIdx >= 0 ? actionsIdx : prefs.length;
      const newPrefs = [...prefs];
      newPrefs.splice(insertIdx, 0, { key, visible: true });
      updateAndSave(newPrefs);
    },
    [currentPrefs, updateAndSave]
  );

  const removeColumn = useCallback(
    (key: string) => {
      const prefs = currentPrefs().filter((p) => p.key !== key);
      updateAndSave(prefs);
    },
    [currentPrefs, updateAndSave]
  );

  // Clear savedAt after 1.5s
  useEffect(() => {
    if (!savedAt) return;
    const timer = setTimeout(() => setSavedAt(null), 1500);
    return () => clearTimeout(timer);
  }, [savedAt]);

  return {
    resolvedColumns,
    visibleColumns,
    addableColumns,
    reorder,
    moveColumn,
    toggleVisibility,
    addColumn,
    removeColumn,
    isSaving,
    savedAt,
  };
}
