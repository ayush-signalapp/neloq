import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandGroup, CommandInput, CommandList } from '@/components/ui/command';
import { cn } from '@/lib/utils';

interface MagicMultiSelectProps {
  values: string[];
  options: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  showSearch?: boolean;
  disabledValues?: string[];
}

export const MagicMultiSelect = ({
  values,
  options,
  onChange,
  placeholder = 'Select...',
  showSearch = true,
  disabledValues = [],
}: MagicMultiSelectProps) => {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Custom filtering since we're using div elements instead of CommandItem
  const filteredOptions = options.filter((option) =>
    option.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const toggleValue = (value: string) => {
    if (disabledValues.includes(value) && !values.includes(value)) return;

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

  const displayText =
    values.length === 0
      ? placeholder
      : values.length === 1
        ? values[0]
        : `${values.length} selected`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="inline-flex items-center gap-1 font-semibold text-blue-600 border-b border-dotted border-blue-200 cursor-pointer hover:bg-blue-50 px-1 rounded transition-colors">
          {displayText}
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command shouldFilter={false}>
          {showSearch && (
            <CommandInput
              placeholder="Search..."
              value={searchQuery}
              onValueChange={setSearchQuery}
            />
          )}
          <CommandList>
            <CommandGroup>
              {filteredOptions.length === 0 && searchQuery && (
                <div className="py-6 text-center text-sm text-muted-foreground">
                  No results found.
                </div>
              )}
              {filteredOptions.map((option) => {
                const isDisabled = disabledValues.includes(option) && !values.includes(option);
                const isSelected = values.includes(option);

                return (
                  <div
                    key={option}
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={0}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={() => {
                      if (!isDisabled) {
                        toggleValue(option);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (!isDisabled) {
                          toggleValue(option);
                        }
                      }
                    }}
                    className={cn(
                      'relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground',
                      isDisabled && 'opacity-50 cursor-not-allowed'
                    )}
                  >
                    <div
                      className={cn(
                        'mr-2 flex h-4 w-4 items-center justify-center rounded border border-slate-300 pointer-events-none',
                        isSelected ? 'bg-blue-600 border-blue-600' : 'bg-white'
                      )}
                    >
                      {isSelected && <Check className="h-3 w-3 text-white" />}
                    </div>
                    <span className="pointer-events-none">{option}</span>
                    {isDisabled && (
                      <span className="ml-auto text-[10px] text-slate-400 font-normal italic pointer-events-none">
                        Already used
                      </span>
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
