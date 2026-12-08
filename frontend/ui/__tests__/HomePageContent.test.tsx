import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { HomePageContent } from '../HomePageContent';
import * as home from '@/frontend/state/home-services-provider';
import { SITE_NAME, siteTitle } from '@/frontend/shared/metadata';
import { SERVICES_BY_ROUTE } from '@/frontend/ui/navbar/services-link';
import type { HomeServiceKey } from '@/shared/contracts/home-services-catalog';

vi.mock('@/frontend/state/home-services-provider', () => ({ useHomeServices: vi.fn() }));

// The surface under the strip is a separate component with its own lazy
// imports (ADR-0151); the strip and the door's keep-alive are the units here.
vi.mock('../home/HomeAppSurface', () => ({
  HomeAppSurface: ({ tab }: { tab: HomeServiceKey }) => (
    <div data-testid="surface" data-tab={tab} />
  ),
}));

// A chunk warm is bytes, not behaviour: the door's own tests assert the calls.
const warmth = vi.hoisted(() => ({ warmTab: vi.fn(), warmTabs: vi.fn() }));
vi.mock('../home/home-warmth', () => ({ homeWarmth: warmth }));

const useHomeServices = vi.mocked(home.useHomeServices);

function says(order: string[], status: 'loading' | 'ready' | 'failed' = 'ready') {
  useHomeServices.mockReturnValue({
    order: order as never,
    status,
    reload: async () => {},
    add: async () => null,
    remove: async () => null,
    reorder: async () => null,
  });
}

function surfaces(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-home-surface]'));
}

/** The door (ADR-0146): empty state, then the member's tabs. */
describe('HomePageContent', () => {
  beforeEach(() => {
    useHomeServices.mockReset();
    warmth.warmTab.mockReset();
    warmth.warmTabs.mockReset();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('renders the main landmark', () => {
    says([]);
    render(<HomePageContent />);
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
  });

  it('draws the empty state when the member has no apps', () => {
    says([]);
    render(<HomePageContent />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ابدأ بتطبيقك الأوَّل');
    expect(screen.getByRole('button', { name: 'أضِف تطبيقًا' })).toBeInTheDocument();
  });

  it('draws the strip in the stored order and selects the first', () => {
    says(['/athkar', '/quran']);
    render(<HomePageContent />);

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
  });

  it('switches the selected app without leaving the page', () => {
    says(['/athkar', '/quran']);
    render(<HomePageContent />);

    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs[1]!);

    expect(screen.getAllByRole('tab')[1]).toHaveAttribute('aria-selected', 'true');
    expect(window.localStorage.getItem('royaraqamia:home-tab:v1')).toBe('/quran');
    // The address follows the tab through the native History API: a router
    // navigation would refetch the door's document for the same page (ADR-0251).
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('?tab=/quran');
  });

  it('opens the tab the address names and remembers it', () => {
    window.history.replaceState({}, '', '/?tab=/quran');
    says(['/athkar', '/quran']);

    render(<HomePageContent />);

    expect(screen.getAllByRole('tab')[1]).toHaveAttribute('aria-selected', 'true');
    expect(window.localStorage.getItem('royaraqamia:home-tab:v1')).toBe('/quran');
    expect(window.location.search).toBe('?tab=/quran');
  });

  it('shows an addressed tab the strip does not hold, without adding it to the strip', () => {
    window.history.replaceState({}, '', '/?tab=/notes');
    says(['/athkar', '/quran']);

    render(<HomePageContent />);

    const tabs = screen.getAllByRole('tab');
    expect(tabs.every((item) => item.getAttribute('aria-selected') === 'false')).toBe(true);
    expect(window.location.search).toBe('?tab=/notes');
    expect(window.localStorage.getItem('royaraqamia:home-tab:v1')).toBe('/notes');
  });

  it('draws an addressed app instead of the empty state for a visitor with no apps', () => {
    window.history.replaceState({}, '', '/?tab=/linksnap');
    says([]);

    render(<HomePageContent />);

    expect(screen.queryByRole('heading', { name: 'ابدأ بتطبيقك الأوَّل' })).not.toBeInTheDocument();
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
  });

  it('corrects an address naming a tab the catalog does not have', () => {
    window.history.replaceState({}, '', '/?tab=/admin');
    says(['/athkar', '/quran']);

    render(<HomePageContent />);

    expect(window.location.search).toBe('?tab=/athkar');
  });

  it('keeps every tab it has drawn mounted, so going back is not a fresh load', () => {
    says(['/athkar', '/quran']);
    const { container } = render(<HomePageContent />);

    const first = surfaces(container);
    expect(first).toHaveLength(1);
    expect(first[0]?.dataset.homeSurface).toBe('/athkar');
    expect(first[0]).not.toHaveAttribute('hidden');
    const drawnAthkar = first[0];

    fireEvent.click(screen.getAllByRole('tab')[1]!);

    const both = surfaces(container);
    expect(both).toHaveLength(2);
    expect(both[0]?.dataset.homeSurface).toBe('/athkar');
    expect(both[0]).toHaveAttribute('hidden');
    expect(both[0]).toHaveAttribute('inert');
    expect(both[1]?.dataset.homeSurface).toBe('/quran');
    expect(both[1]).not.toHaveAttribute('hidden');

    fireEvent.click(screen.getAllByRole('tab')[0]!);

    // The same node, not a new one: the surface's own state survived the trip.
    expect(surfaces(container)[0]).toBe(drawnAthkar);
    expect(surfaces(container)[0]).not.toHaveAttribute('hidden');
  });

  it('warms the tab beside the one on screen, not the whole strip', () => {
    says(['/athkar', '/quran', '/notes']);

    render(<HomePageContent />);

    expect(warmth.warmTabs).toHaveBeenCalledWith(['/quran']);
    expect(warmth.warmTabs).not.toHaveBeenCalledWith(['/athkar', '/quran', '/notes']);
  });

  it('starts the remembered tab chunk before the strip read answers', () => {
    window.localStorage.setItem('royaraqamia:home-tab:v1', '/quran');
    says(['/athkar', '/quran'], 'loading');

    render(<HomePageContent />);

    expect(warmth.warmTab).toHaveBeenCalledWith('/quran');
  });

  it('hands the idle budget over when there is nothing to warm', () => {
    says([]);

    render(<HomePageContent />);

    expect(warmth.warmTabs).toHaveBeenCalledWith([]);
  });

  it('draws the skeleton while the read settles', () => {
    says([], 'loading');
    const { container } = render(<HomePageContent />);

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('titles the document after the app the strip selected (#1932)', () => {
    const athkar = SERVICES_BY_ROUTE.get('/athkar')?.label;
    const quran = SERVICES_BY_ROUTE.get('/quran')?.label;
    if (!athkar || !quran)
      throw new Error('the catalog lost one of the two labels this test needs');

    says(['/athkar', '/quran']);
    const { unmount } = render(<HomePageContent />);
    expect(document.title).toBe(siteTitle(athkar));

    fireEvent.click(screen.getAllByRole('tab')[1]!);
    expect(document.title).toBe(siteTitle(quran));

    // Leaving the door restores the site's own title, not the last tab's.
    unmount();
    expect(document.title).toBe(SITE_NAME);
  });

  it('keeps the site name on the empty state (#1932)', () => {
    says([]);
    render(<HomePageContent />);

    expect(document.title).toBe(SITE_NAME);
  });
});
