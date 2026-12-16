'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/frontend/ui/primitives/select';
import { setCurrency } from '@/frontend/api/spendtrack';
import { SPENDTRACK_CURRENCY_COPY } from './spendtrack-currency-copy';
import {
  DEFAULT_CURRENCY,
  EXPENSE_CURRENCIES,
  getCurrencyName,
  getCurrencySymbol,
  isExpenseCurrency,
} from '@/shared/currency';

export function CurrencySelector({
  currency,
  onChange,
}: {
  currency?: string | null;
  /** Lets a client-rendered dashboard update without a server refresh (#449). */
  onChange?: (next: string) => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const value = currency && isExpenseCurrency(currency) ? currency : DEFAULT_CURRENCY;

  async function handleChange(next: string) {
    if (next === value) return;
    setPending(true);
    const result = await setCurrency(next);
    setPending(false);
    if (result?.success) {
      toast.success('تمَّ تغيير العملة');
      if (onChange) onChange(next);
      else router.refresh();
    } else {
      toast.error(result?.error ?? 'فشل تغيير العملة');
    }
  }

  return (
    <Select value={value} onValueChange={handleChange} disabled={pending}>
      <SelectTrigger
        aria-label={SPENDTRACK_CURRENCY_COPY.label}
        title={SPENDTRACK_CURRENCY_COPY.current.replace('{name}', getCurrencyName(value))}
        className="group relative inline-flex h-10 w-full sm:w-auto min-w-37.5 max-w-60 items-center justify-between gap-2.5 rounded-xl border border-input/80 bg-background/80 px-3 py-2 text-xs sm:text-sm font-medium text-foreground shadow-xs transition-safe duration-200 hover:border-ring/40 hover:bg-background hover:shadow-sm active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-60"
      >
        <SelectValue>
          <span className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-5 min-w-6 items-center justify-center rounded-md border border-border/70 bg-muted px-1.5 text-[11px] font-bold text-muted-foreground tabular-nums shadow-xs transition-colors group-hover:border-border group-hover:bg-accent">
              {getCurrencySymbol(value)}
            </span>
            <span className="truncate font-medium text-foreground">{getCurrencyName(value)}</span>
          </span>
        </SelectValue>
        {pending && (
          <span className="ms-auto flex items-center shrink-0">
            <svg
              className="h-3.5 w-3.5 animate-spin text-muted-foreground"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
          </span>
        )}
      </SelectTrigger>
      <SelectContent className="min-w-48 overflow-hidden rounded-xl border border-border/70 bg-popover p-1.5 text-popover-foreground shadow-xl">
        {EXPENSE_CURRENCIES.map((currencyItem) => (
          <SelectItem
            key={currencyItem.code}
            value={currencyItem.code}
            className="rounded-lg text-xs sm:text-sm hover:bg-accent focus:bg-accent focus:text-accent-foreground"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex h-5 min-w-6 items-center justify-center rounded-md border border-border/70 bg-muted px-1.5 text-[11px] font-bold text-foreground tabular-nums">
                {currencyItem.symbol}
              </span>
              <span className="truncate font-medium text-foreground">{currencyItem.name}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
