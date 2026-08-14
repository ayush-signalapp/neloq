import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { PageLoading } from '@/components/ui/page-loading';

/**
 * Smart redirect component that sends users to their current onboarding step
 * or to the home page if onboarding is completed.
 */
export function OnboardingRedirect() {
  const { isLoading, onboardingStep } = useAuth();

  // Show loading while fetching onboarding status
  if (isLoading) {
    return <PageLoading fullScreen />;
  }

  // Route based on onboarding step
  switch (onboardingStep) {
    case 'completed':
      return <Navigate to="/home" replace />;
    case 'risk_calibration':
      return <Navigate to="/onboarding/meet-your-agents" replace />;
    case 'import_scope':
      return <Navigate to="/onboarding/import-scope" replace />;
    case 'connect_crm':
    default:
      return <Navigate to="/onboarding/connect-crm" replace />;
  }
}
