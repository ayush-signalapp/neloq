import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';

interface ConfigurationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  onSave?: () => Promise<boolean>; // FIX: Return true if save succeeded
  isSaving?: boolean; // Loading state for Done button
  buttonText?: string; // Custom button text
  hideFooter?: boolean; // Hide the footer with Save button (when child has its own save)
  saveDisabled?: boolean; // Disable save button (e.g., for validation)
}

export const ConfigurationModal = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  onSave,
  isSaving = false,
  buttonText = 'Save',
  hideFooter = false,
  saveDisabled = false,
}: ConfigurationModalProps) => {
  const [internalSaving, setInternalSaving] = useState(false);

  const isLoading = isSaving || internalSaving;

  const handleDone = async () => {
    if (onSave) {
      setInternalSaving(true);
      try {
        const success = await onSave();
        if (success) {
          onOpenChange(false);
        }
        // If failed, keep modal open (error toast shown by parent)
      } finally {
        setInternalSaving(false);
      }
    } else {
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={isLoading ? undefined : onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          {description && (
            <DialogDescription className="text-sm text-muted-foreground">
              {description}
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="py-4">{children}</div>
        {!hideFooter && (
          <div className="flex justify-end pt-4 border-t border-border">
            <Button onClick={handleDone} disabled={isLoading || saveDisabled}>
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Saving...
                </>
              ) : (
                buttonText
              )}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
