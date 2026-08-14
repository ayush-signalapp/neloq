import { useState } from 'react';
import { Check, ChevronDown, AlertTriangle, Plus } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { SignalExtensionInput } from './SignalExtensionInput';

export interface ConfigurableSignal {
  name: string;
  extensionLabel: string;
  checkboxLabel: string;
}

export interface SignalConfig {
  keywords: string[];
  trackOther: boolean;
}

interface EnhancedMagicMultiSelectProps {
  values: string[];
  options: string[];
  onChange: (values: string[]) => void;
  configurableSignals?: ConfigurableSignal[];
  signalConfig?: Record<string, SignalConfig>;
  onConfigChange?: (signalName: string, keywords: string[], trackOther: boolean) => void;
  placeholder?: string;
  showSearch?: boolean;
}

export const EnhancedMagicMultiSelect = ({
  values,
  options,
  onChange,
  configurableSignals = [],
  signalConfig = {},
  onConfigChange,
  placeholder = 'Select...',
  showSearch = true,
}: EnhancedMagicMultiSelectProps) => {
  const [open, setOpen] = useState(false);
  const [expandedSignal, setExpandedSignal] = useState<string | null>(null);

  const toggleValue = (value: string) => {
    if (values.includes(value)) {
      onChange(values.filter((v) => v !== value));
    } else {
      // Handle mutual exclusivity for "All human touchpoints" and specific activity types
      if (value === 'All human touchpoints') {
        // Selecting "All human touchpoints" deselects all specific types
        onChange([value]);
      } else if (values.includes('All human touchpoints')) {
        // Selecting a specific type deselects "All human touchpoints"
        onChange([value]);
      } else {
        onChange([...values, value]);
      }
    }
  };

  const isConfigurable = (option: string): ConfigurableSignal | undefined => {
    return configurableSignals.find((cs) => cs.name === option);
  };

  const isConfigured = (signalName: string): boolean => {
    const config = signalConfig[signalName];
    return config ? config.keywords.length > 0 : false;
  };

  const needsConfiguration = (option: string): boolean => {
    const configurable = isConfigurable(option);
    if (!configurable) return false;
    return !isConfigured(option);
  };

  const handlePlusClick = (e: React.MouseEvent, signalName: string) => {
    e.stopPropagation();
    setExpandedSignal(expandedSignal === signalName ? null : signalName);
  };

  const handleConfigChange = (signalName: string, keywords: string[], trackOther: boolean) => {
    onConfigChange?.(signalName, keywords, trackOther);
  };

  const displayText =
    values.length === 0
      ? placeholder
      : values.length === 1
        ? values[0]
        : `${values.length} selected`;

  return (
    <Popover
      open={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        if (!isOpen) {
          setExpandedSignal(null);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button className="inline-flex items-center gap-1 font-semibold text-blue-600 border-b border-dotted border-blue-200 cursor-pointer hover:bg-blue-50 px-1 rounded transition-colors">
          {displayText}
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          {showSearch && <CommandInput placeholder="Search..." />}
          <CommandList>
            <CommandEmpty>No results found.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const configurable = isConfigurable(option);
                const needsConfig = needsConfiguration(option);
                const isExpanded = expandedSignal === option;

                return (
                  <div key={option}>
                    <CommandItem
                      value={option}
                      onSelect={() => toggleValue(option)}
                      className="flex items-center justify-between"
                    >
                      <div className="flex items-center">
                        <div
                          className={cn(
                            'mr-2 flex h-4 w-4 items-center justify-center rounded border border-slate-300',
                            values.includes(option) ? 'bg-blue-600 border-blue-600' : 'bg-white'
                          )}
                        >
                          {values.includes(option) && <Check className="h-3 w-3 text-white" />}
                        </div>
                        {option}
                      </div>

                      {configurable && (
                        <div className="flex items-center gap-1 ml-2">
                          {needsConfig && <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />}
                          <button
                            type="button"
                            onClick={(e) => handlePlusClick(e, option)}
                            className={cn(
                              'p-0.5 rounded hover:bg-slate-200 transition-colors',
                              isExpanded && 'bg-slate-200'
                            )}
                          >
                            <Plus className="h-3.5 w-3.5 text-slate-500" />
                          </button>
                        </div>
                      )}
                    </CommandItem>

                    {/* Extension panel */}
                    {configurable && isExpanded && (
                      <SignalExtensionInput
                        label={configurable.extensionLabel}
                        values={signalConfig[option]?.keywords || []}
                        onChange={(keywords) =>
                          handleConfigChange(
                            option,
                            keywords,
                            signalConfig[option]?.trackOther || false
                          )
                        }
                        checkboxLabel={configurable.checkboxLabel}
                        checkboxChecked={signalConfig[option]?.trackOther || false}
                        onCheckboxChange={(checked) =>
                          handleConfigChange(option, signalConfig[option]?.keywords || [], checked)
                        }
                      />
                    )}
                  </div>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
