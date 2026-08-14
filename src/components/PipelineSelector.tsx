import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { ChevronsUpDown, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Pipeline {
  value: string;
  label: string;
}

const DEFAULT_PIPELINES: Pipeline[] = [
  { value: 'sales-pipeline', label: 'Sales Pipeline' },
  { value: 'enterprise-pipeline', label: 'Enterprise Pipeline' },
  { value: 'renewal-pipeline', label: 'Renewal Pipeline' },
  { value: 'partner-pipeline', label: 'Partner Pipeline' },
  { value: 'inbound-pipeline', label: 'Inbound Pipeline' },
  { value: 'outbound-pipeline', label: 'Outbound Pipeline' },
];

interface PipelineSelectorProps {
  pipelines?: Pipeline[];
  selectedPipelines?: string[];
  onChange?: (pipelines: string[]) => void;
}

export const PipelineSelector = ({
  pipelines,
  selectedPipelines: externalSelectedPipelines,
  onChange,
}: PipelineSelectorProps) => {
  const [open, setOpen] = useState(false);

  // Use provided pipelines or fall back to defaults
  const displayPipelines = pipelines?.length ? pipelines : DEFAULT_PIPELINES;

  // Default selection: first two pipelines if no external selection provided
  const defaultSelection = displayPipelines.slice(0, 2).map((p) => p.value);
  const [internalSelected, setInternalSelected] = useState<string[]>(defaultSelection);

  // Use external selection if provided, otherwise use internal state
  const selected = externalSelectedPipelines ?? internalSelected;

  // Sync internal state when external selection changes
  useEffect(() => {
    if (externalSelectedPipelines) {
      setInternalSelected(externalSelectedPipelines);
    }
  }, [externalSelectedPipelines]);

  const togglePipeline = (value: string) => {
    const newSelection = selected.includes(value)
      ? selected.filter((p) => p !== value)
      : [...selected, value];
    setInternalSelected(newSelection);
    onChange?.(newSelection);
  };

  const getSelectedLabels = () => {
    if (selected.length === 0) return 'Select pipelines...';
    if (selected.length === 1) {
      const pipeline = displayPipelines.find((p) => p.value === selected[0]);
      return pipeline?.label || selected[0];
    }
    return `${selected.length} pipelines selected`;
  };

  return (
    <div className="space-y-3">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-[300px] justify-between bg-white"
          >
            {getSelectedLabels()}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search pipelines..." />
            <CommandList>
              <CommandEmpty>No pipeline found.</CommandEmpty>
              <CommandGroup>
                {displayPipelines.map((pipeline) => (
                  <CommandItem
                    key={pipeline.value}
                    value={pipeline.value}
                    onSelect={() => togglePipeline(pipeline.value)}
                    className="cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          'h-4 w-4 border rounded flex items-center justify-center transition-colors',
                          selected.includes(pipeline.value)
                            ? 'bg-primary border-primary'
                            : 'border-gray-300 bg-white'
                        )}
                      >
                        {selected.includes(pipeline.value) && (
                          <Check className="h-3 w-3 text-white" />
                        )}
                      </div>
                      <span
                        className={cn(
                          'text-sm',
                          selected.includes(pipeline.value) && 'font-medium'
                        )}
                      >
                        {pipeline.label}
                      </span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {/* Selected pipelines display */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {selected.map((value) => {
            const pipeline = displayPipelines.find((p) => p.value === value);
            return (
              <span
                key={value}
                className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200"
              >
                {pipeline?.label || value}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};
