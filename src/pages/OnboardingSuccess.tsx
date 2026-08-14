/**
 * Onboarding Success / Transition Screen
 *
 * Shown after user clicks "Start Monitoring" on the meet-your-agents page.
 * Polls for setup completion, then auto-redirects to /home.
 *
 * Three states:
 * - Processing: Agent avatars with pulsing dots + rotating status text
 * - Complete:   Success checkmark animation + auto-redirect (2.5s)
 * - Error:      Error state with retry/dashboard options
 *
 * Designed to feel like a natural extension of the onboarding flow,
 * using the Neloq design system (Warm Charcoal palette, Plus Jakarta Sans,
 * deep calm agent colors).
 */

import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Check, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { Sentry } from '@/lib/sentry';
import { devLog } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';

// Import agent avatars
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

type SetupStatus = 'processing' | 'complete' | 'error';

// Agent display config for the processing state
const AGENTS = [
  {
    name: 'Atlas',
    avatar: atlasAvatar,
    borderColor: 'border-t-[#475569]', // Slate
  },
  {
    name: 'Iris',
    avatar: irisAvatar,
    borderColor: 'border-t-[#0D7377]', // Ocean
  },
  {
    name: 'Phoenix',
    avatar: phoenixAvatar,
    borderColor: 'border-t-[#5B6B4F]', // Sage
  },
  {
    name: 'Ember',
    avatar: emberAvatar,
    borderColor: 'border-t-[#86198F]', // Berry
  },
];

// Rotating status messages while processing
const PROCESSING_MESSAGES = [
  'Configuring monitoring rules...',
  'Calibrating risk signals...',
  'Setting up deal analysis...',
  'Preparing lead monitoring...',
];

const OnboardingSuccess = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { workspaceId, onboardingStep, isLoading, refreshOnboardingStep } = useAuth();
  const [showCheck, setShowCheck] = useState(false);
  const [status, setStatus] = useState<SetupStatus>('processing');
  const [messageIndex, setMessageIndex] = useState(0);
  const [isFading, setIsFading] = useState(false);

  // Get inngestRunId from navigation state if available
  const navState = location.state as { inngestRunId?: string } | null;

  // Rotate processing messages every 3 seconds
  useEffect(() => {
    if (status !== 'processing') return;

    const interval = setInterval(() => {
      setIsFading(true);
      setTimeout(() => {
        setMessageIndex((prev) => (prev + 1) % PROCESSING_MESSAGES.length);
        setIsFading(false);
      }, 200);
    }, 3000);

    return () => clearInterval(interval);
  }, [status]);

  // Route guard: redirect based on onboarding step
  useEffect(() => {
    if (isLoading) return;

    if (onboardingStep === 'completed' && status !== 'processing') {
      navigate('/home', { replace: true });
    } else if (onboardingStep === 'connect_crm') {
      navigate('/onboarding/connect-crm', { replace: true });
    } else if (onboardingStep === 'import_scope') {
      navigate('/onboarding/import-scope', { replace: true });
    }
  }, [onboardingStep, isLoading, navigate, status]);

  useEffect(() => {
    if (status === 'complete') {
      const animTimer = setTimeout(() => setShowCheck(true), 100);

      // Refresh onboarding step in AuthContext before redirecting,
      // so ProtectedRoute sees 'completed' and allows /home access
      const redirectTimer = setTimeout(async () => {
        await refreshOnboardingStep();
        navigate('/home');
      }, 2500);

      return () => {
        clearTimeout(animTimer);
        clearTimeout(redirectTimer);
      };
    }
  }, [status, navigate, refreshOnboardingStep]);

  // Poll for completion status
  useEffect(() => {
    if (!workspaceId) {
      devLog.error('[OnboardingSuccess] No workspaceId found');
      setStatus('error');
      return;
    }

    devLog.log('[OnboardingSuccess] Polling for completion, workspaceId:', workspaceId);

    const channel = supabase
      .channel(`onboarding-complete-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'workspace_settings',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          const cache = (payload.new as any)?.onboarding_cache;
          const cacheStatus = cache?.status;
          devLog.log('[OnboardingSuccess] Realtime update received:', cacheStatus);
          if (cacheStatus === 'onboarding_complete') {
            setStatus('complete');
          }
        }
      )
      .subscribe((subscriptionStatus, err) => {
        if (subscriptionStatus === 'CHANNEL_ERROR' || subscriptionStatus === 'TIMED_OUT') {
          Sentry.captureException(err ?? new Error(`Realtime subscription ${subscriptionStatus}`), {
            tags: { page: 'OnboardingSuccess', channel: 'onboarding-complete' },
          });
        }
      });

    const pollInterval = setInterval(async () => {
      try {
        const { data, error } = await supabase
          .from('workspace_settings')
          .select('onboarding_cache')
          .eq('workspace_id', workspaceId)
          .single();

        if (error) {
          devLog.error('[OnboardingSuccess] Poll error:', error);
          return;
        }

        const cacheStatus = (data?.onboarding_cache as any)?.status;
        devLog.log('[OnboardingSuccess] Poll result:', cacheStatus);
        if (cacheStatus === 'onboarding_complete') {
          setStatus('complete');
          clearInterval(pollInterval);
        }
      } catch (err) {
        devLog.error('[OnboardingSuccess] Poll exception:', err);
      }
    }, 2000);

    const timeout = setTimeout(() => {
      if (status === 'processing') {
        devLog.warn('[OnboardingSuccess] Timeout reached, setting error status');
        Sentry.captureMessage('Onboarding realtime/poll timeout — user stuck', {
          level: 'warning',
          tags: { page: 'OnboardingSuccess' },
          extra: { workspaceId, waitedSeconds: 120 },
        });
        setStatus('error');
      }
    }, 120000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(pollInterval);
      clearTimeout(timeout);
    };
  }, [workspaceId, status]);

  const handleGoToDashboard = () => {
    navigate('/home');
  };

  const handleRetry = () => {
    navigate('/onboarding/meet-your-agents');
  };

  return (
    <div className="min-h-screen bg-muted flex items-center justify-center p-6">
      <div className="bg-white rounded-xl shadow-sm border border-border p-10 max-w-lg w-full text-center animate-cascade-in">
        {/* ──────────── Processing State ──────────── */}
        {status === 'processing' && (
          <>
            {/* Agent Avatars Row */}
            <div className="flex items-center justify-center gap-3 mb-8">
              {AGENTS.map((agent, index) => (
                <div
                  key={agent.name}
                  className={cn(
                    'flex flex-col items-center gap-2 p-3 rounded-lg border border-border border-t-2 animate-cascade-in',
                    agent.borderColor
                  )}
                  style={{ animationDelay: `${index * 80}ms` }}
                >
                  <img
                    src={agent.avatar}
                    alt={agent.name}
                    className="w-10 h-10 rounded-full object-cover"
                  />
                  <span className="text-xs font-medium text-foreground">{agent.name}</span>
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                  </span>
                </div>
              ))}
            </div>

            {/* Heading */}
            <h1 className="text-2xl font-bold text-foreground tracking-tight mb-2">
              Your agents are getting ready
            </h1>
            <p className="text-sm text-muted-foreground mb-8">
              Setting up your AI team and configuring their monitoring rules. This usually takes
              about 30 seconds.
            </p>

            {/* Rotating Status */}
            <div className="flex items-center justify-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span
                className={cn(
                  'text-sm text-muted-foreground transition-opacity duration-200 ease-out',
                  isFading ? 'opacity-0' : 'opacity-100'
                )}
              >
                {PROCESSING_MESSAGES[messageIndex]}
              </span>
            </div>
          </>
        )}

        {/* ──────────── Complete State ──────────── */}
        {status === 'complete' && (
          <>
            {/* Success Checkmark */}
            <div className="mb-8 flex justify-center">
              <div
                className={cn(
                  'w-20 h-20 rounded-full bg-emerald-50 flex items-center justify-center transition-all duration-500 ease-out',
                  showCheck ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
                )}
              >
                <div
                  className={cn(
                    'w-14 h-14 rounded-full bg-emerald-500 flex items-center justify-center transition-all duration-300',
                    showCheck ? 'scale-100' : 'scale-0'
                  )}
                  style={{ transitionDelay: '200ms' }}
                >
                  <Check
                    className={cn(
                      'w-8 h-8 text-white transition-all duration-300',
                      showCheck ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                    )}
                    style={{ transitionDelay: '400ms' }}
                    strokeWidth={3}
                  />
                </div>
              </div>
            </div>

            {/* Heading */}
            <h1 className="text-2xl font-bold text-foreground tracking-tight mb-2">
              Setup Complete
            </h1>
            <p className="text-sm text-muted-foreground mb-8">
              Your agents are now monitoring your pipeline. Taking you to your command center...
            </p>

            {/* Redirect Indicator */}
            <div className="flex items-center justify-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-xs text-[#A8A29E]">Redirecting...</span>
            </div>
          </>
        )}

        {/* ──────────── Error State ──────────── */}
        {status === 'error' && (
          <>
            {/* Error Icon */}
            <div className="mb-8 flex justify-center">
              <div className="w-20 h-20 rounded-full bg-red-50 flex items-center justify-center">
                <AlertCircle className="w-10 h-10 text-destructive" />
              </div>
            </div>

            {/* Heading */}
            <h1 className="text-2xl font-bold text-foreground tracking-tight mb-2">Setup Issue</h1>
            <p className="text-sm text-muted-foreground mb-8">
              There was an issue completing your setup. You can try again or proceed to the
              dashboard.
            </p>

            {/* Actions */}
            <div className="flex gap-3">
              <Button variant="outline" onClick={handleRetry} className="flex-1">
                Go Back
              </Button>
              <Button onClick={handleGoToDashboard} className="flex-1">
                Try Dashboard
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default OnboardingSuccess;
