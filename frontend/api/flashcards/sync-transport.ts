import { request } from '@/frontend/transport/http';
import {
  PermanentSyncError,
  type SyncTransport,
} from '@/frontend/shared/local-store/sync-transport';

/**
 * Replays Flashcards Outbox intents against the sync endpoints. `clientId` is
 * the client-minted row id and the server's primary key, so a replayed write is
 * an idempotent upsert; a review carries only the grade, and the server
 * schedules from its own copy.
 */
export function createFlashcardsHttpSyncTransport(): SyncTransport {
  return {
    async send(entry) {
      switch (entry.type) {
        case 'deck.create':
          await request('/cards/api/decks', {
            method: 'POST',
            body: JSON.stringify(entry.payload),
          });
          return;
        case 'deck.update': {
          const { clientId } = entry.payload as { clientId: string };
          await request(`/cards/api/decks/${encodeURIComponent(clientId)}`, {
            method: 'PATCH',
            body: JSON.stringify(entry.payload),
          });
          return;
        }
        case 'deck.delete': {
          const { clientId, updatedAt } = entry.payload as {
            clientId: string;
            updatedAt?: string;
          };
          await request(`/cards/api/decks/${encodeURIComponent(clientId)}`, {
            method: 'DELETE',
            body: JSON.stringify({ updatedAt }),
          });
          return;
        }
        case 'card.create':
          await request('/cards/api/cards', {
            method: 'POST',
            body: JSON.stringify(entry.payload),
          });
          return;
        case 'card.update': {
          const { clientId } = entry.payload as { clientId: string };
          await request(`/cards/api/cards/${encodeURIComponent(clientId)}`, {
            method: 'PATCH',
            body: JSON.stringify(entry.payload),
          });
          return;
        }
        case 'card.delete': {
          const { clientId, updatedAt } = entry.payload as {
            clientId: string;
            updatedAt?: string;
          };
          await request(`/cards/api/cards/${encodeURIComponent(clientId)}`, {
            method: 'DELETE',
            body: JSON.stringify({ updatedAt }),
          });
          return;
        }
        case 'review.record':
          await request('/cards/api/reviews', {
            method: 'POST',
            body: JSON.stringify(entry.payload),
          });
          return;
        default:
          throw new PermanentSyncError(`Unknown outbox intent type: ${entry.type}`);
      }
    },
  };
}
