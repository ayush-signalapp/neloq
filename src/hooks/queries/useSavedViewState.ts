/**
 * useSavedViewState — Per-agent persisted filter preferences.
 *
 * Fetches the agent-specific view state from the column-preferences endpoint
 * using viewKey='findings:{agentType}'. Saves are debounced at 1000ms.
 *
 * The initial value is captured once on first resolution per agentType and
 * frozen via ref so that subsequent re-fetches don't re-trigger restore logic.
 * A state flag (`isResolved`) guarantees a re-render when available.
 *
 * On unmount, any pending debounced save is flushed immediately so changes
 * aren't lost when the user navigates away.
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPut } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { useAuth } from '@/contexts/AuthContext';
import type { PersistedViewState } from './useColumnConfig';

type ViewStateResponse = {
  columns: unknown[];
  viewState: PersistedViewState | null;
};

export function useSavedViewState(agentType: string) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingStateRef = useRef<PersistedViewState | null | undefined>(undefined);
  const pendingViewKeyRef = useRef<string | undefined>(undefined);
  const viewKey = `findings:${agentType}`;

  // State flag guarantees a re-render when the initial value is captured.
  const [isResolved, setIsResolved] = useState(false);
  const initialViewStateRef = useRef<PersistedViewState | null>(null);

  // Stable ref to saveMutation for use in the agentType cleanup effect.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const saveMutationRef = useRef<(payload: any) => void>(null!);

  // Reset when agentType changes (component stays mounted on agent switch).
  // Flush any pending save for the OLD agent before resetting.
  useEffect(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      if (pendingStateRef.current !== undefined && pendingViewKeyRef.current) {
        saveMutationRef.current({
          viewKey: pendingViewKeyRef.current,
          viewState: pendingStateRef.current,
        });
      }
      pendingStateRef.current = undefined;
      pendingViewKeyRef.current = undefined;
    }
    setIsResolved(false);
    initialViewStateRef.current = null;
  }, [agentType]);

  // Own fetch — separate from useColumnConfig's column query.
  const { data: fetchedViewState, isLoading } = useQuery({
    queryKey: queryKeys.findings.viewState(agentType),
    queryFn: () =>
      apiGet<ViewStateResponse>(
        `/api/findings/column-preferences?viewKey=${encodeURIComponent(viewKey)}`
      ),
    select: (d) => d.viewState ?? null,
    staleTime: 5 * 60 * 1000,
    enabled: !!session,
  });

  // Capture the first resolved value and freeze it.
  useEffect(() => {
    if (isResolved || isLoading || fetchedViewState === undefined) return;
    initialViewStateRef.current = fetchedViewState;
    setIsResolved(true);
  }, [isResolved, isLoading, fetchedViewState]);

  const saveMutation = useMutation({
    mutationFn: (payload: { viewKey: string; viewState: PersistedViewState | null }) =>
      apiPut('/api/findings/column-preferences', payload),
    onSuccess: (_data, variables) => {
      // Update the cache directly with what we just saved so subsequent mounts
      // see fresh data. Using setQueryData (not invalidateQueries) avoids a
      // refetch→resolve→auto-save→refetch infinite loop.
      queryClient.setQueryData(
        queryKeys.findings.viewState(agentType),
        (old: ViewStateResponse | undefined) => ({
          columns: old?.columns ?? [],
          viewState: variables.viewState,
        })
      );
    },
    onError: (err) => {
      console.error('[useSavedViewState] Failed to save view state:', err);
    },
  });

  // Keep saveMutationRef in sync so the agentType cleanup effect can flush.
  saveMutationRef.current = saveMutation.mutate;

  // Debounced save (1000ms — filter changes come in bursts).
  // Captures viewKey at CALL time (not fire time) so agent switches don't
  // corrupt the wrong agent's saved state.
  // Uses saveMutationRef (not saveMutation directly) so the callback identity
  // is stable and doesn't cause the auto-save effect to re-fire every render.
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;

  const saveViewState = useCallback(
    (state: PersistedViewState | null) => {
      const capturedViewKey = viewKeyRef.current;
      pendingStateRef.current = state;
      pendingViewKeyRef.current = capturedViewKey;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        pendingStateRef.current = undefined;
        pendingViewKeyRef.current = undefined;
        saveMutationRef.current({ viewKey: capturedViewKey, viewState: state });
      }, 1000);
    },
    [] // stable — uses refs for mutable values
  );

  // Flush pending save on unmount (don't lose changes when navigating away).
  // React Query mutations survive unmount — fire-and-forget.
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        if (pendingStateRef.current !== undefined && pendingViewKeyRef.current) {
          saveMutationRef.current({
            viewKey: pendingViewKeyRef.current,
            viewState: pendingStateRef.current,
          });
          pendingStateRef.current = undefined;
          pendingViewKeyRef.current = undefined;
        }
      }
    };
  }, []);

  return {
    savedViewState: initialViewStateRef.current,
    isResolved,
    saveViewState,
    isLoading,
  };
}
