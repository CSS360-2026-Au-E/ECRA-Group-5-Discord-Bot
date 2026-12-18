// conflicts.js
// Event end times and overlap (conflict) checks (issue #84).
//
// An event can save an end time ("endTime", "HH:MM" on the same day).
// Events without one last DEFAULT_DURATION_MINUTES. Two events conflict
// when they happen on the same date and their times overlap. One ending
// at 3:00 PM and another starting at 3:00 PM don't conflict.

import { DateTime } from "luxon";
import { expandEvents } from "./recurrence";

// How long an event lasts when it has no end time.
export const DEFAULT_DURATION_MINUTES = 60;

// How far ahead a repeating event is checked for conflicts.
export const CHECK_DAYS_AHEAD = 365;

// "15:30" -> 930 (minutes after midnight)
export function toMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

// 930 -> "15:30". The end of the day (1440) is shown as "24:00".
export function fromMinutes(total) {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

// When the event ends, in minutes after midnight. Without an end time it
// ends DEFAULT_DURATION_MINUTES after it starts, but never after midnight.
export function endMinutes(event) {
  if (event.endTime) return toMinutes(event.endTime);
  return Math.min(toMinutes(event.time) + DEFAULT_DURATION_MINUTES, 24 * 60);
}

// "15:00–16:30". Events without an end time show the default end.
export function timeRange(event) {
  return `${event.time}–${fromMinutes(endMinutes(event))}`;
}

// A message saying what's wrong with the end time, or null if it's fine.
export function endTimeError(time, endTime) {
  if (endTime && toMinutes(endTime) <= toMinutes(time)) {
    return `The end time (${endTime}) must be after the start time (${time}), on the same day.`;
  }
  return null;
}

// True if two events on the same date overlap in time.
export function timesOverlap(a, b) {
  return toMinutes(a.time) < endMinutes(b) && toMinutes(b.time) < endMinutes(a);
}

// The other events that overlap the given event, one entry per date they
// clash, soonest first. A repeating event is checked on each date it happens
// in the next CHECK_DAYS_AHEAD days. Pass the event's own ID as ignoreId when
// editing, so it isn't reported as clashing with itself.
export function findConflicts(event, events, { ignoreId } = {}) {
  const from = event.date;
  const lastDay = DateTime.fromISO(from, { zone: "utc" })
    .plus({ days: event.repeat ? CHECK_DAYS_AHEAD : 0 })
    .toISODate();
  const to = event.until && event.until < lastDay ? event.until : lastDay;

  const mine = expandEvents([event], from, to);
  const others = expandEvents(
    events.filter((e) => ignoreId === undefined || e.id !== ignoreId),
    from,
    to
  );

  const conflicts = [];
  for (const date of mine.map((e) => e.date)) {
    for (const other of others) {
      if (other.date === date && timesOverlap({ ...event, date }, other)) {
        conflicts.push(other);
      }
    }
  }
  return conflicts.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// The warning lines listing conflicts, e.g.
// "• ID 4 · Mon, Jan 11 · 15:00–16:00 · Team meeting". At most `limit` lines.
export function conflictLines(conflicts, limit = 5) {
  const lines = conflicts.slice(0, limit).map((e) => {
    const day = DateTime.fromISO(e.date).toFormat("ccc, LLL d");
    return `• **ID ${e.id}** · ${day} · ${timeRange(e)} · ${e.title}`;
  });
  if (conflicts.length > limit) lines.push(`…and ${conflicts.length - limit} more`);
  return lines.join("\n");
}
