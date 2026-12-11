/**
 * The two links a location card needs (ADR-0267), as their own module: the
 * `/chats` list imports the chat API module for its thread calls, and the map's
 * URL building has no business riding in that first paint.
 */

/**
 * One location card's map. A stored line names its message id, so the point
 * comes from the row; the dialog's preview names the point it is about to send.
 * Both are answered only to a member of that conversation, and the provider's
 * key stays on the server.
 */
export function chatLocationMapUrl(input: {
  conversationId: string;
  messageId?: string;
  latitude?: number;
  longitude?: number;
  zoom?: number;
}): string {
  const params = new URLSearchParams({ conversationId: input.conversationId });
  if (input.messageId) params.set('messageId', input.messageId);
  if (input.latitude !== undefined && input.longitude !== undefined) {
    params.set('latitude', String(input.latitude));
    params.set('longitude', String(input.longitude));
  }
  if (input.zoom !== undefined) params.set('zoom', String(input.zoom));
  return `/api/chats/locations/map?${params.toString()}`;
}

/**
 * The card's open-in-maps hand-off: the platform's own map app on a phone, a
 * map page in a browser, from one universal link. Nothing about the thread is
 * sent — only the point the member chose to share.
 */
export function chatLocationMapsUrl(location: { latitude: number; longitude: number }): string {
  return `https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`;
}
