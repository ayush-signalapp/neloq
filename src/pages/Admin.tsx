import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, AlertCircle, CheckCircle2, Copy, Check } from 'lucide-react';
import { fetchWithAuth } from '@/lib/api';

interface InviteResult {
  inviteCode: string;
  email: string;
  emailSent: boolean;
  isExisting: boolean;
  expiresAt: string;
}

export default function Admin() {
  const [email, setEmail] = useState('');
  const [activeAgentLimit, setActiveAgentLimit] = useState(5000);
  const [resurrectionLimit, setResurrectionLimit] = useState(2000);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);
  const { session } = useAuth();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);

    if (!email.trim()) {
      setError('Email is required');
      return;
    }

    setIsLoading(true);

    try {
      const response = await fetchWithAuth('/api/admin/create-invite', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          activeAgentLimit,
          resurrectionLimit,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || 'Failed to create invite');
        setIsLoading(false);
        return;
      }

      setResult({
        inviteCode: data.inviteCode,
        email: email.trim(),
        emailSent: data.emailSent,
        isExisting: !!data.isExisting,
        expiresAt: data.expiresAt,
      });
      setEmail('');
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!session) {
    return null;
  }

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-lg mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Admin</h1>
          <p className="text-sm text-muted-foreground mt-1">Send signup invites to new users</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Send Invite</CardTitle>
            <CardDescription>Enter the email address to send them an invite code</CardDescription>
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
                <Label htmlFor="invite-email">Email</Label>
                <Input
                  id="invite-email"
                  type="email"
                  placeholder="customer@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={isLoading}
                />
              </div>

              <div className="border-t pt-4 space-y-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Usage Limits
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="active-agent-limit" className="text-xs">
                      Monthly Active Records
                    </Label>
                    <Input
                      id="active-agent-limit"
                      type="number"
                      min={0}
                      value={activeAgentLimit}
                      onChange={(e) => setActiveAgentLimit(Number(e.target.value))}
                      disabled={isLoading}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="resurrection-limit" className="text-xs">
                      Monthly Resurrection Runs
                    </Label>
                    <Input
                      id="resurrection-limit"
                      type="number"
                      min={0}
                      value={resurrectionLimit}
                      onChange={(e) => setResurrectionLimit(Number(e.target.value))}
                      disabled={isLoading}
                    />
                  </div>
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Send Invite
              </Button>
            </CardContent>
          </form>
        </Card>

        {result && (
          <Card
            className={
              result.isExisting ? 'border-amber-200 bg-amber-50' : 'border-green-200 bg-green-50'
            }
          >
            <CardContent className="pt-6 space-y-4">
              <div
                className={`flex items-center gap-2 ${result.isExisting ? 'text-amber-700' : 'text-green-700'}`}
              >
                <CheckCircle2 className="h-5 w-5" />
                <span className="font-medium">
                  {result.isExisting
                    ? `Invite re-sent to ${result.email}`
                    : `Invite ${result.emailSent ? 'sent' : 'created'} for ${result.email}`}
                </span>
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-1">Invite Code</p>
                <div className="flex items-center gap-2">
                  <code className="bg-white border rounded px-3 py-2 font-mono text-lg tracking-widest font-bold">
                    {result.inviteCode}
                  </code>
                  <Button variant="outline" size="sm" onClick={() => handleCopy(result.inviteCode)}>
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Expires:{' '}
                {new Date(result.expiresAt).toLocaleDateString('en-US', {
                  weekday: 'long',
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </p>

              {!result.emailSent && !result.isExisting && (
                <p className="text-xs text-amber-600">
                  Email delivery failed. Share the code manually.
                </p>
              )}

              {result.isExisting && !result.emailSent && (
                <p className="text-xs text-amber-600">
                  Email delivery failed. Share the code manually.
                </p>
              )}

              {result.isExisting && result.emailSent && (
                <p className="text-xs text-amber-600">
                  An active invite already existed — email was re-sent with the same code.
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
