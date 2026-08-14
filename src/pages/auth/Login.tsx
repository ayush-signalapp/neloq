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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { devLog } from '@/lib/utils';
import { RequestAccessModal } from '@/components/auth/RequestAccessModal';
import { apiPublicPost } from '@/lib/api';
type LoginError = 'wrong_password' | 'generic';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorType, setErrorType] = useState<LoginError | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [waitingForWorkspace, setWaitingForWorkspace] = useState(false);
  const [requestAccessOpen, setRequestAccessOpen] = useState(false);

  // Forgot password dialog state
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [forgotPasswordEmail, setForgotPasswordEmail] = useState('');
  const [forgotPasswordLoading, setForgotPasswordLoading] = useState(false);
  const [forgotPasswordSent, setForgotPasswordSent] = useState(false);

  const { signIn, workspaceId, session } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Get the redirect destination (default to onboarding)
  const from =
    (location.state as { from?: { pathname: string } })?.from?.pathname ||
    '/onboarding/connect-crm';

  // Navigate once workspace is ready
  useEffect(() => {
    if (waitingForWorkspace && workspaceId && session) {
      devLog.log('Workspace ready, navigating to:', from);
      navigate(from, { replace: true });
    }
  }, [waitingForWorkspace, workspaceId, session, navigate, from]);

  // Timeout if workspace never arrives
  useEffect(() => {
    if (!waitingForWorkspace) return;

    const timeout = setTimeout(() => {
      if (!workspaceId) {
        devLog.error('Timeout waiting for workspace');
        setErrorType('generic');
        setIsLoading(false);
        setWaitingForWorkspace(false);
      }
    }, 10000); // 10 second timeout

    return () => clearTimeout(timeout);
  }, [waitingForWorkspace, workspaceId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorType(null);
    setIsLoading(true);

    try {
      devLog.log('Signing in...');
      const { error } = await signIn(email, password);

      if (error) {
        devLog.error('Sign-in error:', error);

        // Supabase returns "Invalid login credentials" for both wrong password and non-existent email.
        // Do NOT distinguish between these cases (user enumeration).
        if (error.message === 'Invalid login credentials') {
          setErrorType('wrong_password');
        } else {
          setErrorType('generic');
        }

        setIsLoading(false);
        return;
      }

      devLog.log('Sign-in successful, waiting for workspace...');
      setWaitingForWorkspace(true);
    } catch (err) {
      devLog.error('Unexpected error:', err);
      setErrorType('generic');
      setIsLoading(false);
    }
  };

  const handleForgotPasswordOpen = () => {
    setForgotPasswordEmail(email.trim());
    setForgotPasswordSent(false);
    setForgotPasswordOpen(true);
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotPasswordLoading(true);

    try {
      await apiPublicPost<{ success: boolean }>('/api/auth/forgot-password', {
        email: forgotPasswordEmail.trim(),
      });

      // Always show success (don't reveal whether email exists)
      setForgotPasswordSent(true);
    } catch {
      // Still show success to avoid email enumeration
      setForgotPasswordSent(true);
    } finally {
      setForgotPasswordLoading(false);
    }
  };

  const renderError = () => {
    if (!errorType) return null;

    if (errorType === 'wrong_password') {
      return (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            Incorrect password. Did you forget your password?{' '}
            <button
              type="button"
              onClick={handleForgotPasswordOpen}
              className="underline font-medium hover:opacity-80"
            >
              Click here to reset password
            </button>
          </AlertDescription>
        </Alert>
      );
    }

    // Generic error
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>Something went wrong. Please try again.</AlertDescription>
      </Alert>
    );
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center">Sign in</CardTitle>
          <CardDescription className="text-center">
            Enter your email and password to access your account
          </CardDescription>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-4">
            {renderError()}

            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>
          </CardContent>

          <CardFooter className="flex flex-col space-y-4">
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Sign in
            </Button>

            <p className="text-sm text-center text-muted-foreground">
              Don't have an account?{' '}
              <Link to="/auth/signup" className="text-primary hover:underline">
                Sign up
              </Link>
            </p>

            <p className="text-sm text-center text-muted-foreground">
              Don't have an invite code?{' '}
              <button
                type="button"
                onClick={() => setRequestAccessOpen(true)}
                className="text-primary hover:underline"
              >
                Request Access
              </button>
            </p>
          </CardFooter>
        </form>
      </Card>

      <RequestAccessModal open={requestAccessOpen} onOpenChange={setRequestAccessOpen} />

      {/* Forgot Password Dialog */}
      <Dialog open={forgotPasswordOpen} onOpenChange={setForgotPasswordOpen}>
        <DialogContent className="sm:max-w-md">
          {forgotPasswordSent ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-green-600" />
                  Check your email
                </DialogTitle>
                <DialogDescription>
                  If an account exists for <strong>{forgotPasswordEmail}</strong>, we've sent a
                  password reset link. Please check your inbox.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setForgotPasswordOpen(false)}
                  className="w-full sm:w-auto"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form onSubmit={handleForgotPasswordSubmit}>
              <DialogHeader>
                <DialogTitle>Reset your password</DialogTitle>
                <DialogDescription>
                  Enter your email address and we'll send you a link to reset your password.
                </DialogDescription>
              </DialogHeader>
              <div className="py-4">
                <Label htmlFor="forgot-email">Email</Label>
                <Input
                  id="forgot-email"
                  type="email"
                  placeholder="you@example.com"
                  value={forgotPasswordEmail}
                  onChange={(e) => setForgotPasswordEmail(e.target.value)}
                  required
                  disabled={forgotPasswordLoading}
                  className="mt-2"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setForgotPasswordOpen(false)}
                  disabled={forgotPasswordLoading}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={forgotPasswordLoading}>
                  {forgotPasswordLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Send reset link
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
