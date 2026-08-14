import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { usePrefetchSettings } from '@/hooks/queries/usePrefetchSettings';
import { PageLoading } from '@/components/ui/page-loading';

export function ProtectedRoute() {
  const { session, isLoading, onboardingStep } = useAuth();
  const location = useLocation();

  // Prefetch settings data on app mount so modal opens instantly
  usePrefetchSettings();

  if (isLoading) {
    return <PageLoading fullScreen text="Initializing..." />;
  }

  if (!session) {
    // Redirect to login, saving the intended destination
    return <Navigate to="/auth/login" state={{ from: location }} replace />;
  }

  // If onboarding isn't complete, only allow onboarding routes.
  // Everything else redirects to "/" which OnboardingRedirect handles.
  const isOnboardingRoute = location.pathname.startsWith('/onboarding');
  if (onboardingStep !== 'completed' && !isOnboardingRoute && location.pathname !== '/') {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
