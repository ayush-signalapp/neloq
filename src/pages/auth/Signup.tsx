import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
import { apiPublicPost } from '@/lib/api';
import { RequestAccessModal } from '@/components/auth/RequestAccessModal';

export default function Signup() {
  const [email, setEmail] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [requestAccessOpen, setRequestAccessOpen] = useState(false);

  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !inviteCode.trim()) {
      setError('Email and invite code are required');
      return;
    }

    setIsLoading(true);

    try {
      const data = await apiPublicPost<{ valid: boolean; error?: string }>(
        '/api/auth/validate-invite',
        {
          email: email.trim(),
          inviteCode: inviteCode.trim().toUpperCase(),
        }
      );

      if (!data.valid) {
        setError(data.error || 'Invalid invite code');
        setIsLoading(false);
        return;
      }

      // Navigate to profile setup with validated data
      navigate('/auth/signup/profile', {
        state: {
          email: email.trim(),
          inviteCode: inviteCode.trim().toUpperCase(),
        },
      });
    } catch (err) {
      setError('Something went wrong. Please try again.');
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center">Sign up</CardTitle>
          <CardDescription className="text-center">
            Enter your email and invite code to get started
          </CardDescription>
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
              <Label htmlFor="inviteCode">Invite Code</Label>
              <Input
                id="inviteCode"
                type="text"
                placeholder="e.g. H7K3M9"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                required
                disabled={isLoading}
                maxLength={6}
                className="font-mono text-lg tracking-widest uppercase"
              />
            </div>
          </CardContent>

          <CardFooter className="flex flex-col space-y-4">
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Continue
            </Button>

            <p className="text-sm text-center text-muted-foreground">
              Already have an account?{' '}
              <Link to="/auth/login" className="text-primary hover:underline">
                Sign in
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
    </div>
  );
}
