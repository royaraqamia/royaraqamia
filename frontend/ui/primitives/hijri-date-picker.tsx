'use client';

import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/frontend/shared/cn';
import { Popover, PopoverContent, PopoverTrigger } from '@/frontend/ui/primitives/popover';
import { formatCalendarDate } from '@/shared/date-display';
import {
  HIJRI_MONTHS,
  fromHijriParts,
  hijriMonthLength,
  hijriToIso,
  isoToHijri,
  toHijriParts,
  type HijriParts,
} from '@/frontend/shared/hijri';

const WEEKDAYS = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'] as const;

function shiftMonth(current: HijriParts, delta: number): HijriParts {
  const month = current.month + delta;
  if (month < 1) return { year: current.year - 1, month: 12, day: 1 };
  if (month > 12) return { year: current.year + 1, month: 1, day: 1 };
  return { year: current.year, month, day: 1 };
}

function sameMonth(parts: HijriParts | null, shown: HijriParts, day: number): boolean {
  return parts?.year === shown.year && parts?.month === shown.month && parts?.day === day;
}

interface HijriCalendarProps {
  mode: 'single' | 'range';
  /** ISO date selected in single mode. */
  selectedIso?: string;
  /** ISO dates forming the range in range mode. */
  fromIso?: string;
  toIso?: string;
  /** Called with the ISO date of the clicked day; storage never sees a Hijri string. */
  onSelect: (iso: string) => void;
  /** ISO date (`YYYY-MM-DD`); earlier days are not selectable. */
  min?: string;
  /** ISO date (`YYYY-MM-DD`); later days are not selectable. */
  max?: string;
  /** ISO date (`YYYY-MM-DD`) of the month shown when the grid mounts. */
  defaultMonth?: string;
}

/**
 * The month grid alone, so the shared picker can swap it for the Gregorian
 * grid without duplicating its trigger or footer. The stored value stays an
 * ISO day: only the surface is Hijri.
 */
export function HijriCalendar({
  mode,
  selectedIso,
  fromIso,
  toIso,
  onSelect,
  min,
  max,
  defaultMonth,
}: HijriCalendarProps) {
  const anchor = defaultMonth || (mode === 'single' ? selectedIso : fromIso || toIso);
  const [shown, setShown] = useState<HijriParts>(() =>
    anchor ? isoToHijri(anchor) : toHijriParts(new Date())
  );

  const days = hijriMonthLength(shown.year, shown.month);
  const leading = fromHijriParts({ year: shown.year, month: shown.month, day: 1 }).getUTCDay();
  const selected = selectedIso ? isoToHijri(selectedIso) : null;
  const rangeStart = fromIso && toIso && fromIso > toIso ? toIso : fromIso || '';
  const rangeEnd = fromIso && toIso && fromIso > toIso ? fromIso : toIso || '';

  return (
    <div className="w-fit select-none max-sm:px-2 max-sm:pt-2 sm:p-3">
      <div className="flex items-center justify-between gap-3 border-b border-border/50 px-1 pb-2">
        <button
          type="button"
          onClick={() => setShown((current) => shiftMonth(current, -1))}
          aria-label="الشهر السابق"
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-safe hover:bg-accent hover:text-foreground"
        >
          <ChevronRight className="size-4" />
        </button>
        <span className="text-sm font-bold text-foreground">
          {HIJRI_MONTHS[shown.month - 1]} {shown.year}
        </span>
        <button
          type="button"
          onClick={() => setShown((current) => shiftMonth(current, 1))}
          aria-label="الشهر التالي"
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-safe hover:bg-accent hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-0.5 pt-2 text-center">
        {WEEKDAYS.map((label) => (
          <span key={label} className="py-1 text-[10px] font-bold text-muted-foreground">
            {label}
          </span>
        ))}
        {Array.from({ length: leading }, (_, index) => (
          <span key={`lead-${index}`} />
        ))}
        {Array.from({ length: days }, (_, index) => {
          const day = index + 1;
          const iso = hijriToIso({ year: shown.year, month: shown.month, day });
          const isEndpoint =
            mode === 'single'
              ? sameMonth(selected, shown, day)
              : iso === rangeStart || iso === rangeEnd;
          const inRange =
            mode === 'range' &&
            Boolean(rangeStart && rangeEnd && iso > rangeStart && iso < rangeEnd);
          const isDisabled = Boolean((min && iso < min) || (max && iso > max));

          return (
            <div
              key={iso}
              data-day={iso}
              className="relative flex size-9 items-center justify-center"
            >
              <button
                type="button"
                disabled={isDisabled}
                aria-pressed={isEndpoint}
                onClick={() => onSelect(iso)}
                className={cn(
                  'inline-flex size-9 items-center justify-center rounded-lg text-sm font-medium transition-safe',
                  inRange && 'rounded-none bg-primary/15 text-primary',
                  isEndpoint
                    ? 'bg-selected text-selected-foreground shadow-sm'
                    : 'text-foreground hover:bg-accent',
                  isDisabled && 'pointer-events-none text-muted-foreground/35 line-through'
                )}
              >
                {day}
              </button>
            </div>
          );
        })}
      </div>
      <div className="h-2" />
    </div>
  );
}

interface HijriDatePickerProps {
  /** ISO date (`YYYY-MM-DD`). */
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  /** ISO date (`YYYY-MM-DD`); earlier days are not selectable. */
  min?: string;
  /** ISO date (`YYYY-MM-DD`); later days are not selectable. */
  max?: string;
  /** ISO date (`YYYY-MM-DD`) of the month shown when the picker opens. */
  defaultMonth?: string;
  id?: string;
  className?: string;
}

/**
 * Legacy single-date entry point. New call sites use `DatePicker`, which
 * follows the member's calendar choice; this wrapper stays Hijri for callers
 * that still ask for it explicitly.
 */
export function HijriDatePicker({
  value,
  onChange,
  placeholder = 'اختر تاريخًا',
  min,
  max,
  defaultMonth,
  id,
  className,
}: HijriDatePickerProps) {
  const [open, setOpen] = useState(false);
  const label = value ? formatCalendarDate(value, 'hijri') : '';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-expanded={open}
          aria-label={label || placeholder}
          className={cn(
            'group flex h-11 w-full min-w-0 items-center justify-between gap-3 rounded-xl border border-input/80 bg-background/80 px-3.5 text-sm font-medium text-foreground shadow-xs transition-safe duration-200 hover:border-ring/50 hover:bg-background focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25',
            className
          )}
        >
          <span className={value ? 'truncate' : 'truncate text-muted-foreground/70'}>
            {label || placeholder}
          </span>
          <CalendarDays className="size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        className="w-auto overflow-hidden rounded-2xl border border-border/80 bg-popover p-0 shadow-2xl"
        align="start"
      >
        <HijriCalendar
          mode="single"
          selectedIso={value}
          onSelect={(iso) => {
            onChange(iso);
            setOpen(false);
          }}
          min={min}
          max={max}
          defaultMonth={defaultMonth}
        />
      </PopoverContent>
    </Popover>
  );
}
