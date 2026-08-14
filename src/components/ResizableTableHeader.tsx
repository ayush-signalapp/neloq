import { cn } from '@/lib/utils';

interface ResizableTableHeaderProps {
  children: React.ReactNode;
  columnKey: string;
  width: number;
  onMouseDown: (e: React.MouseEvent, columnKey: string) => void;
  resizingColumn: string | null;
  className?: string;
  textAlign?: 'left' | 'center' | 'right';
}

export function ResizableTableHeader({
  children,
  columnKey,
  width,
  onMouseDown,
  resizingColumn,
  className,
  textAlign = 'left',
}: ResizableTableHeaderProps) {
  const isResizing = resizingColumn === columnKey;

  return (
    <th
      className={cn(
        'relative p-4 text-sm font-semibold text-foreground bg-muted group',
        textAlign === 'left' && 'text-left',
        textAlign === 'center' && 'text-center',
        textAlign === 'right' && 'text-right',
        className
      )}
      style={{ width: `${width}px`, minWidth: `${width}px` }}
    >
      {children}
      {/* Interactive resize area (wider for easier interaction) */}
      <div
        className="absolute top-0 right-0 w-2 h-full cursor-col-resize z-10"
        onMouseDown={(e) => onMouseDown(e, columnKey)}
        style={{ touchAction: 'none' }}
      >
        {/* Visible 1px divider line */}
        <div
          className={cn(
            'absolute top-0 right-0 w-px h-full transition-colors duration-200',
            isResizing && 'bg-primary/25',
            !isResizing && 'bg-border group-hover:bg-primary/20'
          )}
        />
      </div>
    </th>
  );
}
