/**
 * AddColumnPicker — Searchable, sectioned field picker
 *
 * Used by both ColumnConfigPopover ("+ Add Column" section)
 * and the table header "+" button. Single implementation.
 *
 * Accepts sections (e.g. "Hidden Columns", "Deal", "Lead Custom Fields")
 * instead of flat fields. Search filters across all sections.
 */

import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import type { AddableSection } from '@/hooks/queries/useColumnConfig';

type AddColumnPickerProps = {
  sections: AddableSection[];
  onAdd: (key: string) => void;
  /** Render prop for the trigger element. Defaults to a "+" icon button. */
  trigger?: React.ReactNode;
  /** Popover alignment */
  align?: 'start' | 'center' | 'end';
  /** Popover side */
  side?: 'top' | 'right' | 'bottom' | 'left';
};

export function AddColumnPicker({
  sections,
  onAdd,
  trigger,
  align = 'end',
  side = 'bottom',
}: AddColumnPickerProps) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);

  const query = search.toLowerCase();

  // Filter sections — keep only items that match search, remove empty sections
  const filteredSections = sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => item.label.toLowerCase().includes(query)),
    }))
    .filter((section) => section.items.length > 0);

  const totalItems = filteredSections.reduce((sum, s) => sum + s.items.length, 0);

  const handleAdd = (key: string) => {
    onAdd(key);
    setSearch('');
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <button className="flex items-center gap-1 h-7 px-1 rounded hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors text-xs font-medium uppercase tracking-wider whitespace-nowrap">
            Add Column
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent side={side} align={align} className="w-60 p-2">
        <div className="relative mb-2">
          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search fields..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-7 h-8 text-sm"
          />
        </div>
        <div className="max-h-64 overflow-y-auto">
          {totalItems === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-3">No fields available</p>
          ) : (
            filteredSections.map((section) => (
              <div key={section.label}>
                <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider px-2 pt-2 pb-1">
                  {section.label}
                </div>
                {section.items.map((item) => (
                  <button
                    key={item.key}
                    onClick={() => handleAdd(item.key)}
                    className="flex items-center w-full px-2 py-1.5 text-sm hover:bg-muted/50 rounded transition-colors text-left"
                  >
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
