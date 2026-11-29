/**
 * The browser's name for the one presence predicate. The window and the rule
 * live in `shared/presence.ts` because the reminder runner asks the same
 * question on the server (ADR-0184, decision 9); this module keeps the existing
 * imports — the header, the dot and the profile — pointed at one answer.
 */
export { ONLINE_WINDOW_MS, isOnline } from '@/shared/presence';
