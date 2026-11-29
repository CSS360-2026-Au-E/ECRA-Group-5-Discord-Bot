// rsvp.js
// RSVPs with reactions. When an event is added, the bot reacts to its own
// message with ✅ 🤔 ❌. Clicking one of those saves your answer on the event:
//   event.rsvps = { "<Discord user ID>": "going" | "maybe" | "no", ... }
//   event.messageId = the ID of the bot's "Event added!" message
// Each person has one answer; reacting with a different emoji changes it.

import { getCalendarEvents, updateCalendarEvent } from "./calendarStore";

// Reaction emoji -> answer, in the order the bot adds them
export const RSVP_EMOJIS = {
  "✅": "going",
  "🤔": "maybe",
  "❌": "no",
};

// Answer -> how it's shown in /event who
export const RSVP_LABELS = {
  going: "✅ Going",
  maybe: "🤔 Maybe",
  no: "❌ Can't make it",
};

// The line added under "Event added!" so people know what to click
export const RSVP_HINT = "React to RSVP: ✅ going · 🤔 maybe · ❌ can't make it";

// The event whose "Event added!" message has this ID, or undefined.
export function eventForMessage(messageId) {
  return getCalendarEvents().find((e) => e.messageId === messageId);
}

// Save one person's answer. Returns the updated event, or null if the
// message isn't an event or the emoji isn't an RSVP emoji.
export function setRsvp(messageId, userId, emoji) {
  const answer = RSVP_EMOJIS[emoji];
  const event = eventForMessage(messageId);
  if (!answer || !event) return null;
  return updateCalendarEvent(event.id, { rsvps: { ...(event.rsvps ?? {}), [userId]: answer } });
}

// Remove one person's answer when they take their reaction off.
// Only clears it if that reaction is their current answer, so switching
// from ✅ to ❌ (which removes the ✅) keeps the ❌.
export function clearRsvp(messageId, userId, emoji) {
  const answer = RSVP_EMOJIS[emoji];
  const event = eventForMessage(messageId);
  if (!answer || !event || event.rsvps?.[userId] !== answer) return null;
  const rsvps = { ...event.rsvps };
  delete rsvps[userId];
  return updateCalendarEvent(event.id, { rsvps });
}

// The user IDs for each answer: { going: [...], maybe: [...], no: [...] }
export function rsvpLists(event) {
  const lists = { going: [], maybe: [], no: [] };
  for (const [userId, answer] of Object.entries(event.rsvps ?? {})) {
    lists[answer]?.push(userId);
  }
  return lists;
}

// "✅ 3 · 🤔 1 · ❌ 0", or "" if nobody has answered yet
export function rsvpCounts(event) {
  const lists = rsvpLists(event);
  if (Object.values(lists).every((list) => list.length === 0)) return "";
  return `✅ ${lists.going.length} · 🤔 ${lists.maybe.length} · ❌ ${lists.no.length}`;
}
