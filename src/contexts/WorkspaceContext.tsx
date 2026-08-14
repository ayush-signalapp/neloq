import React, { createContext, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { apiGet } from '@/lib/api';

// =============================================================================
// TYPES
// =============================================================================

interface WorkspaceData {
  currency: string;
  timezone: string | null;
  name: string;
}

interface WorkspaceContextType {
  currency: string;
  timezone: string | null;
  workspaceName: string;
  isLoading: boolean;
}

interface SettingsResponse {
  workspace: {
    id: string;
    name: string;
    timezone: string | null;
    currency: string;
  };
}

// =============================================================================
// CONTEXT
// =============================================================================

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

// =============================================================================
// PROVIDER
// =============================================================================

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { workspaceId } = useAuth();
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!workspaceId) {
      setData(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);

    apiGet<SettingsResponse>('/api/settings')
      .then((settings) => {
        setData({
          currency: settings.workspace.currency,
          timezone: settings.workspace.timezone,
          name: settings.workspace.name,
        });
      })
      .catch((err) => {
        console.error('Failed to fetch workspace settings:', err);
        // Fallback to INR if settings fetch fails
        setData({ currency: 'INR', timezone: null, name: '' });
      })
      .finally(() => setIsLoading(false));
  }, [workspaceId]);

  const value: WorkspaceContextType = {
    currency: data?.currency ?? 'INR',
    timezone: data?.timezone ?? null,
    workspaceName: data?.name ?? '',
    isLoading,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

// =============================================================================
// HOOK
// =============================================================================

export function useWorkspace(): WorkspaceContextType {
  const context = useContext(WorkspaceContext);
  if (context === undefined) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
}
