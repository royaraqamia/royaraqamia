# 0254. Chat audio floats on one player, with a draggable waveform

## Status

Accepted.

## Context

A voice note or audio file in a chat was a bubble-sized player: an
`HTMLAudioElement` created on the first press and owned by the row. Leaving the
thread — to another chat, the assistant's sheet, or any other page — unmounted
the row and stopped the sound. The recitation has solved the same problem since
ADR-0085: one player beside the layout, one state, and two views of it (the
reader's float and the mini bar). Chat audio never got that treatment.

Three smaller problems came with it. The bubble's only trailing action was the
expand button that opened the shared viewer, which is not where a member wants a
voice note while reading a thread. The waveform was a `div` with a click handler
and no pointer handling, so it could not be dragged to a second. And the time
label showed only the clip's length, not where playback had reached.

The Android shell already had a media3 service for chat audio (ADR-0247): it
outlives the WebView and owns the notification. The page has to be a view of
that service, not a second player beside it.

## Decision

**One chat player lives beside the root layout.** `ChatAudioProvider` owns the
current clip, its position, duration, speed, shape and status. The browser's
`<audio>` element is created on the first press and never mounted inside a row;
in the shell the same provider is the page's handle on the media3 service. The
bubble and the floating bar are two views of this one value, the same shape as
the recitation (ADR-0085) and the viewer's native path (ADR-0247).

**Audio focus is a module, not a habit.** `claimAudioFocus('chat')` pauses the
recitation and `claimAudioFocus('recitation')` pauses the chat clip. The last
player to start owns the sound. A chat clip that is playing or paused keeps the
recitation's mini bar and the reader's float out of the way; a recitation that is
loaded keeps the chat float out of the way. When no claim exists yet (a restored
page), a loaded chat clip takes the bar and the recitation's mini bar stays down.
A pause keeps the claim; a stop or the end of a clip releases it, so the other
player's bar returns paused rather than disappearing. One bar at a time, and the
bar names the sound the member last chose. This replaces the old implicit rule
that the recitation bar was visible whenever a sura was loaded.

**The float is the player's home page.** It shows the conversation's name and the
clip, a play/pause control, the draggable waveform with elapsed and total time,
the speed control and a close button. Close is a stop: the clip ends, its
position resets and the float goes. The end of a clip does the same. Tapping the
name opens the conversation and scrolls to the message, with a brief flash so
the eye finds the line; the address carries `?message=` for a fresh load and a
`roy:chat-audio-focus` event covers a list that is already mounted. The float
steps aside while the clip's own bubble is on screen (an `IntersectionObserver`
on the active bubble) and while the assistant's sheet is open, because the sheet
draws its own copy above its composer.

**The composer publishes its height.** `ChatFrame` measures the footer and
writes `--roy-chat-composer-lift` on `<html>`; the fixed float sits on that line,
so it clears the composer, a staged-file row, a recording bar and the software
keyboard. On every other route the float uses the recitation bar's bottom slots,
including the primary route's tab bar.

**The expand button is gone from chat audio.** Voice notes and audio cards keep
playing where they sit; the trailing control is a download. Audio is no longer
opened in the shared viewer from a chat bubble. Other attachment kinds keep their
expand button and the viewer is unchanged; the viewer's own audio path is out of
this decision.

**The waveform is a slider, not a picture.** One `AudioScrubber` serves the
bubble, the card and the float: pointer capture, `touch-action: none`, a live
seek on every move, a draft position so the bars follow the finger before the
engine catches up, and keyboard arrows of five seconds (one with Shift). The
axis is left-to-right even in the RTL interface, because an audio timeline is
not a paragraph.

**Metadata survives a reload; position does not.** The browser forgets the clip:
it has no service, and restoring would only produce a paused player the browser
autoplay rules would not start without a gesture. In the shell the media3 service
is genuinely still playing, so the provider reattaches to it after a WebView
reload. `sessionStorage` keeps the clip's attachment, conversation, message and
title for that reattachment, never its position.

**A queued note still plays.** A note still on the device has no server row, so
the provider uses its blob URL in the page. The service in another process cannot
read a blob, so a queued note is the one clip that does not use it.

## Consequences

- A member can start a voice note in one chat and keep reading another page; the
  float carries the clip, and the recitation waits paused.
- There is one speed for chat audio, not one per bubble. The speed a member
  chooses applies to the clip that is playing and to the next one until it stops.
- The bubble is the control while it is on screen; the float is for everywhere
  else. Scrolling a voice note out of view brings the float in without a jump.
- A thread's message list can now be addressed by `?message=`. A line older than
  the loaded page is not fetched; the thread opens at its newest line instead.
- Removing expand means a chat audio file can no longer reach the full-screen
  viewer from its bubble. Download remains. The viewer's gallery still draws audio
  opened from another kind, and that audio does not join this player.
