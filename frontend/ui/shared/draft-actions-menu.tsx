'use client';

import { MoreHorizontal, Trash2 } from 'lucide-react';

import { Button } from '@/frontend/ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/frontend/ui/primitives/dropdown-menu';

/**
 * The record's own actions, in the corner the note editor's menu keeps.
 *
 * Closing a composer keeps its draft (ADR-0264), so throwing one away is a
 * deliberate, named action rather than the side effect of the X. The visual is
 * one component so every composer's menu sits in the same place.
 */
export function DraftActionsMenu({
  label,
  itemLabel,
  onDiscard,
}: {
  label: string;
  itemLabel: string;
  onDiscard: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className="absolute top-4 start-4 size-9 rounded-full border border-border bg-muted text-muted-foreground hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive transition-safe"
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem variant="destructive" onClick={onDiscard}>
          <Trash2 className="size-4" />
          {itemLabel}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
