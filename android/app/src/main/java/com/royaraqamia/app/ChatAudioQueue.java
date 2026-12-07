package com.royaraqamia.app;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The chat audio queue's testable seam (issue #2231).
 *
 * A chat clip is a stream, not a file: the page hands over a short-lived signed
 * URL and the service plays it through ExoPlayer. Nothing here writes bytes to
 * the device — the queue holds only ids, titles and URLs, so a clip a member
 * plays in a private thread never becomes a file under `filesDir` (ADR-0246).
 *
 * The WebView often resolves an attachment to an IndexedDB `blob:` URL. A
 * service in another process cannot open that, so such entries are dropped
 * here: the caller is expected to ask the server for a fresh HTTPS URL instead.
 */
public final class ChatAudioQueue {

    /** One clip the service can stream. */
    public static final class Track {

        public final String id;
        public final String url;
        public final String title;

        public Track(String id, String url, String title) {
            this.id = id == null ? "" : id;
            this.url = url == null ? "" : url;
            this.title = title == null ? "" : title;
        }

        /** Only an HTTP(S) URL can be handed to the media service. */
        public boolean streamable() {
            return url.startsWith("https://") || url.startsWith("http://");
        }
    }

    private final List<Track> tracks;

    public ChatAudioQueue(List<Track> source) {
        List<Track> kept = new ArrayList<>();
        if (source != null) {
            for (Track track : source) {
                if (track != null && track.streamable()) kept.add(track);
            }
        }
        tracks = Collections.unmodifiableList(kept);
    }

    /** Builds a queue from the three parallel arrays a session command carries. */
    public static ChatAudioQueue from(String[] ids, String[] urls, String[] titles) {
        int count = urls == null ? 0 : urls.length;
        List<Track> built = new ArrayList<>(count);
        for (int index = 0; index < count; index++) {
            String id = value(ids, index);
            String title = value(titles, index);
            built.add(new Track(id.isEmpty() ? Integer.toString(index) : id, urls[index], title));
        }
        return new ChatAudioQueue(built);
    }

    public int size() {
        return tracks.size();
    }

    public Track at(int index) {
        if (tracks.isEmpty()) return null;
        return tracks.get(Math.min(Math.max(index, 0), tracks.size() - 1));
    }

    public int indexOf(String id) {
        if (id == null) return -1;
        for (int index = 0; index < tracks.size(); index++) {
            if (id.equals(tracks.get(index).id)) return index;
        }
        return -1;
    }

    /** -1 at the end; the notification's next has nothing left to advance to. */
    public int nextIndex(int index) {
        return index + 1 < tracks.size() ? index + 1 : -1;
    }

    /** -1 at the start, where "previous" is a rewind instead. */
    public int previousIndex(int index) {
        return index > 0 ? index - 1 : -1;
    }

    /**
     * A fresh signed URL for one clip, keeping the queue's order and its other
     * entries. An unusable URL leaves the old one in place rather than playing
     * a stale or local copy: a failed refresh must never widen what is played.
     */
    public ChatAudioQueue withUrl(String id, String url) {
        List<Track> next = new ArrayList<>(tracks.size());
        for (Track track : tracks) {
            if (id != null && id.equals(track.id) && isHttpUrl(url)) {
                next.add(new Track(track.id, url, track.title));
            } else {
                next.add(track);
            }
        }
        return new ChatAudioQueue(next);
    }

    public String[] ids() {
        String[] values = new String[tracks.size()];
        for (int index = 0; index < tracks.size(); index++) values[index] = tracks.get(index).id;
        return values;
    }

    public String[] urls() {
        String[] values = new String[tracks.size()];
        for (int index = 0; index < tracks.size(); index++) values[index] = tracks.get(index).url;
        return values;
    }

    public String[] titles() {
        String[] values = new String[tracks.size()];
        for (int index = 0; index < tracks.size(); index++) values[index] = tracks.get(index).title;
        return values;
    }

    private static boolean isHttpUrl(String url) {
        return url != null && (url.startsWith("https://") || url.startsWith("http://"));
    }

    private static String value(String[] values, int index) {
        return values != null && index < values.length && values[index] != null ? values[index] : "";
    }
}
