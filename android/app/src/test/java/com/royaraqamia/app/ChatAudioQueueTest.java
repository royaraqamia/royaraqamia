package com.royaraqamia.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/**
 * The queue/URL seam of chat audio (issue #2231), on the JVM.
 *
 * The service and its notification need a device, but what decides whether a
 * clip can be played at all does not: only signed HTTP(S) URLs enter the queue,
 * a refresh changes just the one clip it names, and the queue's boundaries are
 * what the notification's next/previous buttons answer.
 */
public class ChatAudioQueueTest {

    private static final String SIGNED_ONE = "https://example.test/one?token=a";
    private static final String SIGNED_TWO = "https://example.test/two?token=b";

    @Test
    public void onlyHttpUrlsEnterTheQueue() {
        ChatAudioQueue queue = ChatAudioQueue.from(
            new String[] {"blob", "file", "signed"},
            new String[] {"blob:https://royaraqamia.com/uuid", "file:///clip.wav", SIGNED_ONE},
            new String[] {"a", "b", "c"}
        );

        assertEquals(1, queue.size());
        assertEquals("signed", queue.at(0).id);
        assertEquals(SIGNED_ONE, queue.at(0).url);
        assertEquals("c", queue.at(0).title);
    }

    @Test
    public void emptyAndMissingArraysAreSafe() {
        ChatAudioQueue queue = ChatAudioQueue.from(null, null, null);
        assertEquals(0, queue.size());
        assertEquals(null, queue.at(0));
        assertEquals(-1, queue.indexOf("anything"));

        ChatAudioQueue shortTitles = ChatAudioQueue.from(
            new String[] {"one", "two"},
            new String[] {SIGNED_ONE, SIGNED_TWO},
            null
        );
        assertEquals(2, shortTitles.size());
        assertEquals("", shortTitles.at(1).title);
    }

    @Test
    public void queueBoundariesMatchTheNotificationControls() {
        ChatAudioQueue queue = ChatAudioQueue.from(
            new String[] {"one", "two"},
            new String[] {SIGNED_ONE, SIGNED_TWO},
            null
        );

        assertEquals(1, queue.nextIndex(0));
        assertEquals(-1, queue.nextIndex(1));
        assertEquals(-1, queue.previousIndex(0));
        assertEquals(0, queue.previousIndex(1));
        assertEquals(1, queue.indexOf("two"));
        assertEquals("two", queue.at(9).id);
    }

    @Test
    public void aFreshSignedUrlReplacesOnlyTheNamedClip() {
        ChatAudioQueue queue = ChatAudioQueue.from(
            new String[] {"one", "two"},
            new String[] {SIGNED_ONE, SIGNED_TWO},
            new String[] {"first", "second"}
        );

        ChatAudioQueue refreshed = queue.withUrl("one", "https://example.test/one?token=fresh");
        assertArrayEquals(new String[] {"one", "two"}, refreshed.ids());
        assertArrayEquals(
            new String[] {"https://example.test/one?token=fresh", SIGNED_TWO},
            refreshed.urls()
        );
        assertArrayEquals(new String[] {"first", "second"}, refreshed.titles());

        ChatAudioQueue rejected = queue.withUrl("one", "file:///clip.wav");
        assertArrayEquals(new String[] {SIGNED_ONE, SIGNED_TWO}, rejected.urls());
    }

    @Test
    public void aConstructorDropsUnusableEntriesFromAnyCaller() {
        ChatAudioQueue.Track local = new ChatAudioQueue.Track("local", "file:///clip.wav", "no");
        ChatAudioQueue queue = new ChatAudioQueue(
            Arrays.asList(local, null, new ChatAudioQueue.Track("remote", SIGNED_ONE, "yes"))
        );

        assertEquals(1, queue.size());
        assertFalse(queue.at(0).id.equals("local"));
        assertTrue(queue.at(0).streamable());
        assertEquals(0, new ChatAudioQueue(Collections.emptyList()).size());
    }
}
