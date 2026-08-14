import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EngagementLogicCardProps {
  compact?: boolean;
  showSaveButton?: boolean;
  onChange?: () => void;
  initialData?: Array<{
    type: string;
    label: string;
    is_human: boolean;
  }>;
  savedActivities?: string[]; // For persistence
  onSave?: (activities: string[]) => void;
}

// Removed default activities - will use activities from initialData only

export const EngagementLogicCard = ({
  compact = false,
  showSaveButton = true,
  onChange,
  initialData,
  savedActivities,
  onSave,
}: EngagementLogicCardProps) => {
  // Initialize from savedActivities, initialData, or empty
  const getInitialActivities = (): string[] => {
    // Prioritize saved activities for persistence
    if (savedActivities && savedActivities.length > 0) {
      return savedActivities;
    }
    if (initialData && initialData.length > 0) {
      return initialData
        .filter((activity) => activity.is_human === true)
        .map((activity) => activity.label);
    }
    // No default fallback - return empty array if no initialData
    return [];
  };

  // Get all available activities from initialData or empty array (no defaults)
  const availableActivities = useMemo(() => {
    if (initialData && initialData.length > 0) {
      return initialData.map((a) => a.label);
    }
    return [];
  }, [initialData]);

  const [selectedActivities, setSelectedActivities] = useState<string[]>(getInitialActivities());
  const [activityComboOpen, setActivityComboOpen] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  // Update selected activities when savedActivities or initialData changes (when modal reopens)
  useEffect(() => {
    const activities = getInitialActivities();
    setSelectedActivities(activities);
    setHasChanges(false); // Reset changes flag when modal reopens
  }, [savedActivities, JSON.stringify(initialData)]);

  const handleChange = (newActivities?: string[]) => {
    setHasChanges(true);
    onChange?.();
    // Auto-save when showSaveButton is false (modal will handle closing)
    if (!showSaveButton && onSave && newActivities) {
      onSave(newActivities);
    }
  };

  const handleSave = () => {
    if (onSave) {
      onSave(selectedActivities);
    }
    setHasChanges(false);
  };

  const content = (
    <div className="space-y-6">
      {/* Activity Selector */}
      <Popover open={activityComboOpen} onOpenChange={setActivityComboOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={activityComboOpen}
            className="w-auto min-w-[200px] justify-between"
          >
            {selectedActivities.length > 0
              ? `${selectedActivities.length} activities selected`
              : 'Select activities...'}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0 bg-background" align="start">
          <Command>
            <CommandInput placeholder="Search activities..." />
            <CommandEmpty>No activity found.</CommandEmpty>
            <CommandGroup>
              {/* Show only activities from initialData (no defaults) */}
              {availableActivities.map((activity) => (
                <CommandItem
                  key={activity}
                  value={activity}
                  onSelect={() => {
                    const newSelection = selectedActivities.includes(activity)
                      ? selectedActivities.filter((a) => a !== activity)
                      : [...selectedActivities, activity];
                    setSelectedActivities(newSelection);
                    handleChange(newSelection);
                  }}
                  className="cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <div
                      className={cn(
                        'h-4 w-4 border rounded flex items-center justify-center transition-colors',
                        selectedActivities.includes(activity)
                          ? 'bg-primary border-primary'
                          : 'border-border bg-background'
                      )}
                    >
                      {selectedActivities.includes(activity) && (
                        <Check className="h-3 w-3 text-primary-foreground" />
                      )}
                    </div>
                    <span>{activity}</span>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </Command>
        </PopoverContent>
      </Popover>

      {/* Separator */}
      <div className="border-t border-border" />

      {/* Selected Activities Grid */}
      <div className="space-y-3">
        <Label className="text-sm font-semibold text-gray-900">Selected Activities</Label>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
          {selectedActivities.map((activity) => (
            <div
              key={activity}
              className="flex items-center gap-3 p-2 rounded-md hover:bg-gray-50 border border-transparent hover:border-gray-100 transition-colors"
            >
              <Checkbox
                id={`selected-${activity}`}
                checked={true}
                onCheckedChange={() => {
                  const newSelection = selectedActivities.filter((a) => a !== activity);
                  setSelectedActivities(newSelection);
                  handleChange(newSelection);
                }}
              />
              <Label
                htmlFor={`selected-${activity}`}
                className="text-sm font-normal cursor-pointer"
              >
                {activity}
              </Label>
            </div>
          ))}
        </div>
      </div>

      {showSaveButton && (
        <div className="flex justify-end">
          <Button size="sm" onClick={handleSave} disabled={!hasChanges}>
            Save Changes
          </Button>
        </div>
      )}
    </div>
  );

  if (compact) {
    return content;
  }

  return (
    <Card className="bg-white rounded-xl border-gray-200 shadow-sm h-auto">
      <CardHeader>
        <CardTitle className="text-lg font-semibold text-gray-900">Engagement Logic</CardTitle>
        <CardDescription className="text-xs text-muted-foreground">
          Define what counts as 'Human Activity'.
        </CardDescription>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
};
