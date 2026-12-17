// recurrence.js
// Repeating (recurring) events.
//
// A repeating event is saved once, like any other event, with two extra fields:
//   repeat: "daily" | "weekly" | "biweekly" | "monthly" | "yearly" (or null for a one-time event)
//   until:  "YYYY-MM-DD", the last day it can happen (or null to repeat forever)
// Its "date" is the first time it happens. The other dates are worked out
// here when the calendar is shown, so nothing extra is saved.

import { DateTime } from "luxon";
import { isValidDate, toZone } from "./calendar";

// The repeat choices, shown in Discord as "Repeat: Every week" etc.
export const REPEAT_OPTIONS = {
  daily: "Every day",
  weekly: "Every week",
  biweekly: "Every 2 weeks",
  monthly: "Every month",
  yearly: "Every year",
};

// The longest gap between two dates of a repeating event: a year
// (366 days in a leap year) for yearly events.
const MAX_GAP_DAYS = 366;

// Plain calendar days, with no time zone, so daylight saving can't make a
// day 23 or 25 hours long and throw the counting off.
const day = (dateStr) => DateTime.fromISO(dateStr, { zone: "utc" });

// True if the event happens on this date ("YYYY-MM-DD").
export function occursOn(event, dateStr) {
  if (!event.repeat) return event.date === dateStr;
  if (dateStr < event.date) return false;
  if (event.until && dateStr > event.until) return false;

  const start = day(event.date);
  const target = day(dateStr);
  const daysApart = target.diff(start, "days").days;

  switch (event.repeat) {
    case "daily":
      return true;
    case "weekly":
      return daysApart % 7 === 0;
    case "biweekly":
      return daysApart % 14 === 0;
    case "monthly":
      // Same day of the month. A monthly event on the 31st skips
      // months that don't have a 31st (like most calendar apps).
      return target.day === start.day;
    case "yearly":
      // Same month and day, e.g. birthdays and holidays. Something on
      // Feb 29 shows on Feb 28 in years that don't have a Feb 29.
      if (target.month !== start.month) return false;
      if (target.day === start.day) return true;
      return start.month === 2 && start.day === 29 && target.day === 28 && !target.isInLeapYear;
    default:
      return false;
  }
}

// Every event that happens between two dates (both included), with
// repeating events turned into one copy per date. Each copy keeps the
// event's ID, so /event edit and delete still work on the whole series.
// Pass the result to dayToText / monthToText instead of the saved events.
export function expandEvents(events, fromDate, toDate) {
  if (!isValidDate(fromDate) || !isValidDate(toDate)) return events;

  const result = [];
  for (const event of events) {
    if (!event.repeat) {
      if (event.date >= fromDate && event.date <= toDate) result.push(event);
      continue;
    }
    const last = event.until && event.until < toDate ? event.until : toDate;
    let d = day(event.date > fromDate ? event.date : fromDate);
    for (; d.toISODate() <= last; d = d.plus({ days: 1 })) {
      const dateStr = d.toISODate();
      if (occursOn(event, dateStr)) result.push({ ...event, date: dateStr });
    }
  }
  return result;
}

// Every event that happens between two dates in the user's time zone, with its
// date and time in that zone. Looks one extra day each way in Pacific time,
// because changing the zone can move an event to the day before or after.
export function expandEventsInZone(events, fromDate, toDate, zone) {
  const dayBefore = day(fromDate).minus({ days: 1 }).toISODate();
  const dayAfter = day(toDate).plus({ days: 1 }).toISODate();
  return expandEvents(events, dayBefore, dayAfter)
    .map((e) => toZone(e, "date", zone))
    .filter((e) => e.date >= fromDate && e.date <= toDate);
}

// The first date on or after fromDate that the event happens,
// or null if it never happens again.
export function nextOccurrence(event, fromDate) {
  if (!event.repeat) return event.date >= fromDate ? event.date : null;

  let d = day(event.date > fromDate ? event.date : fromDate);
  for (let i = 0; i <= MAX_GAP_DAYS; i++, d = d.plus({ days: 1 })) {
    const dateStr = d.toISODate();
    if (event.until && dateStr > event.until) return null;
    if (occursOn(event, dateStr)) return dateStr;
  }
  return null;
}

// "Every week until 2027-03-01", "Every day", or "" for a one-time event.
export function repeatLabel(event) {
  if (!event.repeat) return "";
  const label = REPEAT_OPTIONS[event.repeat] ?? event.repeat;
  return event.until ? `${label} until ${event.until}` : label;
}
