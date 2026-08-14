import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import { CRITERIA_OPTIONS, CriteriaType } from './types';

interface CriteriaTypeMenuProps {
  trigger: React.ReactNode;
  onSelect: (type: CriteriaType) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export const CriteriaTypeMenu = ({
  trigger,
  onSelect,
  open,
  onOpenChange,
}: CriteriaTypeMenuProps) => {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandList>
            <CommandGroup heading="Select rule type">
              {CRITERIA_OPTIONS.map((option) => (
                <CommandItem
                  key={option.type}
                  value={option.type}
                  onSelect={() => {
                    onSelect(option.type);
                    onOpenChange?.(false);
                  }}
                  className="cursor-pointer"
                >
                  <span className="mr-2">{option.icon}</span>
                  {option.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
