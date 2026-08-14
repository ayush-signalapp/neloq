import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { User, Briefcase, Building, Loader2, Settings2, Check, ChevronsUpDown } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { supabase } from '@/integrations/supabase/client';
import { Sentry } from '@/lib/sentry';
import { toast } from 'sonner';
import { devLog } from '@/lib/utils';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithAuth } from '@/lib/api';
import { FieldMappingModal } from '@/components/settings/FieldMappingModal';

// Native backend API endpoints
const SAVE_SELECTIONS_URL = '/api/onboarding/save-selections';

const OnboardingAnalysisResult = () => {
  const navigate = useNavigate();
  const { workspaceId, refreshOnboardingStep, onboardingStep, isLoading } = useAuth();

  // Route guard: redirect based on onboarding step
  useEffect(() => {
    if (isLoading) return;

    if (onboardingStep === 'completed') {
      navigate('/home', { replace: true });
    } else if (onboardingStep === 'connect_crm') {
      // User hasn't completed OAuth yet
      navigate('/onboarding/connect-crm', { replace: true });
    }
  }, [onboardingStep, isLoading, navigate]);
  const [status, setStatus] = useState<'loading' | 'complete'>('loading');
  const [hasTimedOut, setHasTimedOut] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Total CRM counts (unfiltered) for display
  const [totalLeadsCount, setTotalLeadsCount] = useState(0);
  const [totalDealsCount, setTotalDealsCount] = useState(0);
  const [dealAttributeCount, setDealAttributeCount] = useState(0);
  const [leadAttributeCount, setLeadAttributeCount] = useState(0);
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);

  // Team selection state (inline, not modal)
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [teamComboOpen, setTeamComboOpen] = useState(false);
  const [teamSelectionMode, setTeamSelectionMode] = useState<'all' | 'selected'>('all');

  // Activity selection state - loaded from onboarding_cache
  const [monitoredActivities, setMonitoredActivities] = useState<
    Array<{
      type: string;
      label: string;
      is_human: boolean;
    }>
  >([]);
  const [selectedActivities, setSelectedActivities] = useState<string[]>([]);
  const [activityComboOpen, setActivityComboOpen] = useState(false);
  const [fieldMappingOpen, setFieldMappingOpen] = useState(false);

  // Get available activities from fetched activity types
  const availableActivities = monitoredActivities.map((a) => a.label);

  // Auto-trigger workflow if integration exists but cache is incomplete
  useEffect(() => {
    if (!workspaceId || onboardingStep === 'connect_crm') return;

    const checkAndTrigger = async () => {
      try {
        const { data: integration } = await supabase
          .from('integrations')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('provider', 'hubspot')
          .maybeSingle();

        if (!integration) {
          navigate('/onboarding/connect-crm');
          return;
        }

        const { data: settings } = await supabase
          .from('workspace_settings')
          .select('onboarding_cache')
          .eq('workspace_id', workspaceId)
          .single();

        const cache = settings?.onboarding_cache as { status?: string } | null;
        const isComplete = cache?.status === 'complete';

        if (!isComplete) {
          devLog.log('Auto-triggering analysis workflow...');
          await fetchWithAuth('/api/onboarding/trigger-analysis', {
            method: 'POST',
          });
        }
      } catch (error) {
        devLog.error('Error in auto-trigger check:', error);
      }
    };

    checkAndTrigger();
  }, [workspaceId, onboardingStep, navigate]);

  // Check for existing data, set up realtime subscription + polling fallback
  useEffect(() => {
    if (!workspaceId || onboardingStep === 'connect_crm') return;

    let channel: ReturnType<typeof supabase.channel> | null = null;
    let pollInterval: NodeJS.Timeout | null = null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const processCache = (rawCache: any): boolean => {
      devLog.log('[Analysis Result] processCache called', {
        hasRawCache: !!rawCache,
        rawCacheType: typeof rawCache,
        rawCacheKeys: rawCache && typeof rawCache === 'object' ? Object.keys(rawCache) : [],
      });

      if (!rawCache) {
        devLog.warn('[Analysis Result] processCache: No rawCache provided');
        return false;
      }

      let cache = rawCache;
      if (typeof rawCache === 'string') {
        try {
          cache = JSON.parse(rawCache);
        } catch (error) {
          devLog.error('Failed to parse onboarding_cache:', error);
          return false;
        }
      }

      const isReady = cache?.status === 'complete';

      devLog.log('[Analysis Result] Cache ready check', {
        isReady,
        cacheStatus: cache?.status,
        hasCache: !!cache,
        cacheKeys: cache ? Object.keys(cache) : [],
      });

      if (isReady) {
        // Extract total CRM counts (unfiltered) for display
        const totalLeadsNum = Number(cache.total_leads_count) || 0;
        const totalDealsNum = Number(cache.total_deals_count) || 0;
        setTotalLeadsCount(totalLeadsNum);
        setTotalDealsCount(totalDealsNum);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setDealAttributeCount(Number((cache as any).deal_attribute_count) || 0);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setLeadAttributeCount(Number((cache as any).lead_attribute_count) || 0);

        devLog.log('[Analysis Result] Extracted counts', {
          totalLeadsNum,
          totalDealsNum,
        });

        // Extract teams from cache
        const teamsArray = cache.teams || [];
        if (Array.isArray(teamsArray) && teamsArray.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          setTeams(teamsArray.map((t: any) => ({ id: t.id, name: t.name })));
        } else {
          setTeams([]);
        }

        // Extract activity types from cache
        const activityTypesArray = cache.activity_types || [];
        if (Array.isArray(activityTypesArray) && activityTypesArray.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const activities = activityTypesArray.map((at: any) => ({
            type: at.type,
            label: at.label,
            is_human: at.is_human ?? false,
          }));
          setMonitoredActivities(activities);

          // Set initially selected activities (those with is_human: true)
          if (selectedActivities.length === 0) {
            const humanActivities = activities
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              .filter((a: any) => a.is_human === true)
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              .map((a: any) => a.label);
            setSelectedActivities(humanActivities);
          }
        }

        setStatus('complete');
        return true;
      }
      return false;
    };

    const checkData = async () => {
      const { data, error } = await supabase
        .from('workspace_settings')
        .select('onboarding_cache')
        .eq('workspace_id', workspaceId)
        .maybeSingle();

      if (error) {
        devLog.error('[Analysis Result] Polling error:', error);
        return;
      }

      devLog.log('[Analysis Result] Polling result', {
        hasData: !!data,
        hasCache: !!data?.onboarding_cache,
        cacheType: typeof data?.onboarding_cache,
      });

      if (data?.onboarding_cache) {
        processCache(data.onboarding_cache);
      } else {
        devLog.warn('[Analysis Result] No onboarding_cache in polling result');
      }
    };

    checkData();

    pollInterval = setInterval(() => {
      if (status !== 'complete') {
        devLog.log('Polling for onboarding data...');
        checkData();
      }
    }, 3000);

    channel = supabase
      .channel(`onboarding-listener-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'workspace_settings',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          processCache((payload.new as any).onboarding_cache);
        }
      )
      .subscribe((subscriptionStatus, err) => {
        if (subscriptionStatus === 'CHANNEL_ERROR' || subscriptionStatus === 'TIMED_OUT') {
          Sentry.captureException(err ?? new Error(`Realtime subscription ${subscriptionStatus}`), {
            tags: { page: 'OnboardingAnalysisResult', channel: 'onboarding-listener' },
          });
        }
      });

    return () => {
      if (pollInterval) {
        clearInterval(pollInterval);
      }
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [workspaceId, onboardingStep, status, selectedActivities.length]);

  // Timeout logic - 60 seconds
  useEffect(() => {
    if (status === 'complete') return;

    const timeoutId = setTimeout(() => {
      if (status === 'loading') {
        Sentry.captureMessage('Onboarding analysis poll timeout — user stuck', {
          level: 'warning',
          tags: { page: 'OnboardingAnalysisResult' },
          extra: { workspaceId, waitedSeconds: 60 },
        });
        setHasTimedOut(true);
      }
    }, 60000);

    return () => clearTimeout(timeoutId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const handleContinue = async () => {
    setIsSaving(true);

    try {
      // ========================================================================
      // STEP 1: Prepare data to save
      // ========================================================================
      const teamsToSave =
        teamSelectionMode === 'all' ? teams : teams.filter((t) => selectedTeamIds.includes(t.id));

      const activityTypesToSave = monitoredActivities.map((activity) => ({
        ...activity,
        is_human: selectedActivities.includes(activity.label),
      }));

      // ========================================================================
      // STEP 2: Save teams and activity types via backend API (bypasses RLS)
      // ========================================================================
      devLog.log('[handleContinue] Saving selections:', {
        teamsCount: teamsToSave.length,
        teams: teamsToSave,
        activityTypesCount: activityTypesToSave.length,
        team_scope: teamSelectionMode,
      });

      const saveResponse = await fetchWithAuth(SAVE_SELECTIONS_URL, {
        method: 'POST',
        body: JSON.stringify({
          teams: teamsToSave,
          activity_types: activityTypesToSave,
          team_scope: teamSelectionMode, // 'all' or 'selected'
        }),
      });

      devLog.log('[handleContinue] Save response status:', saveResponse.status);

      if (!saveResponse.ok) {
        const errorData = await saveResponse.json().catch(() => ({}));
        devLog.error('[handleContinue] Save failed:', errorData);
        throw new Error('Failed to save selections');
      }

      const saveResult = await saveResponse.json();
      devLog.log('[handleContinue] Save result:', saveResult);

      // Build team scope from inline selection
      const teamScope = {
        mode: teamSelectionMode,
        included_ids: teamSelectionMode === 'selected' ? selectedTeamIds : [],
      };

      // Update onboarding_step to risk_calibration
      await supabase
        .from('workspace_settings')
        .update({ onboarding_step: 'risk_calibration' })
        .eq('workspace_id', workspaceId);

      // Refresh the context so routing stays in sync
      await refreshOnboardingStep();

      // Navigate to Step 3 (Meet Your Agents) with all necessary data
      navigate('/onboarding/meet-your-agents', {
        state: {
          teams: teamsToSave,
          teamScope,
          selectedActivities,
        },
      });
    } catch (error) {
      devLog.error('Error in handleContinue:', error);
      toast.error('Failed to save configuration. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-muted">
      <div className="flex items-center justify-center min-h-screen p-6">
        <div className="w-full max-w-2xl">
          {/* Main Card */}
          <div className="bg-background rounded-lg shadow-sm border border-border p-6">
            {/* Header */}
            <div className="flex flex-col items-center text-center mb-6">
              <div className="w-12 h-12 rounded-lg bg-primary flex items-center justify-center mb-4">
                <Settings2 className="w-6 h-6 text-primary-foreground" />
              </div>
              <h1 className="text-2xl font-bold text-foreground tracking-tight mb-2">
                {hasTimedOut
                  ? 'Connection Timed Out'
                  : status === 'loading'
                    ? 'Scanning your CRM...'
                    : "Here's what we found"}
              </h1>

              {hasTimedOut ? (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground max-w-md leading-relaxed">
                    The analysis is taking longer than expected. You can retry or go back.
                  </p>
                  <div className="flex gap-2 justify-center">
                    <Button
                      onClick={async () => {
                        try {
                          setHasTimedOut(false);
                          setStatus('loading');
                          const response = await fetchWithAuth('/api/onboarding/trigger-analysis', {
                            method: 'POST',
                          });

                          if (!response.ok) {
                            throw new Error('Failed to trigger analysis');
                          }

                          toast.success('Analysis restarted');
                        } catch (error) {
                          devLog.error('Retry analysis error:', error);
                          toast.error('Failed to retry. Please try again.');
                          setHasTimedOut(true);
                          setStatus('loading');
                        }
                      }}
                    >
                      Retry Analysis
                    </Button>
                    <Button
                      variant="outline"
                      onClick={async () => {
                        try {
                          const response = await fetchWithAuth('/api/onboarding/disconnect', {
                            method: 'POST',
                          });
                          if (!response.ok) {
                            devLog.error('Disconnect API failed:', response.status);
                          }
                          await refreshOnboardingStep();
                        } catch (error) {
                          devLog.error('Disconnect error:', error);
                        }
                        navigate('/onboarding/connect-crm');
                      }}
                    >
                      Go Back
                    </Button>
                  </div>
                </div>
              ) : status === 'loading' ? (
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Connecting to your CRM and analyzing your data.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Configure what to monitor below.</p>
              )}
            </div>

            {/* Loading State */}
            {status === 'loading' && !hasTimedOut && (
              <div className="space-y-6">
                {/* Loading spinner */}
                <div className="flex flex-col items-center justify-center py-8">
                  <Loader2 className="w-8 h-8 animate-spin text-muted-foreground mb-4" />
                  <p className="text-sm text-muted-foreground">Deciphering your CRM patterns...</p>
                </div>

                {/* Skeleton stats row */}
                <div className="flex items-center justify-center gap-6 p-4 bg-muted rounded-lg">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-border animate-pulse" />
                    <div className="space-y-2">
                      <div className="h-5 w-12 bg-border rounded animate-pulse" />
                      <div className="h-3 w-8 bg-border rounded animate-pulse" />
                    </div>
                  </div>
                  <div className="h-8 w-px bg-border" />
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-border animate-pulse" />
                    <div className="space-y-2">
                      <div className="h-5 w-12 bg-border rounded animate-pulse" />
                      <div className="h-3 w-8 bg-border rounded animate-pulse" />
                    </div>
                  </div>
                  <div className="h-8 w-px bg-border" />
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-border animate-pulse" />
                    <div className="space-y-2">
                      <div className="h-5 w-12 bg-border rounded animate-pulse" />
                      <div className="h-3 w-8 bg-border rounded animate-pulse" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Stats Row */}
            {status === 'complete' && !hasTimedOut && (
              <>
                <div className="flex items-center justify-center gap-6 mb-6 p-4 bg-muted rounded-lg">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-primary flex items-center justify-center">
                      <Briefcase className="w-4 h-4 text-primary-foreground" />
                    </div>
                    <div>
                      <div className="text-xl font-bold text-foreground tabular-nums">
                        {totalDealsCount.toLocaleString()}
                      </div>
                      <div className="text-xs text-muted-foreground">Deals</div>
                    </div>
                  </div>

                  <div className="h-8 w-px bg-border" />

                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-primary flex items-center justify-center">
                      <User className="w-4 h-4 text-primary-foreground" />
                    </div>
                    <div>
                      <div className="text-xl font-bold text-foreground tabular-nums">
                        {totalLeadsCount.toLocaleString()}
                      </div>
                      <div className="text-xs text-muted-foreground">Leads</div>
                    </div>
                  </div>

                  <div className="h-8 w-px bg-border" />

                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-primary flex items-center justify-center">
                      <Building className="w-4 h-4 text-primary-foreground" />
                    </div>
                    <div>
                      <div className="text-xl font-bold text-foreground tabular-nums">
                        {teams.length > 0 ? teams.length : 'All'}
                      </div>
                      <div className="text-xs text-muted-foreground">Teams</div>
                    </div>
                  </div>
                </div>

                {/* Configuration Section */}
                <div className="space-y-6 mb-6">
                  {/* Team Selection - Inline */}
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-foreground">Team scope</p>
                      <p className="text-xs text-muted-foreground">
                        Select which teams to include in your analysis.
                      </p>
                    </div>

                    {/* Team Multi-Select */}
                    {teams.length > 0 ? (
                      <Popover open={teamComboOpen} onOpenChange={setTeamComboOpen}>
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            role="combobox"
                            aria-expanded={teamComboOpen}
                            className="w-auto min-w-[200px] justify-between"
                          >
                            {teamSelectionMode === 'all'
                              ? 'All teams'
                              : selectedTeamIds.length > 0
                                ? `${selectedTeamIds.length} team${selectedTeamIds.length === 1 ? '' : 's'} selected`
                                : 'Select teams...'}
                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent
                          className="w-[280px] p-0 bg-background shadow-lg"
                          align="start"
                        >
                          <Command>
                            <CommandInput placeholder="Search teams..." />
                            <CommandEmpty>No team found.</CommandEmpty>
                            <CommandGroup>
                              {/* All Teams option */}
                              <CommandItem
                                value="__all__"
                                onSelect={() => {
                                  setTeamSelectionMode('all');
                                  setSelectedTeamIds([]);
                                  setTeamComboOpen(false);
                                }}
                                className="cursor-pointer"
                              >
                                <div className="flex items-center gap-2">
                                  <div
                                    className={cn(
                                      'h-4 w-4 border rounded flex items-center justify-center transition-colors',
                                      teamSelectionMode === 'all'
                                        ? 'bg-primary border-primary'
                                        : 'border-border bg-background'
                                    )}
                                  >
                                    {teamSelectionMode === 'all' && (
                                      <Check className="h-3 w-3 text-primary-foreground" />
                                    )}
                                  </div>
                                  <span className="font-medium">All Teams</span>
                                </div>
                              </CommandItem>

                              {/* Individual teams */}
                              {teams.map((team) => (
                                <CommandItem
                                  key={team.id}
                                  value={team.name}
                                  onSelect={() => {
                                    setTeamSelectionMode('selected');
                                    const newSelection = selectedTeamIds.includes(team.id)
                                      ? selectedTeamIds.filter((id) => id !== team.id)
                                      : [...selectedTeamIds, team.id];
                                    setSelectedTeamIds(newSelection);
                                    // If no teams selected, go back to 'all'
                                    if (newSelection.length === 0) {
                                      setTeamSelectionMode('all');
                                    }
                                  }}
                                  className="cursor-pointer"
                                >
                                  <div className="flex items-center gap-2">
                                    <div
                                      className={cn(
                                        'h-4 w-4 border rounded flex items-center justify-center transition-colors',
                                        teamSelectionMode === 'selected' &&
                                          selectedTeamIds.includes(team.id)
                                          ? 'bg-primary border-primary'
                                          : 'border-border bg-background'
                                      )}
                                    >
                                      {teamSelectionMode === 'selected' &&
                                        selectedTeamIds.includes(team.id) && (
                                          <Check className="h-3 w-3 text-primary-foreground" />
                                        )}
                                    </div>
                                    <span>{team.name}</span>
                                  </div>
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </Command>
                        </PopoverContent>
                      </Popover>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        All teams (no teams found in CRM)
                      </p>
                    )}

                    {/* Selected Teams Display */}
                    {teamSelectionMode === 'selected' && selectedTeamIds.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {selectedTeamIds.map((teamId) => {
                          const team = teams.find((t) => t.id === teamId);
                          if (!team) return null;
                          return (
                            <div
                              key={teamId}
                              className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-700 rounded-md text-xs font-medium"
                            >
                              <span>{team.name}</span>
                              <button
                                onClick={() => {
                                  const newSelection = selectedTeamIds.filter(
                                    (id) => id !== teamId
                                  );
                                  setSelectedTeamIds(newSelection);
                                  if (newSelection.length === 0) {
                                    setTeamSelectionMode('all');
                                  }
                                }}
                                className="ml-1 text-slate-400 hover:text-slate-600 transition-colors"
                              >
                                ×
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Divider */}
                  <div className="border-t border-border" />

                  {/* Activity Selection */}
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-foreground">Activity types</p>
                      <p className="text-xs text-muted-foreground">
                        Select the human touchpoints that indicate deal engagement.
                      </p>
                    </div>

                    {/* Activity Multi-Select */}
                    <Popover open={activityComboOpen} onOpenChange={setActivityComboOpen}>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          role="combobox"
                          aria-expanded={activityComboOpen}
                          className="w-auto min-w-[200px] justify-between"
                        >
                          {selectedActivities.length > 0
                            ? `${selectedActivities.length} activities selected`
                            : 'Select activities...'}
                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        className="w-[280px] p-0 bg-background shadow-lg"
                        align="start"
                      >
                        <Command>
                          <CommandInput placeholder="Search activities..." />
                          <CommandEmpty>No activity found.</CommandEmpty>
                          <CommandGroup>
                            {availableActivities.map((activity) => (
                              <CommandItem
                                key={activity}
                                value={activity}
                                onSelect={() => {
                                  const newSelection = selectedActivities.includes(activity)
                                    ? selectedActivities.filter((a) => a !== activity)
                                    : [...selectedActivities, activity];
                                  setSelectedActivities(newSelection);
                                }}
                                className="cursor-pointer"
                              >
                                <div className="flex items-center gap-2">
                                  <div
                                    className={cn(
                                      'h-4 w-4 border rounded flex items-center justify-center transition-colors',
                                      selectedActivities.includes(activity)
                                        ? 'bg-primary border-primary'
                                        : 'border-border bg-background'
                                    )}
                                  >
                                    {selectedActivities.includes(activity) && (
                                      <Check className="h-3 w-3 text-primary-foreground" />
                                    )}
                                  </div>
                                  <span>{activity}</span>
                                </div>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </Command>
                      </PopoverContent>
                    </Popover>

                    {/* Selected Activities Display */}
                    {selectedActivities.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {selectedActivities.map((activity) => (
                          <div
                            key={activity}
                            className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-700 rounded-md text-xs font-medium"
                          >
                            <span>{activity}</span>
                            <button
                              onClick={() => {
                                setSelectedActivities((prev) => prev.filter((a) => a !== activity));
                              }}
                              className="ml-1 text-slate-400 hover:text-slate-600 transition-colors"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Divider */}
                  <div className="border-t border-border" />

                  {/* CRM Field Configuration */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          CRM Field Configuration
                        </p>
                        <p className="text-xs text-muted-foreground">
                          We identified {dealAttributeCount} deal fields and {leadAttributeCount}{' '}
                          lead fields available for configuration.
                        </p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => setFieldMappingOpen(true)}>
                        <Settings2 className="h-4 w-4 mr-1.5" />
                        Configure
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Field Mapping Modal */}
            <FieldMappingModal open={fieldMappingOpen} onOpenChange={setFieldMappingOpen} />

            {/* Footer */}
            <div className="flex justify-between items-center pt-4 border-t border-border">
              <button
                onClick={() => setDisconnectModalOpen(true)}
                className="text-xs text-muted-foreground hover:text-destructive transition-colors"
              >
                Connect a different account
              </button>
              <Button onClick={handleContinue} disabled={status === 'loading' || isSaving}>
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Continue'
                )}
              </Button>
            </div>
          </div>

          {/* Step indicator */}
          <div className="text-center mt-4">
            <p className="text-xs text-muted-foreground">Step 2 of 3</p>
          </div>
        </div>
      </div>

      {/* Disconnect Warning Modal */}
      <AlertDialog open={disconnectModalOpen} onOpenChange={setDisconnectModalOpen}>
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-bold text-foreground">
              Disconnect Account?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground mt-2">
              All synced data and analysis will be permanently deleted. You will need to reconnect
              to analyse risks.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                try {
                  const response = await fetchWithAuth('/api/onboarding/disconnect', {
                    method: 'POST',
                  });

                  if (!response.ok) {
                    devLog.error('Disconnect API failed:', response.status);
                  }

                  // Refresh AuthContext to pick up the reset onboarding_step
                  await refreshOnboardingStep();
                } catch (error) {
                  devLog.error('Disconnect error:', error);
                }

                navigate('/onboarding/connect-crm');
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Disconnect & Restart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default OnboardingAnalysisResult;
