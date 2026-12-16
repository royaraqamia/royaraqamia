'use client';

import '@/app/athkar/app.css';
import { useState } from 'react';

import {
  AthkarCollectionSchema,
  type AthkarCollection,
  type AthkarPeriod,
} from '@/shared/contracts/athkar';
import morningJson from '@/data/athkar/morning.json';
import eveningJson from '@/data/athkar/evening.json';

import { AthkarPage } from './athkar-page';

const collections: Record<'morning' | 'evening', AthkarCollection> = {
  morning: AthkarCollectionSchema.parse(morningJson),
  evening: AthkarCollectionSchema.parse(eveningJson),
};

/**
 * The two sittings, without the document.
 *
 * The collections are vendored (ADR-0057), so the tab paints them the way the
 * `/athkar` documents do: validated once at module load and never read over a
 * network. The sitting is state here rather than a route push (ADR-0151), so
 * the tab never leaves `/`.
 */
export function AthkarSurface() {
  const [period, setPeriod] = useState<AthkarPeriod>('morning');

  return <AthkarPage collections={collections} period={period} onSelectPeriod={setPeriod} />;
}
