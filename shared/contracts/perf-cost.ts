import { z } from 'zod';

/** The read side of the bounded cost series (#2036, ADR-0235). */
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDay(value: string): boolean {
  if (!CALENDAR_DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const PerfCostQuerySchema = z.object({
  /** A substring of a normalised query shape; empty means every named shape. */
  query: z.string().trim().max(200).optional().default(''),
  dayA: z.string().refine(isCalendarDay, 'dayA must be a calendar day'),
  dayB: z.string().refine(isCalendarDay, 'dayB must be a calendar day'),
});

export type PerfCostQuery = z.infer<typeof PerfCostQuerySchema>;
