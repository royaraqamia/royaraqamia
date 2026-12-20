import { CalendarYear } from '@/frontend/ui/shared/calendar-year';

/**
 * The site's footer, at the foot of `/account` only: the brand line. The account
 * rows no longer carry the legal pages (ADR-0153's amendment), so `/privacy`,
 * `/terms` and `/security` live by direct URL and the sitemap, and this footer
 * stays a single centred line rather than a link list.
 *
 * `data-flat-footer` opts this element out of the `@layer base` rule that fills
 * an unmarked `<footer>` with `hsl(var(--card) / 0.5)` (`app/global.css`),
 * which read as a band behind a footer that is just a centred line.
 */
export function Footer() {
  return (
    <footer data-flat-footer className="w-full" dir="rtl">
      <div className="mx-auto px-4 py-8 sm:px-6 lg:px-8">
        <p className="text-xs sm:text-sm text-muted-foreground font-medium text-center leading-relaxed">
          © <CalendarYear />
          <span className="mx-2 text-primary/40" aria-hidden="true">
            •
          </span>
          <span className="text-foreground font-bold">رؤيَة رقَميَّة</span>
          <span className="mx-2 text-primary/40" aria-hidden="true">
            •
          </span>
          جميع الحقوق محفوظة
        </p>
      </div>
    </footer>
  );
}
