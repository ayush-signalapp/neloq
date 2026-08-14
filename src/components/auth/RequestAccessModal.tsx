import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiPublicPost } from '@/lib/api';

interface RequestAccessModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RequestAccessModal({ open, onOpenChange }: RequestAccessModalProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [currentCrm, setCurrentCrm] = useState('');
  const [openToCall, setOpenToCall] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const resetForm = () => {
    setName('');
    setEmail('');
    setCurrentCrm('');
    setOpenToCall(false);
    setError(null);
    setSubmitted(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      // Reset form when closing
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim() || !email.trim()) {
      setError('Name and email are required');
      return;
    }

    setIsLoading(true);

    try {
      await apiPublicPost<{ success: boolean }>('/api/auth/request-access', {
        name: name.trim(),
        email: email.trim(),
        currentCrm: currentCrm || null,
        openToCall,
      });

      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{submitted ? 'Request Submitted' : 'Request Access'}</DialogTitle>
          <DialogDescription>
            {submitted
              ? "We'll review your request and get back to you."
              : "Tell us a bit about yourself and we'll send you an invite."}
          </DialogDescription>
        </DialogHeader>

        {submitted ? (
          <div className="flex flex-col items-center py-6 space-y-4">
            <div className="rounded-full bg-green-100 p-3">
              <CheckCircle2 className="h-6 w-6 text-green-600" />
            </div>
            <p className="text-sm text-muted-foreground text-center">
              Thank you! We'll be in touch soon.
            </p>
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              Close
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-2">
              <Label htmlFor="ra-name">Name</Label>
              <Input
                id="ra-name"
                type="text"
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ra-email">Email</Label>
              <Input
                id="ra-email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ra-crm">Current CRM</Label>
              <Select value={currentCrm} onValueChange={setCurrentCrm} disabled={isLoading}>
                <SelectTrigger id="ra-crm">
                  <SelectValue placeholder="Select your CRM" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="HubSpot">HubSpot</SelectItem>
                  <SelectItem value="Salesforce">Salesforce</SelectItem>
                  <SelectItem value="Leadsquared">Leadsquared</SelectItem>
                  <SelectItem value="Other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center space-x-2">
              <Checkbox
                id="ra-call"
                checked={openToCall}
                onCheckedChange={(checked) => setOpenToCall(checked === true)}
                disabled={isLoading}
              />
              <Label htmlFor="ra-call" className="text-sm font-normal cursor-pointer">
                I'm open to a short call to discuss my use case
              </Label>
            </div>

            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit Request
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
