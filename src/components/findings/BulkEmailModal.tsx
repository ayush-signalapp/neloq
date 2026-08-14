import { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Loader2, Mail, ChevronDown, ChevronRight, AlertCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { apiPost } from '@/lib/api';
import { formatCurrency } from '@/lib/currency';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useFieldMappings } from '@/hooks/queries/useFieldMapping';

interface Finding {
  id: string;
  entityType: string;
  entityName: string;
  companyName: string;
  value: number;
  signal: string;
  signalCategory: string;
  explanation: string;
  ownerName: string;
  ownerInitials: string;
}

interface BulkEmailModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedFindingIds: string[];
  findings: Finding[];
  selectAllMode?: boolean;
  selectAllFilters?: Record<string, string>;
  totalCount?: number;
  entityType: 'deal' | 'lead';
}

interface OwnerGroup {
  ownerName: string;
  ownerInitials: string;
  findings: Finding[];
}

interface BulkEmailResponse {
  success: boolean;
  emailsSent: number;
  recipients: Array<{ email: string; name: string; findingCount: number }>;
  errors?: Array<{ email: string; error: string }>;
  skippedNoEmail?: number;
}

// Signal type to badge styling
const SIGNAL_STYLES: Record<string, { bg: string; text: string }> = {
  at_risk: { bg: 'bg-red-100', text: 'text-red-800' },
  stalled: { bg: 'bg-amber-100', text: 'text-amber-800' },
  resurface: { bg: 'bg-blue-100', text: 'text-blue-800' },
  opportunity: { bg: 'bg-green-100', text: 'text-green-800' },
};

const SIGNAL_LABELS: Record<string, string> = {
  at_risk: 'At Risk',
  stalled: 'Stalled',
  resurface: 'Resurface',
  opportunity: 'Opportunity',
};

export function BulkEmailModal({
  open,
  onOpenChange,
  selectedFindingIds,
  findings,
  selectAllMode,
  selectAllFilters,
  totalCount,
  entityType,
}: BulkEmailModalProps) {
  const [isSending, setIsSending] = useState(false);
  const [expandedOwners, setExpandedOwners] = useState<Set<string>>(new Set());
  const { toast } = useToast();
  const { currency } = useWorkspace();

  // Load owner field mappings for the active entity type only
  const { data: mappings } = useFieldMappings(entityType);

  // Build list of available owner fields, scoped to the active entity type
  const ownerFields = useMemo(() => {
    const prefix = entityType === 'deal' ? 'deal_owner' : 'lead_owner';
    return (mappings?.core_mappings || [])
      .filter((m) => m.canonical_field.startsWith(prefix))
      .map((m) => ({
        canonical_field: m.canonical_field,
        label: m.display_label || m.canonical_field,
        crm_property: m.crm_property,
      }));
  }, [mappings, entityType]);

  // Selected owner fields — default: primary owner for the active entity type
  const primaryField = entityType === 'deal' ? 'deal_owner' : 'lead_owner';
  const [selectedOwnerFields, setSelectedOwnerFields] = useState<Set<string>>(
    new Set([primaryField])
  );

  // Reset selection when modal opens or entity type changes
  useEffect(() => {
    if (open) {
      setSelectedOwnerFields(new Set([primaryField]));
    }
  }, [open, primaryField]);

  const toggleOwnerField = (canonicalField: string) => {
    setSelectedOwnerFields((prev) => {
      const next = new Set(prev);
      if (next.has(canonicalField)) {
        // Don't allow deselecting all — at least one must remain
        if (next.size > 1) next.delete(canonicalField);
      } else {
        next.add(canonicalField);
      }
      return next;
    });
  };

  // Whether secondary owners are configured for this entity type (show selection UI)
  const hasSecondaryOwners = ownerFields.length > 1;

  // Group findings by owner
  const ownerGroups = useMemo(() => {
    const groups = new Map<string, OwnerGroup>();

    for (const finding of findings) {
      const key = finding.ownerName;
      if (!groups.has(key)) {
        groups.set(key, {
          ownerName: finding.ownerName,
          ownerInitials: finding.ownerInitials,
          findings: [],
        });
      }
      groups.get(key)!.findings.push(finding);
    }

    return Array.from(groups.values()).sort((a, b) => b.findings.length - a.findings.length);
  }, [findings]);

  const toggleOwner = (ownerName: string) => {
    setExpandedOwners((prev) => {
      const next = new Set(prev);
      if (next.has(ownerName)) {
        next.delete(ownerName);
      } else {
        next.add(ownerName);
      }
      return next;
    });
  };

  const handleSend = async () => {
    setIsSending(true);
    try {
      const ownerFieldsArray = hasSecondaryOwners ? Array.from(selectedOwnerFields) : undefined; // Don't send if no secondary owners configured — API defaults to primary only

      const payload =
        selectAllMode && selectAllFilters
          ? { selectAll: true, filters: selectAllFilters, owner_fields: ownerFieldsArray }
          : { findingIds: selectedFindingIds, owner_fields: ownerFieldsArray };

      const response = await apiPost<BulkEmailResponse>('/api/findings/bulk-email', payload);

      if (response.emailsSent > 0) {
        toast({
          title: 'Emails sent successfully',
          description: `Sent ${response.emailsSent} email${response.emailsSent > 1 ? 's' : ''} to ${response.recipients.map((r) => r.name).join(', ')}`,
        });
      }

      if (response.skippedNoEmail && response.skippedNoEmail > 0) {
        toast({
          title: 'Some owners skipped',
          description: `${response.skippedNoEmail} owner${response.skippedNoEmail > 1 ? 's' : ''} skipped due to missing email address`,
          variant: 'destructive',
        });
      }

      if (response.errors && response.errors.length > 0) {
        toast({
          title: 'Some emails failed',
          description: `Failed to send to: ${response.errors.map((e) => e.email).join(', ')}`,
          variant: 'destructive',
        });
      }

      if (
        response.emailsSent === 0 &&
        !response.skippedNoEmail &&
        (!response.errors || response.errors.length === 0)
      ) {
        toast({
          title: 'No emails sent',
          description:
            'No matching owners were found for the selected findings. Ensure records have assigned owners in HubSpot.',
          variant: 'destructive',
        });
      }

      onOpenChange(false);
    } catch (err) {
      console.error('[BulkEmailModal] Send failed:', err);
      toast({
        title: 'Failed to send emails',
        description: err instanceof Error ? err.message : 'An unexpected error occurred',
        variant: 'destructive',
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={isSending ? undefined : onOpenChange}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <Mail className="w-5 h-5" />
            Email Owners
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Send notification emails to owners about their flagged records.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto py-4">
          {/* Summary */}
          <div className="bg-slate-50 rounded-lg p-4 mb-4">
            {selectAllMode ? (
              <div className="text-sm text-slate-600">
                Emails will be sent to all owners of{' '}
                <span className="font-medium text-slate-900">{totalCount ?? 0}</span> matching
                finding{(totalCount ?? 0) !== 1 ? 's' : ''}. Findings will be grouped by owner
                automatically.
              </div>
            ) : (
              <div className="text-sm text-slate-600">
                <span className="font-medium text-slate-900">{ownerGroups.length}</span> owner
                {ownerGroups.length !== 1 ? 's' : ''} will receive emails for{' '}
                <span className="font-medium text-slate-900">{selectedFindingIds.length}</span>{' '}
                finding{selectedFindingIds.length !== 1 ? 's' : ''}
              </div>
            )}
          </div>

          {/* Owner field selection — only show when secondary owners are configured */}
          {hasSecondaryOwners && (
            <div className="border rounded-lg p-3 mb-4">
              <p className="text-xs font-medium text-slate-700 mb-2">Send to:</p>
              <div className="flex flex-wrap gap-3">
                {ownerFields.map((field) => (
                  <label
                    key={field.canonical_field}
                    className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer"
                  >
                    <Checkbox
                      checked={selectedOwnerFields.has(field.canonical_field)}
                      onCheckedChange={() => toggleOwnerField(field.canonical_field)}
                    />
                    {field.label}
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Owner Groups (shown only for page-level selection) */}
          {!selectAllMode && (
            <div className="space-y-2">
              {ownerGroups.map((group) => (
                <Collapsible
                  key={group.ownerName}
                  open={expandedOwners.has(group.ownerName)}
                  onOpenChange={() => toggleOwner(group.ownerName)}
                >
                  <CollapsibleTrigger className="w-full">
                    <div className="flex items-center justify-between p-3 bg-white border rounded-lg hover:bg-slate-50 transition-colors">
                      <div className="flex items-center gap-3">
                        <Avatar className="h-8 w-8">
                          <AvatarFallback className="text-xs bg-slate-100 text-slate-600">
                            {group.ownerInitials}
                          </AvatarFallback>
                        </Avatar>
                        <div className="text-left">
                          <div className="font-medium text-sm">{group.ownerName}</div>
                          <div className="text-xs text-slate-500">
                            {group.findings.length} finding{group.findings.length !== 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                      {expandedOwners.has(group.ownerName) ? (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="ml-11 mt-2 space-y-2">
                      {group.findings.map((finding) => {
                        const signalStyle = SIGNAL_STYLES[finding.signal] || {
                          bg: 'bg-slate-100',
                          text: 'text-slate-800',
                        };
                        const signalLabel = SIGNAL_LABELS[finding.signal] || finding.signal;

                        return (
                          <div
                            key={finding.id}
                            className="p-3 bg-slate-50 rounded-lg border border-slate-100"
                          >
                            <div className="flex items-start justify-between gap-2 mb-2">
                              <div className="font-medium text-sm text-slate-900 truncate flex-1">
                                {finding.entityName}
                              </div>
                              {finding.entityType === 'deal' && finding.value > 0 && (
                                <div className="text-sm font-medium text-slate-600 whitespace-nowrap">
                                  {formatCurrency(finding.value, currency)}
                                </div>
                              )}
                            </div>
                            {finding.companyName && (
                              <div className="text-xs text-slate-500 mb-2">
                                {finding.companyName}
                              </div>
                            )}
                            <div className="flex gap-1.5 flex-wrap">
                              <Badge className={`${signalStyle.bg} ${signalStyle.text} text-xs`}>
                                {signalLabel}
                              </Badge>
                              {finding.signalCategory && (
                                <Badge variant="outline" className="text-xs">
                                  {finding.signalCategory}
                                </Badge>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </div>
          )}

          {/* Warning if no owners */}
          {!selectAllMode && ownerGroups.length === 0 && (
            <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-lg">
              <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" />
              <div className="text-sm text-amber-800">
                No owners found for the selected findings. Owners need to be assigned in HubSpot.
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 pt-4 border-t border-border">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSending}>
            Cancel
          </Button>
          <Button
            onClick={handleSend}
            disabled={isSending || (!selectAllMode && ownerGroups.length === 0)}
          >
            {isSending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Sending...
              </>
            ) : selectAllMode ? (
              <>
                <Mail className="h-4 w-4 mr-2" />
                Send Emails
              </>
            ) : (
              <>
                <Mail className="h-4 w-4 mr-2" />
                Send {ownerGroups.length} Email{ownerGroups.length !== 1 ? 's' : ''}
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
