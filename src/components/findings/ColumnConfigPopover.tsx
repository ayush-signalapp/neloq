/**
 * ColumnConfigPopover — View Settings-style full column management
 *
 * Lists all columns with drag-to-reorder, visibility toggles,
 * and remove buttons for custom columns. Uses shared AddColumnPicker
 * for adding custom attribute columns.
 */

import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  SlidersHorizontal,
  GripVertical,
  Eye,
  EyeOff,
  X,
  Loader2,
  Check,
  Plus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { ResolvedColumn, AddableSection } from '@/hooks/queries/useColumnConfig';
import { AddColumnPicker } from './AddColumnPicker';

// ─── Types ────────────────────────────────────────────────────────────

type ColumnConfigPopoverProps = {
  resolvedColumns: ResolvedColumn[];
  addableColumns: AddableSection[];
  onToggleVisibility: (key: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onAddColumn: (key: string) => void;
  onRemoveColumn: (key: string) => void;
  isSaving: boolean;
  savedAt: Date | null;
};

// ─── Sortable Item ────────────────────────────────────────────────────

function SortableColumnItem({
  column,
  onToggle,
  onRemove,
}: {
  column: ResolvedColumn;
  onToggle: () => void;
  onRemove?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: column.key,
    disabled: !column.hideable,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted/50 group"
    >
      {column.hideable ? (
        <button
          {...attributes}
          {...listeners}
          className="cursor-grab text-muted-foreground shrink-0"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
      ) : (
        <span className="w-3.5 shrink-0" />
      )}

      <span className={cn('flex-1 text-sm truncate', !column.hideable && 'text-muted-foreground')}>
        {column.label || column.key}
      </span>

      {/* Fixed-width right action area so eye icon stays aligned */}
      <div className="flex items-center gap-1 shrink-0 w-[40px] justify-end">
        {column.hideable && (
          <button
            onClick={onToggle}
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            {column.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
        )}

        {column.removable && onRemove ? (
          <button
            onClick={onRemove}
            className="text-muted-foreground hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          /* Spacer to keep eye icon aligned when there's no X button */
          column.hideable && <span className="w-3.5" />
        )}
      </div>
    </div>
  );
}

// ─── Main Popover ─────────────────────────────────────────────────────

export function ColumnConfigPopover({
  resolvedColumns,
  addableColumns,
  onToggleVisibility,
  onReorder,
  onAddColumn,
  onRemoveColumn,
  isSaving,
  savedAt,
}: ColumnConfigPopoverProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Filter out system columns that shouldn't appear in settings
  const HIDDEN_FROM_SETTINGS = new Set(['selection', 'actions']);
  const configurableColumns = resolvedColumns.filter((c) => !HIDDEN_FROM_SETTINGS.has(c.key));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    // Map indices back to resolvedColumns (which includes selection/actions)
    const oldIdx = resolvedColumns.findIndex((c) => c.key === active.id);
    const newIdx = resolvedColumns.findIndex((c) => c.key === over.id);
    if (oldIdx !== -1 && newIdx !== -1) {
      onReorder(oldIdx, newIdx);
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-10 px-3 gap-1.5 font-normal text-muted-foreground">
          <SlidersHorizontal className="w-3.5 h-3.5" />
          View Settings
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <div className="max-h-[60vh] overflow-y-auto">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={configurableColumns.map((c) => c.key)}
              strategy={verticalListSortingStrategy}
            >
              {configurableColumns.map((col) => (
                <SortableColumnItem
                  key={col.key}
                  column={col}
                  onToggle={() => onToggleVisibility(col.key)}
                  onRemove={col.removable ? () => onRemoveColumn(col.key) : undefined}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>

        <div className="border-t border-border mt-1 pt-1">
          <AddColumnPicker
            sections={addableColumns}
            onAdd={onAddColumn}
            side="right"
            align="start"
            trigger={
              <button className="flex items-center gap-2 w-full px-2 py-1.5 text-sm text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded transition-colors">
                <Plus className="h-3.5 w-3.5" />
                Add column
              </button>
            }
          />
        </div>

        {/* Save status footer */}
        <div className="border-t border-border mt-1 pt-1.5 px-2 flex items-center justify-end h-6">
          {isSaving && (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
            </span>
          )}
          {!isSaving && savedAt && (
            <span className="flex items-center gap-1 text-xs text-emerald-600">
              <Check className="h-3 w-3" />
              Saved
            </span>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
