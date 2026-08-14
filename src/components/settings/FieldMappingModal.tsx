import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { AlertCircle, Info, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import {
  useFieldMappings,
  useAvailableProperties,
  useSaveFieldMappings,
  useRefreshPropertyCatalog,
  type AvailableProperty,
} from '@/hooks/queries/useFieldMapping';

// ============================================================================
// Types
// ============================================================================

interface FieldMappingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultEntityType?: 'deal' | 'lead';
}

/** Canonical fields that can be remapped, per entity type */
const CORE_FIELDS = {
  deal: [
    { canonical: 'deal_value', label: 'Deal Value', compatibleTypes: ['number'] },
    { canonical: 'deal_owner', label: 'Deal Owner', compatibleTypes: null },
    { canonical: 'close_date', label: 'Close Date', compatibleTypes: ['date', 'datetime'] },
    { canonical: 'deal_name', label: 'Deal Name', compatibleTypes: ['string'] },
    { canonical: 'deal_stage', label: 'Deal Stage', compatibleTypes: ['enumeration'] },
    { canonical: 'deal_pipeline', label: 'Pipeline', compatibleTypes: ['enumeration'] },
  ],
  lead: [
    { canonical: 'lead_owner', label: 'Lead Owner', compatibleTypes: null },
    { canonical: 'lead_status', label: 'Lead Status', compatibleTypes: ['enumeration'] },
    { canonical: 'lead_source', label: 'Lead Source', compatibleTypes: ['string', 'enumeration'] },
  ],
} as const;

/** Owner canonical field prefixes for adding secondary owners */
const OWNER_CANONICAL_PREFIX = {
  deal: 'deal_owner',
  lead: 'lead_owner',
} as const;

// ============================================================================
// Component
// ============================================================================

export function FieldMappingModal({
  open,
  onOpenChange,
  defaultEntityType = 'deal',
}: FieldMappingModalProps) {
  const [activeTab, setActiveTab] = useState<'deal' | 'lead'>(defaultEntityType);
  const { toast } = useToast();
  const refreshCatalog = useRefreshPropertyCatalog();

  // Reset tab when modal opens with a specific default
  useEffect(() => {
    if (open) setActiveTab(defaultEntityType);
  }, [open, defaultEntityType]);

  // Toast feedback for catalog refresh
  useEffect(() => {
    if (refreshCatalog.isSuccess) {
      toast({
        title: 'Properties refreshed',
        description: `Synced ${refreshCatalog.data?.properties_synced ?? 0} properties from HubSpot.`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshCatalog.isSuccess]);

  useEffect(() => {
    if (refreshCatalog.isError) {
      toast({
        title: 'Failed to refresh',
        description: 'Could not sync properties from HubSpot. Check your CRM connection.',
        variant: 'destructive',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshCatalog.isError]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>CRM Field Configuration</DialogTitle>
          <DialogDescription>
            Configure how CRM fields map to Neloq concepts and select custom fields to import.
          </DialogDescription>
        </DialogHeader>

        {/* Compact underline tabs + Refresh button */}
        <div className="flex items-center justify-between border-b">
          <div className="flex">
            <button
              onClick={() => setActiveTab('deal')}
              className={cn(
                'px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px',
                activeTab === 'deal'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              Deal Fields
            </button>
            <button
              onClick={() => setActiveTab('lead')}
              className={cn(
                'px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px',
                activeTab === 'lead'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              Lead Fields
            </button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => refreshCatalog.mutate(activeTab)}
            disabled={refreshCatalog.isPending}
            className="text-xs text-muted-foreground"
          >
            {refreshCatalog.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 mr-1" />
            )}
            Sync from CRM
          </Button>
        </div>

        <div className="mt-4 space-y-6">
          <EntityFieldConfig entityType={activeTab} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Per-entity configuration panel
// ============================================================================

function EntityFieldConfig({ entityType }: { entityType: 'deal' | 'lead' }) {
  const { toast } = useToast();
  const { data: mappings, isLoading: mappingsLoading } = useFieldMappings(entityType);
  const {
    data: propertiesData,
    isLoading: propertiesLoading,
    error: propertiesError,
  } = useAvailableProperties(entityType, true);
  const saveMutation = useSaveFieldMappings();
  const importListRef = useRef<HTMLDivElement>(null);

  // Local state for edits
  const [localCoreMappings, setLocalCoreMappings] = useState<Record<string, string>>({});
  const [secondaryOwners, setSecondaryOwners] = useState<
    Array<{ crm_property: string; label: string }>
  >([]);
  const [localCustomFields, setLocalCustomFields] = useState<
    Array<{
      id?: string;
      attribute_schema_key: string;
      attribute_label: string;
      attribute_description?: string | null;
      data_type?: string;
      is_findings_visible: boolean;
      is_llm_context: boolean;
      is_scope_filterable: boolean;
      is_new?: boolean;
    }>
  >([]);
  const [removedCustomFieldIds, setRemovedCustomFieldIds] = useState<string[]>([]);
  const [hasChanges, setHasChanges] = useState(false);

  // Initialize local state from server data
  useEffect(() => {
    if (mappings) {
      const coreMap: Record<string, string> = {};
      const owners: Array<{ crm_property: string; label: string }> = [];

      for (const m of mappings.core_mappings) {
        coreMap[m.canonical_field] = m.crm_property;
        // Detect secondary owners (deal_owner_2, deal_owner_3, lead_owner_2, etc.)
        const ownerPrefix = OWNER_CANONICAL_PREFIX[entityType];
        if (m.canonical_field.startsWith(ownerPrefix) && m.canonical_field !== ownerPrefix) {
          owners.push({
            crm_property: m.crm_property,
            label: m.display_label || `Owner ${owners.length + 2}`,
          });
        }
      }

      setLocalCoreMappings(coreMap);
      setSecondaryOwners(owners);
      setLocalCustomFields(
        (mappings.custom_fields || []).map((f) => ({
          id: f.id,
          attribute_schema_key: f.attribute_schema_key,
          attribute_label: f.attribute_label,
          attribute_description: f.attribute_description,
          data_type: f.data_type,
          is_findings_visible: f.is_findings_visible,
          is_llm_context: f.is_llm_context,
          is_scope_filterable: f.is_scope_filterable ?? false,
        }))
      );
      setRemovedCustomFieldIds([]);
      setHasChanges(false);
    }
  }, [mappings, entityType]);

  const properties = useMemo(() => propertiesData?.properties || [], [propertiesData]);

  // Check for token expired error
  const isTokenExpired =
    propertiesError &&
    typeof propertiesError === 'object' &&
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    'error' in (propertiesError as any) &&
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (propertiesError as any).error === 'token_expired';

  // Filter properties for core mapping dropdowns, with current value fallback
  const getFilteredProperties = useCallback(
    (canonical: string, compatibleTypes: readonly string[] | null) => {
      let filtered = compatibleTypes
        ? properties.filter((p) => compatibleTypes.includes(p.type))
        : properties;

      // Ensure the currently mapped value appears even if not in filtered list
      const currentValue = localCoreMappings[canonical];
      if (currentValue && !filtered.some((p) => p.name === currentValue)) {
        const fullMatch = properties.find((p) => p.name === currentValue);
        if (fullMatch) {
          filtered = [fullMatch, ...filtered];
        } else {
          // Property not in catalog — show raw name as placeholder
          filtered = [
            {
              name: currentValue,
              label: currentValue,
              type: 'unknown',
              referencedObjectType: null,
              description: null,
              is_custom: false,
              is_imported: false,
              is_findings_visible: false,
              is_llm_context: false,
            },
            ...filtered,
          ];
        }
      }

      return filtered;
    },
    [properties, localCoreMappings]
  );

  // Owner-type properties filtered by referencedObjectType
  const ownerProperties = useMemo(() => {
    const filtered = properties.filter((p) => p.referencedObjectType === 'OWNER');
    // If no owner-type properties found (pre-migration data), fall back to all properties
    return filtered.length > 0 ? filtered : properties;
  }, [properties]);

  // Properties available for custom field import (not already imported)
  const importableProperties = useMemo(() => {
    const importedKeys = new Set(localCustomFields.map((f) => f.attribute_schema_key));
    const coreKeys = new Set(Object.values(localCoreMappings));

    return properties.filter((p) => !importedKeys.has(p.name) && !coreKeys.has(p.name));
  }, [properties, localCustomFields, localCoreMappings]);

  const updateCoreMapping = (canonical: string, crmProperty: string) => {
    setLocalCoreMappings((prev) => ({ ...prev, [canonical]: crmProperty }));
    setHasChanges(true);
  };

  const addSecondaryOwner = () => {
    if (secondaryOwners.length >= 2) return;
    setSecondaryOwners((prev) => [
      ...prev,
      { crm_property: '', label: `Owner ${prev.length + 2}` },
    ]);
    setHasChanges(true);
  };

  const updateSecondaryOwner = (index: number, crmProperty: string) => {
    setSecondaryOwners((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], crm_property: crmProperty };
      return updated;
    });
    setHasChanges(true);
  };

  const updateSecondaryOwnerLabel = (index: number, label: string) => {
    setSecondaryOwners((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], label };
      return updated;
    });
    setHasChanges(true);
  };

  const removeSecondaryOwner = (index: number) => {
    setSecondaryOwners((prev) => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const addCustomField = (prop: AvailableProperty) => {
    setLocalCustomFields((prev) => [
      ...prev,
      {
        attribute_schema_key: prop.name,
        attribute_label: prop.label,
        attribute_description: prop.description,
        data_type: prop.type,
        is_findings_visible: true,
        is_llm_context: false,
        is_scope_filterable: false,
        is_new: true,
      },
    ]);
    setHasChanges(true);
  };

  const updateCustomFieldFlag = (
    index: number,
    flag: 'is_llm_context' | 'is_scope_filterable',
    value: boolean
  ) => {
    setLocalCustomFields((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [flag]: value };
      return updated;
    });
    setHasChanges(true);
  };

  const removeCustomField = (index: number) => {
    const field = localCustomFields[index];
    if (field.id) {
      setRemovedCustomFieldIds((prev) => [...prev, field.id!]);
    }
    setLocalCustomFields((prev) => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const handleSave = async () => {
    const ownerPrefix = OWNER_CANONICAL_PREFIX[entityType];

    // Build core mappings payload
    const coreMappingsPayload = Object.entries(localCoreMappings).map(
      ([canonical, crmProperty]) => {
        const existing = mappings?.core_mappings.find((m) => m.canonical_field === canonical);
        const coreField = CORE_FIELDS[entityType].find((f) => f.canonical === canonical);
        return {
          canonical_field: canonical,
          crm_property: crmProperty,
          display_label: coreField?.label || existing?.display_label || canonical,
          crm_attribute_id: existing?.crm_attribute_id || null,
        };
      }
    );

    // Add secondary owner mappings with custom labels
    secondaryOwners.forEach((owner, index) => {
      if (owner.crm_property) {
        coreMappingsPayload.push({
          canonical_field: `${ownerPrefix}_${index + 2}`,
          crm_property: owner.crm_property,
          display_label: owner.label.trim() || `Owner ${index + 2}`,
          crm_attribute_id: null,
        });
      }
    });

    try {
      await saveMutation.mutateAsync({
        entity_type: entityType,
        core_mappings: coreMappingsPayload,
        custom_fields: localCustomFields,
        removed_custom_field_ids:
          removedCustomFieldIds.length > 0 ? removedCustomFieldIds : undefined,
      });

      toast({
        title: 'Field mappings saved',
        description: `${entityType === 'deal' ? 'Deal' : 'Lead'} field configuration updated successfully.`,
      });
      setHasChanges(false);
    } catch {
      toast({
        title: 'Error saving field mappings',
        description: 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  if (mappingsLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Token expired alert */}
      {isTokenExpired && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Your HubSpot connection has expired. Reconnect HubSpot to configure field mappings.
          </span>
        </div>
      )}

      {/* Section 1: Core Mappings */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-foreground">Core Field Mappings</h4>
        <p className="text-xs text-muted-foreground">
          Map CRM properties to the fields Neloq uses for analysis.
        </p>

        <div className="space-y-3">
          {CORE_FIELDS[entityType]
            .filter((f) => !f.canonical.includes('_owner'))
            .map((field) => (
              <div key={field.canonical} className="flex items-center gap-3">
                <Label className="w-32 shrink-0 text-sm">{field.label}</Label>
                <Select
                  value={localCoreMappings[field.canonical] || ''}
                  onValueChange={(v) => updateCoreMapping(field.canonical, v)}
                  disabled={propertiesLoading}
                >
                  <SelectTrigger className="w-64">
                    <SelectValue placeholder="Select property..." />
                  </SelectTrigger>
                  <SelectContent>
                    {getFilteredProperties(field.canonical, field.compatibleTypes).map((p) => (
                      <SelectItem key={p.name} value={p.name}>
                        {p.label}
                        {p.is_custom && (
                          <span className="ml-1 text-xs text-muted-foreground">(custom)</span>
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
        </div>
      </div>

      <Separator />

      {/* Section 2: Owner Fields */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-foreground">Owner Fields</h4>
        <p className="text-xs text-muted-foreground">
          Define which fields represent ownership. You can add up to 2 secondary owner fields.
        </p>

        {/* Primary owner */}
        <div className="flex items-center gap-3">
          <Label className="w-32 shrink-0 text-sm">Primary Owner</Label>
          <Select
            value={localCoreMappings[OWNER_CANONICAL_PREFIX[entityType]] || ''}
            onValueChange={(v) => updateCoreMapping(OWNER_CANONICAL_PREFIX[entityType], v)}
            disabled={propertiesLoading}
          >
            <SelectTrigger className="w-64">
              <SelectValue placeholder="Select property..." />
            </SelectTrigger>
            <SelectContent>
              {ownerProperties.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Secondary owners with editable labels */}
        {secondaryOwners.map((owner, index) => (
          <div key={index} className="flex items-center gap-2">
            <Input
              value={owner.label}
              onChange={(e) => updateSecondaryOwnerLabel(index, e.target.value)}
              className="w-32 text-sm"
              placeholder={`Owner ${index + 2}`}
            />
            <Select
              value={owner.crm_property || ''}
              onValueChange={(v) => updateSecondaryOwner(index, v)}
              disabled={propertiesLoading}
            >
              <SelectTrigger className="w-64">
                <SelectValue placeholder="Select property..." />
              </SelectTrigger>
              <SelectContent>
                {ownerProperties.map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => removeSecondaryOwner(index)}
              className="shrink-0"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        ))}

        {secondaryOwners.length < 2 && (
          <Button
            variant="outline"
            size="sm"
            onClick={addSecondaryOwner}
            disabled={propertiesLoading}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add Owner Field
          </Button>
        )}
      </div>

      <Separator />

      {/* Section 3: Custom Fields */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-foreground">Custom Fields</h4>
        <p className="text-xs text-muted-foreground">
          Import additional CRM fields for analysis and findings display.
        </p>

        {/* Import field combobox */}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" disabled={propertiesLoading || !!isTokenExpired}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              Import Field
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="w-72 p-0"
            align="start"
            side="bottom"
            avoidCollisions
            onWheel={(e) => {
              // Radix Dialog's react-remove-scroll blocks wheel events on Popover
              // portals (outside Dialog's scroll boundary). Manually scroll the
              // cmdk list to bypass the scroll lock.
              const list = importListRef.current;
              if (!list) return;
              const { scrollTop, scrollHeight, clientHeight } = list;
              const atTop = scrollTop === 0 && e.deltaY < 0;
              const atBottom = scrollTop + clientHeight >= scrollHeight && e.deltaY > 0;
              if (atTop || atBottom) return;
              list.scrollTop += e.deltaY;
              e.preventDefault();
            }}
          >
            <Command className="overflow-visible [&_[cmdk-list]]:max-h-[200px]">
              <CommandInput placeholder="Search fields..." />
              <CommandList ref={importListRef}>
                <CommandEmpty>No fields found.</CommandEmpty>
                <CommandGroup heading="Available Fields">
                  {importableProperties.map((p) => (
                    <CommandItem key={p.name} value={p.label} onSelect={() => addCustomField(p)}>
                      <span>{p.label}</span>
                      {p.is_custom && (
                        <Badge variant="outline" className="ml-auto text-xs">
                          custom
                        </Badge>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        {/* Imported custom fields list — table layout with column headers */}
        {localCustomFields.length > 0 && (
          <div>
            {/* Column headers */}
            <div className="flex items-center gap-3 px-3 pb-2">
              <span className="flex-1" />
              <div className="flex items-center gap-2">
                <span className="w-[70px] text-center text-[11px] font-medium text-muted-foreground">
                  Show in Filters
                </span>
                <span className="flex items-center gap-1 w-[70px] text-center text-[11px] font-medium text-muted-foreground">
                  <span className="flex-1 text-center">Agent Scope</span>
                  <TooltipProvider delayDuration={200}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-3 w-3 text-muted-foreground/50 cursor-help" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[220px] text-xs">
                        Enable this for fields which you would want the Agents to look at for Risks
                        &amp; Opportunities.
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </span>
              </div>
              {/* Spacer matching delete button width */}
              <div className="w-7 shrink-0" />
            </div>

            {/* Field rows */}
            <div>
              {localCustomFields.map((field, index) => (
                <div key={field.attribute_schema_key} className="flex items-center gap-3 px-3 py-2">
                  <span className="flex-1 text-sm font-medium">{field.attribute_label}</span>

                  <div className="flex items-center gap-2">
                    <div className="w-[70px] flex justify-center">
                      <Checkbox
                        checked={field.is_scope_filterable}
                        onCheckedChange={(checked) =>
                          updateCustomFieldFlag(index, 'is_scope_filterable', !!checked)
                        }
                      />
                    </div>
                    <div className="w-[70px] flex justify-center">
                      <Checkbox
                        checked={field.is_llm_context}
                        onCheckedChange={(checked) =>
                          updateCustomFieldFlag(index, 'is_llm_context', !!checked)
                        }
                      />
                    </div>
                  </div>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    onClick={() => removeCustomField(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <Separator />

      {/* Footer */}
      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={!hasChanges || saveMutation.isPending}>
          {saveMutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          Save Changes
        </Button>
      </div>
    </div>
  );
}
