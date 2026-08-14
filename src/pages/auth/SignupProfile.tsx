import { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, AlertCircle } from 'lucide-react';
import { devLog } from '@/lib/utils';
import { apiPublicPost } from '@/lib/api';

interface LocationState {
  email: string;
  inviteCode: string;
}

export default function SignupProfile() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as LocationState | null;

  const [fullName, setFullName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [waitingForWorkspace, setWaitingForWorkspace] = useState(false);

  const { signIn, setSignupMetadata, workspaceId, session } = useAuth();

  // Guard: redirect back to signup if no state (direct URL access)
  useEffect(() => {
    if (!state?.email || !state?.inviteCode) {
      navigate('/auth/signup', { replace: true });
    }
  }, [state, navigate]);

  // Auto-update workspace name when full name changes
  useEffect(() => {
    if (fullName.trim()) {
      setWorkspaceName(`${fullName.trim()}'s Workspace`);
    }
  }, [fullName]);

  // Navigate once workspace is ready
  useEffect(() => {
    if (waitingForWorkspace && workspaceId && session) {
      devLog.log('Workspace ready, navigating to onboarding...');
      navigate('/onboarding/connect-crm', { replace: true });
    }
  }, [waitingForWorkspace, workspaceId, session, navigate]);

  // Timeout if workspace never arrives
  useEffect(() => {
    if (!waitingForWorkspace) return;

    const timeout = setTimeout(() => {
      if (!workspaceId) {
        devLog.error('Timeout waiting for workspace');
        setError(
          'Failed to create workspace. Please try logging in - your account may already exist.'
        );
        setIsLoading(false);
        setWaitingForWorkspace(false);
      }
    }, 10000);

    return () => clearTimeout(timeout);
  }, [waitingForWorkspace, workspaceId]);

  if (!state?.email || !state?.inviteCode) {
    return null; // Guard redirect will handle this
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim()) {
      setError('Full name is required');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }

    setIsLoading(true);

    try {
      // 1. Create user server-side (auto-confirmed, invite validates email ownership)
      devLog.log('Creating user via server-side signup...');
      await apiPublicPost<{ success: boolean; userId: string }>('/api/auth/signup', {
        email: state.email,
        password,
        inviteCode: state.inviteCode,
        fullName: fullName.trim(),
      });

      devLog.log('User created successfully, signing in...');

      // 2. Set metadata BEFORE triggering sign-in — AuthContext will include it in complete-signup call
      setSignupMetadata({
        workspaceName: workspaceName.trim() || `${fullName.trim()}'s Workspace`,
        fullName: fullName.trim(),
        inviteCode: state.inviteCode,
      });

      // 3. Sign in immediately (user is already confirmed)
      const { error: signInError } = await signIn(state.email, password);

      if (signInError) {
        devLog.error('Sign-in error after signup:', signInError);
        setError(signInError.message);
        setIsLoading(false);
        return;
      }

      devLog.log('Sign-in successful, waiting for workspace...');
      setWaitingForWorkspace(true);
    } catch (err) {
      devLog.error('Unexpected error:', err);
      setError(err instanceof Error ? err.message : 'An unexpected error occurred');
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center">Set up your account</CardTitle>
          <CardDescription className="text-center">Signing up as {state.email}</CardDescription>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-4">
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-2">
              <Label htmlFor="fullName">Full Name</Label>
              <Input
                id="fullName"
                type="text"
                placeholder="Your name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="workspaceName">Workspace Name</Label>
              <Input
                id="workspaceName"
                type="text"
                placeholder="Your organization"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                placeholder="Create a password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={isLoading}
              />
              {password.length > 0 && password.length < 6 && (
                <p className="text-sm text-destructive">
                  Password must be minimum 6 characters or digits.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm Password</Label>
              <Input
                id="confirmPassword"
                type="password"
                placeholder="Confirm your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                disabled={isLoading}
              />
              {confirmPassword.length > 0 && password !== confirmPassword && (
                <p className="text-sm text-destructive">Passwords do not match.</p>
              )}
            </div>
          </CardContent>

          <CardFooter className="flex flex-col space-y-4">
            <Button
              type="submit"
              className="w-full"
              disabled={
                isLoading || !fullName.trim() || password.length < 6 || password !== confirmPassword
              }
            >
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Create account
            </Button>

            <p className="text-sm text-center text-muted-foreground">
              Already have an account?{' '}
              <Link to="/auth/login" className="text-primary hover:underline">
                Sign in
              </Link>
            </p>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
