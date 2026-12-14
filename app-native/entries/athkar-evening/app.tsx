'use client';

import { AppProviders } from '../../app-providers';
import { PlainFrame } from '../../page-frame';
import { AthkarPage } from '@/frontend/ui/athkar/athkar-page';
import { AthkarCollectionSchema, type AthkarCollection } from '@/shared/contracts/athkar';

import eveningJson from '@/data/athkar/evening.json';
import morningJson from '@/data/athkar/morning.json';

/**
 * The two collections are vendored (ADR-0057), so the bundle carries them the
 * way the site's build carries them into the page: validated once, here, and
 * never read over a network.
 */
const collections: Record<'morning' | 'evening', AthkarCollection> = {
  morning: AthkarCollectionSchema.parse(morningJson),
  evening: AthkarCollectionSchema.parse(eveningJson),
};

/** `/athkar/evening` (#2505): the vendored sitting, offline. */
export function AthkarEveningDocument() {
  return (
    <AppProviders>
      <PlainFrame>
        <AthkarPage collections={collections} period="evening" />
      </PlainFrame>
    </AppProviders>
  );
}
