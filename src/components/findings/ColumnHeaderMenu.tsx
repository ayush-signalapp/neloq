/**
 * ColumnHeaderMenu — Attio-style column header dropdown
 *
 * Shows on click of any hideable column header.
 * Items: Move left, Move right, Hide from view.
 */

import { ReactNode } from 'react';
import { EyeOff, ArrowLeft, ArrowRight } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type ColumnHeaderMenuProps = {
  children: ReactNode;
  isFirstMoveable: boolean;
  isLastMoveable: boolean;
  onHide: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
};

export function ColumnHeaderMenu({
  children,
  isFirstMoveable,
  isLastMoveable,
  onHide,
  onMoveLeft,
  onMoveRight,
}: ColumnHeaderMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-1 hover:bg-muted/50 rounded px-1 -mx-1 cursor-pointer transition-colors">
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuItem onClick={onMoveLeft} disabled={isFirstMoveable}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Move left
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onMoveRight} disabled={isLastMoveable}>
          <ArrowRight className="h-4 w-4 mr-2" />
          Move right
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onHide}>
          <EyeOff className="h-4 w-4 mr-2" />
          Hide from view
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
