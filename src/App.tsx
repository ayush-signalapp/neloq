import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider, QueryCache } from '@tanstack/react-query';
import { Sentry } from '@/lib/sentry';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/contexts/AuthContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { OnboardingRedirect } from '@/components/OnboardingRedirect';
import Index from './pages/Index';
import OnboardingConnectCRM from './pages/OnboardingConnectCRM';
import OnboardingAnalysisResult from './pages/OnboardingAnalysisResult';
import OnboardingMeetAgents from './pages/OnboardingMeetAgents';
import OnboardingSuccess from './pages/OnboardingSuccess';
import NotFound from './pages/NotFound';
import OAuthHubSpotSuccess from './pages/OAuthHubSpotSuccess';
import Findings from './pages/Findings';
import Login from './pages/auth/Login';
import Signup from './pages/auth/Signup';
import SignupProfile from './pages/auth/SignupProfile';
import TriggerResurrectionRun from './pages/TriggerResurrectionRun';
import Outcomes from './pages/Outcomes';
import Admin from './pages/Admin';
import ResetPassword from './pages/auth/ResetPassword';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60 * 1000, // 2min default
      gcTime: 10 * 60 * 1000, // keep unused cache 10min
      refetchOnWindowFocus: false, // no surprise refetches
      retry: 1,
    },
    mutations: {
      onError: (error) => {
        Sentry.captureException(error);
      },
    },
  },
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Only report background refetch failures — not first-load errors
      // (which are handled by the component's own error state)
      if (query.state.data !== undefined) {
        Sentry.captureException(error, {
          extra: { queryKey: query.queryKey },
        });
      }
    },
  }),
});

const SentryFallback = () => (
  <div style={{ padding: '2rem', textAlign: 'center', fontFamily: 'system-ui, sans-serif' }}>
    <h1 style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>Something went wrong</h1>
    <p style={{ color: '#666', marginBottom: '1rem' }}>
      We've been notified and are looking into it.
    </p>
    <button
      onClick={() => window.location.reload()}
      style={{
        padding: '0.5rem 1rem',
        borderRadius: '6px',
        border: '1px solid #ddd',
        background: '#fff',
        cursor: 'pointer',
      }}
    >
      Reload
    </button>
  </div>
);

const App = () => (
  <Sentry.ErrorBoundary fallback={SentryFallback}>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <WorkspaceProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter>
              <Routes>
                {/* Public routes */}
                <Route path="/auth/login" element={<Login />} />
                <Route path="/auth/signup" element={<Signup />} />
                <Route path="/auth/signup/profile" element={<SignupProfile />} />
                <Route path="/auth/reset-password" element={<ResetPassword />} />
                {/* OAuth callback - needs to be public */}
                <Route path="/oauth/hubspot/success" element={<OAuthHubSpotSuccess />} />

                {/* Protected routes */}
                <Route element={<ProtectedRoute />}>
                  {/* Smart redirect based on onboarding step */}
                  <Route path="/" element={<OnboardingRedirect />} />
                  <Route path="/home" element={<Index />} />
                  <Route path="/home/trigger/:triggerAgent" element={<Index />} />
                  <Route path="/onboarding/connect-crm" element={<OnboardingConnectCRM />} />
                  <Route path="/onboarding/import-scope" element={<OnboardingAnalysisResult />} />
                  {/* Redirect old route to new one */}
                  <Route
                    path="/onboarding/analysis-result"
                    element={<Navigate to="/onboarding/import-scope" replace />}
                  />
                  <Route path="/onboarding/meet-your-agents" element={<OnboardingMeetAgents />} />
                  <Route path="/onboarding/success" element={<OnboardingSuccess />} />
                  <Route path="/findings/:agentId" element={<Findings />} />
                  {/* Trigger run page for resurrection agents */}
                  <Route path="/trigger-run/:agentType" element={<TriggerResurrectionRun />} />
                  <Route path="/outcomes" element={<Outcomes />} />
                  <Route path="/admin" element={<Admin />} />
                </Route>

                {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </BrowserRouter>
          </TooltipProvider>
        </WorkspaceProvider>
      </AuthProvider>
    </QueryClientProvider>
  </Sentry.ErrorBoundary>
);

export default App;
