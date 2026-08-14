import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { devLog } from '@/lib/utils';
import { apiPostWithToken } from '@/lib/api';
import { Sentry } from '@/lib/sentry';

type OnboardingStep = 'connect_crm' | 'import_scope' | 'risk_calibration' | 'completed' | null;

export interface SignupMetadata {
  workspaceName?: string;
  fullName?: string;
  inviteCode?: string;
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  workspaceId: string | null;
  userFullName: string | null;
  isLoading: boolean;
  onboardingStep: OnboardingStep;
  refreshOnboardingStep: () => Promise<void>;
  setSignupMetadata: (meta: SignupMetadata) => void;
  signUp: (email: string, password: string) => Promise<{ error: Error | null }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>(null);
  const [userFullName, setUserFullName] = useState<string | null>(null);

  // Track in-flight completeSignup calls to prevent race conditions
  const pendingSignupRef = useRef<string | null>(null);

  // Signup metadata (workspace name, full name, invite code) set by SignupProfile before auth triggers
  const signupMetadataRef = useRef<SignupMetadata | null>(null);

  const setSignupMetadata = useCallback((meta: SignupMetadata) => {
    signupMetadataRef.current = meta;
  }, []);

  /**
   * Fetch onboarding step from workspace_settings table.
   *
   * RLS Policy Requirements:
   * - SELECT: Users can read workspace_settings where workspace_id matches their workspace
   * - Policy: auth.uid() must be a member of the workspace (via workspace_members table)
   * - If RLS fails or times out, defaults to 'connect_crm' to allow user to proceed
   */
  const fetchOnboardingStep = async (wsId: string): Promise<OnboardingStep> => {
    devLog.log('[AuthContext] Fetching onboarding_step for workspace:', wsId);
    try {
      // Verify we have an active session before querying RLS-protected table
      const {
        data: { session: currentSession },
      } = await supabase.auth.getSession();
      if (!currentSession) {
        devLog.warn('[AuthContext] No active session, defaulting to connect_crm');
        return 'connect_crm';
      }
      devLog.log('[AuthContext] Session verified, auth_user_id:', currentSession.user.id);

      // Add timeout to prevent hanging on RLS issues
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timeout fetching onboarding_step')), 5000)
      );

      const queryPromise = supabase
        .from('workspace_settings')
        .select('onboarding_step')
        .eq('workspace_id', wsId)
        .single();

      const { data, error } = await Promise.race([queryPromise, timeoutPromise]);

      if (error) {
        devLog.error('[AuthContext] Error fetching onboarding_step:', error.message, error.code);
        return 'connect_crm'; // Default to first step on error
      }

      const step = (data?.onboarding_step as OnboardingStep) || 'connect_crm';
      devLog.log('[AuthContext] Resolved onboarding_step:', step);
      return step;
    } catch (error) {
      devLog.error('[AuthContext] Exception fetching onboarding_step:', error);
      return 'connect_crm';
    }
  };

  // Allow manual refresh of onboarding step (called after step transitions)
  const refreshOnboardingStep = async () => {
    if (workspaceId) {
      const step = await fetchOnboardingStep(workspaceId);
      setOnboardingStep(step);
    }
  };

  // Fetch user's full_name from users table
  const fetchUserFullName = async (wsId: string, authUserId: string): Promise<string | null> => {
    try {
      // Add timeout to prevent hanging on RLS issues (matches fetchOnboardingStep pattern)
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timeout fetching user full name')), 5000)
      );

      const queryPromise = supabase
        .from('users')
        .select('full_name')
        .eq('workspace_id', wsId)
        .eq('auth_user_id', authUserId)
        .single();

      const { data, error } = await Promise.race([queryPromise, timeoutPromise]);

      if (error || !data) return null;
      return data.full_name || null;
    } catch {
      return null;
    }
  };

  // Complete signup by creating/getting workspace
  // Returns both workspace_id and onboarding_step
  const completeSignup = async (
    accessToken: string
  ): Promise<{ workspaceId: string; onboardingStep: OnboardingStep } | null> => {
    devLog.log('[AuthContext] Calling complete-signup API...');
    try {
      // Include signup metadata if available (set by SignupProfile page)
      const metadata = signupMetadataRef.current;
      const body: Record<string, string | undefined> = {};
      if (metadata) {
        if (metadata.workspaceName) body.workspaceName = metadata.workspaceName;
        if (metadata.fullName) body.fullName = metadata.fullName;
        if (metadata.inviteCode) body.inviteCode = metadata.inviteCode;
        // Clear metadata after use (one-time consumption)
        signupMetadataRef.current = null;
      }

      const data = await apiPostWithToken<{
        workspace_id: string;
        onboarding_step?: OnboardingStep;
      }>('/api/auth/complete-signup', accessToken, body);
      devLog.log('[AuthContext] Complete signup success');
      return {
        workspaceId: data.workspace_id,
        onboardingStep: (data.onboarding_step as OnboardingStep) || 'connect_crm',
      };
    } catch (error) {
      devLog.error('[AuthContext] Complete signup error:', error);
      return null;
    }
  };

  // Initialize auth state
  useEffect(() => {
    let mounted = true;

    const initializeAuth = async () => {
      try {
        // Get initial session
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();

        if (!mounted) return;

        if (initialSession) {
          setSession(initialSession);
          setUser(initialSession.user);

          // Guard against concurrent completeSignup calls (initializeAuth + onAuthStateChange race)
          const userId = initialSession.user.id;
          if (pendingSignupRef.current === userId) {
            devLog.log(
              '[AuthContext] initializeAuth: skipping duplicate completeSignup for:',
              userId
            );
            return;
          }
          pendingSignupRef.current = userId;

          try {
            const result = await completeSignup(initialSession.access_token);
            if (mounted && result) {
              setWorkspaceId(result.workspaceId);
              setOnboardingStep(result.onboardingStep);
              // Set Sentry user context so all errors are tagged with identity
              Sentry.setUser({
                id: initialSession.user.id,
                email: initialSession.user.email ?? undefined,
                workspace_id: result.workspaceId,
              });
              // Set workspace_id as a top-level tag for Sentry dashboard filtering
              Sentry.setTag('workspace_id', result.workspaceId);
              // Fetch full name in background — don't block loading state
              fetchUserFullName(result.workspaceId, initialSession.user.id).then((name) => {
                if (mounted) setUserFullName(name);
              });
              devLog.log('[AuthContext] Initialized with step:', result.onboardingStep);
            }
          } finally {
            if (pendingSignupRef.current === userId) {
              pendingSignupRef.current = null;
            }
          }
        }
      } catch (error) {
        devLog.error('Auth initialization error:', error);
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    initializeAuth();

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      devLog.log('Auth state change:', event);

      if (!mounted) return;

      setSession(newSession);
      setUser(newSession?.user ?? null);

      if (newSession) {
        // Prevent duplicate API calls if a request is already in-flight for this user
        const userId = newSession.user.id;
        if (pendingSignupRef.current === userId) {
          devLog.log('[AuthContext] Skipping duplicate completeSignup call for user:', userId);
          // Don't return early — fall through to setIsLoading(false) below
        } else {
          // Mark this user's signup as in-flight
          pendingSignupRef.current = userId;

          try {
            // Get/create workspace on sign in (bypasses RLS issues)
            const result = await completeSignup(newSession.access_token);
            if (mounted && result) {
              setWorkspaceId(result.workspaceId);
              setOnboardingStep(result.onboardingStep);
              // Set Sentry user context so all errors are tagged with identity
              Sentry.setUser({
                id: newSession.user.id,
                email: newSession.user.email ?? undefined,
                workspace_id: result.workspaceId,
              });
              // Set workspace_id as a top-level tag for Sentry dashboard filtering
              Sentry.setTag('workspace_id', result.workspaceId);
              // Fetch full name in background — don't block loading state
              fetchUserFullName(result.workspaceId, newSession.user.id).then((name) => {
                if (mounted) setUserFullName(name);
              });
              devLog.log('[AuthContext] Auth state change - step:', result.onboardingStep);
            }
          } finally {
            // Clear the in-flight marker
            if (pendingSignupRef.current === userId) {
              pendingSignupRef.current = null;
            }
          }
        }
      } else {
        setWorkspaceId(null);
        setOnboardingStep(null);
        pendingSignupRef.current = null;
        // Clear Sentry user context on sign-out
        Sentry.setUser(null);
      }

      if (mounted) {
        setIsLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signUp = async (email: string, password: string): Promise<{ error: Error | null }> => {
    try {
      // In production, require email confirmation for security
      // In development, allow immediate sign-in for faster iteration
      const isProduction = import.meta.env.PROD;
      const emailRedirectUrl = isProduction ? `${window.location.origin}/auth/confirm` : undefined;

      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: emailRedirectUrl,
        },
      });

      if (error) {
        return { error };
      }

      return { error: null };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signIn = async (email: string, password: string): Promise<{ error: Error | null }> => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        return { error };
      }

      return { error: null };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setWorkspaceId(null);
    setOnboardingStep(null);
    setUserFullName(null);
  };

  const value: AuthContextType = {
    session,
    user,
    workspaceId,
    userFullName,
    isLoading,
    onboardingStep,
    refreshOnboardingStep,
    setSignupMetadata,
    signUp,
    signIn,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
