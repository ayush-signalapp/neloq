import { useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Shield, Lock, Link2, Check, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';
import { apiGet } from '@/lib/api';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import salesforceLogo from '@/assets/salesforce-logo.jpeg';
import hubspotLogo from '@/assets/hubspot-logo.svg';
import leadsquaredLogo from '@/assets/leadsquared-logo.png';

type CRMStatus = 'idle' | 'connecting' | 'connected';

const OnboardingConnectCRM = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { workspaceId, onboardingStep, isLoading } = useAuth();
  const [hubspotStatus, setHubspotStatus] = useState<CRMStatus>('idle');
  const [salesforceStatus, setSalesforceStatus] = useState<CRMStatus>('idle');
  const [leadsquaredStatus, setLeadsquaredStatus] = useState<CRMStatus>('idle');

  // Route guard: redirect based on onboarding step
  useEffect(() => {
    if (isLoading) return;

    if (onboardingStep === 'completed') {
      navigate('/home', { replace: true });
    } else if (onboardingStep === 'import_scope') {
      navigate('/onboarding/import-scope', { replace: true });
    } else if (onboardingStep === 'risk_calibration') {
      navigate('/onboarding/meet-your-agents', { replace: true });
    }
  }, [onboardingStep, isLoading, navigate]);

  // Check for OAuth callback status
  useEffect(() => {
    const status = searchParams.get('status');
    const error = searchParams.get('error');

    if (status === 'success') {
      setHubspotStatus('connected');
      toast.success('HubSpot connected successfully!');

      // Auto-advance after showing success
      setTimeout(() => {
        navigate('/onboarding/import-scope');
      }, 1500);
    } else if (error) {
      setHubspotStatus('idle');

      const errorMessages: Record<string, string> = {
        invalid_request: 'Invalid OAuth request. Please try again.',
        invalid_state: 'Security validation failed. Please try again.',
        db_error: 'Failed to save connection. Please try again.',
        server_error: 'Server error occurred. Please try again.',
        auth_failed: 'Authentication failed. Please try again.',
      };

      toast.error(errorMessages[error] || 'Connection failed. Please try again.');
    }
  }, [searchParams, navigate]);

  // Check for pre-existing HubSpot connection on load
  useEffect(() => {
    if (!workspaceId || isLoading) return;

    const checkExistingConnection = async () => {
      const { data } = await supabase
        .from('integrations')
        .select('id, provider, is_active')
        .eq('workspace_id', workspaceId)
        .eq('provider', 'hubspot')
        .maybeSingle();

      // If record exists and is active, show connected state.
      // Never fetch tokens client-side.
      if (data && data.is_active) {
        setHubspotStatus('connected');

        // If step is still connect_crm but we have a connection, auto-advance
        // This handles cases where user connected before step tracking was added
        if (onboardingStep === 'connect_crm') {
          navigate('/onboarding/import-scope', { replace: true });
        }
      }
    };

    checkExistingConnection();
  }, [workspaceId, isLoading, onboardingStep, navigate]);

  const handleHubSpotConnect = async () => {
    try {
      setHubspotStatus('connecting');

      // Authenticated start: fetch the provider auth URL, then navigate.
      const { url } = await apiGet<{ url: string }>('/api/oauth/hubspot/start');
      if (!url) {
        throw new Error('Missing OAuth URL');
      }

      window.location.assign(url);
    } catch (error) {
      console.error('OAuth initiation error:', error);
      setHubspotStatus('idle');
      toast.error('Failed to start HubSpot connection. Please try again.');
    }
  };

  const handleDemoConnect = (provider: 'salesforce' | 'leadsquared') => {
    const setStatus = provider === 'salesforce' ? setSalesforceStatus : setLeadsquaredStatus;

    setStatus('connecting');
    setTimeout(() => {
      setStatus('connected');
    }, 1500);
  };

  const isAnyConnected =
    hubspotStatus === 'connected' ||
    salesforceStatus === 'connected' ||
    leadsquaredStatus === 'connected';

  const handleContinue = () => {
    navigate('/onboarding/import-scope');
  };

  return (
    <div className="min-h-screen bg-muted">
      <div className="flex items-center justify-center min-h-screen p-6">
        <div className="w-full max-w-2xl">
          {/* Central card */}
          <div className="bg-background rounded-lg shadow-sm border border-border p-6">
            {/* Header */}
            <div className="flex flex-col items-center text-center mb-6">
              {/* Icon */}
              <div className="w-12 h-12 rounded-lg bg-primary flex items-center justify-center mb-4">
                <Link2 className="w-6 h-6 text-primary-foreground" />
              </div>

              {/* Headline */}
              <h1 className="text-2xl font-bold text-foreground tracking-tight mb-2">
                Connect your Sales Brain
              </h1>

              {/* Sub-headline */}
              <p className="text-sm text-muted-foreground max-w-md leading-relaxed">
                To detect risks, we need to scan your deal activity. We only read metadata — we
                never edit your records.
              </p>
            </div>

            {/* CRM Connection Buttons */}
            <div className="space-y-4 mb-6">
              {/* Salesforce - Disabled */}
              <button
                disabled={true}
                className="w-full h-14 px-4 bg-background border border-border rounded-lg flex items-center justify-center gap-3 cursor-not-allowed opacity-50"
              >
                <img src={salesforceLogo} alt="Salesforce" className="h-6 w-auto object-contain" />
                <span className="text-sm font-medium text-muted-foreground">
                  Connect Salesforce
                </span>
              </button>

              {/* HubSpot */}
              <button
                onClick={handleHubSpotConnect}
                disabled={!workspaceId || hubspotStatus === 'connecting'}
                className={cn(
                  'w-full h-14 px-4 border rounded-lg flex items-center justify-center gap-3 transition-all duration-150',
                  hubspotStatus === 'connected'
                    ? 'bg-emerald-50 border-emerald-200'
                    : 'bg-background border-border',
                  hubspotStatus === 'idle' && 'hover:border-primary hover:bg-muted/50',
                  hubspotStatus === 'connecting' && 'cursor-not-allowed opacity-70'
                )}
              >
                <img src={hubspotLogo} alt="HubSpot" className="h-6 w-auto object-contain" />

                {hubspotStatus === 'connecting' && (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
                    <span className="text-sm font-medium text-muted-foreground">Connecting...</span>
                  </>
                )}

                {hubspotStatus === 'connected' && (
                  <>
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span className="text-sm font-medium text-emerald-700">Connected</span>
                  </>
                )}

                {hubspotStatus === 'idle' && !workspaceId && (
                  <span className="text-sm font-medium text-muted-foreground">Preparing...</span>
                )}

                {hubspotStatus === 'idle' && !!workspaceId && (
                  <span className="text-sm font-medium text-foreground">Connect HubSpot</span>
                )}
              </button>

              {/* Leadsquared - Disabled */}
              <button
                disabled={true}
                className="w-full h-14 px-4 bg-background border border-border rounded-lg flex items-center justify-center gap-3 cursor-not-allowed opacity-50"
              >
                <img
                  src={leadsquaredLogo}
                  alt="Leadsquared"
                  className="h-6 w-auto object-contain"
                />
                <span className="text-sm font-medium text-muted-foreground">
                  Connect Leadsquared
                </span>
              </button>
            </div>

            {/* Trust & Security Footer */}
            <div className="flex items-center justify-center gap-6 py-4 border-t border-border">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">Read-Only Access</span>
              </div>
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">Encrypted Connection</span>
              </div>
            </div>

            {/* Continue Button */}
            <div className="flex justify-end pt-4">
              <Button onClick={handleContinue} disabled={!isAnyConnected}>
                Continue
              </Button>
            </div>
          </div>

          {/* Step indicator */}
          <div className="text-center mt-4">
            <p className="text-xs text-muted-foreground">Step 1 of 3</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OnboardingConnectCRM;
