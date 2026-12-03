'use client';

import { useEffect, useSyncExternalStore } from 'react';

import { listAssistantIdentities } from '@/frontend/api/assistant-identity';
import type { AssistantIdentity } from '@/shared/contracts/assistant-identity';

/**
 * One client-side read of every name and face the member chose (ADR-0224,
 * ADR-0234). The hub, the Chats list and the thread headers all read this map,
 * and an identity dialog writes straight through to it, so a rename or a new
 * avatar lands in every surface without waiting for a navigation.
 *
 * The server is still the record: the map is filled from a `no-store` read and
 * every write goes through the same API the single-key endpoints own.
 */
const EMPTY: Readonly<Record<string, AssistantIdentity>> = Object.freeze({});
let identities: Readonly<Record<string, AssistantIdentity>> = EMPTY;
let loaded = false;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return identities;
}

function getServerSnapshot() {
  return EMPTY;
}

/** Idempotent: many surfaces may ask on the same render, only one read runs. */
export function loadAssistantIdentities(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (inflight) return inflight;
  inflight = listAssistantIdentities()
    .then((next) => {
      identities = Object.freeze(next);
      loaded = true;
      emit();
    })
    .catch(() => {
      // A failed read leaves the catalogue names standing; it is not an error
      // on a page whose job is to list specialists.
      loaded = true;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Write through after a save so every mounted surface repaints at once. */
export function putAssistantIdentity(key: string, identity: AssistantIdentity): void {
  identities = Object.freeze({ ...identities, [key]: identity });
  loaded = true;
  emit();
}

export function useAssistantIdentities(): Readonly<Record<string, AssistantIdentity>> {
  const map = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => {
    void loadAssistantIdentities();
  }, []);
  return map;
}

export function useAssistantIdentity(key: string | null | undefined): AssistantIdentity | null {
  const map = useAssistantIdentities();
  return key ? (map[key] ?? null) : null;
}
