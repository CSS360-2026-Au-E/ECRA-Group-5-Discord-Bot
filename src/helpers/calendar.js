// calendar.js
// The calendar itself: dates, days, months, and hours. Everything is in Pacific
// time unless a function is given another zone, like the one a user picked
// with /timezone (issue #86).
// Other parts of the bot (adding events, tasks, reminders) build on these.
//
// Requires Luxon: npm install luxon

import { DateTime } from "luxon";
import { priorityLabel } from "./priority";
import { zoneLabel } from "./timeZoneStore";

// "America/Los_Angeles" switches between PST (winter) and PDT (summer)
// automatically, so times stay correct all year.
export const ZONE = "America/Los_Angeles";

// ---------- Current time ----------

// Right now, in Pacific time (or another zone).
export function now(zone = ZONE) {
  return DateTime.now().setZone(zone);
}

// Today's date as "YYYY-MM-DD".
export function today(zone = ZONE) {
  return now(zone).toISODate();
}

// ---------- Dates ----------

// True if the text is a real date written exactly as YYYY-MM-DD
// (rejects "2026-11", "20261103", and impossible dates like 2026-02-30).
export function isValidDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  return DateTime.fromISO(dateStr, { zone: ZONE }).isValid;
}

// Turn "2026-11-05" into a Pacific-time date (start of that day),
// or the start of that day in another zone.
export function toDate(dateStr, zone = ZONE) {
  const day = DateTime.fromISO(dateStr, { zone });
  if (!day.isValid) {
    throw new Error(`"${dateStr}" is not a valid date. Use YYYY-MM-DD.`);
  }
  return day.startOf("day");
}

// Turn "2026-11-05" + hour (0-23) into a Pacific-time date and time.
// Throws for the hour that doesn't exist when clocks spring forward
// (2 AM on the second Sunday of March), instead of quietly moving it to 3 AM.
export function toDateTime(dateStr, hour) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new Error("Hour must be a whole number from 0 to 23.");
  }
  const error = skippedTimeError(dateStr, `${String(hour).padStart(2, "0")}:00`);
  if (error) throw new Error(error);
  return toDate(dateStr).set({ hour });
}

// Turn "2026-11-05" + "15:30" into a Pacific-time date and time.
// On the fall-back day, 1:00-1:59 AM happens twice; this picks the first
// one (PDT). Check skippedTimeError first if the time might not exist.
export function atTime(dateStr, timeStr) {
  const [hour, minute] = timeStr.split(":").map(Number);
  return toDate(dateStr).set({ hour, minute });
}

// ---------- Daylight saving ----------

// Whether the clocks change on this date.
// Returns null on normal days, or e.g.
// { type: "spring", from: "PST", to: "PDT", at: <the moment clocks change> }
export function dstChange(dateStr, zone = ZONE) {
  const start = toDate(dateStr, zone);
  const end = start.plus({ days: 1 });
  if (start.offset === end.offset) return null;

  // Walk the day an hour at a time to find when the offset changes.
  let t = start;
  while (t.plus({ hours: 1 }).offset === start.offset) t = t.plus({ hours: 1 });
  return {
    type: end.offset > start.offset ? "spring" : "fall",
    from: start.toFormat("ZZZZ"),
    to: end.toFormat("ZZZZ"),
    at: t.plus({ hours: 1 }),
  };
}

// A message explaining why a time can't be used, or null if it's fine.
// The only times that don't exist are the ones skipped when clocks spring
// forward (e.g. 2:00-2:59 AM on Mar 8, 2026 jump straight to 3:00 AM).
export function skippedTimeError(dateStr, timeStr) {
  const [hour, minute] = timeStr.split(":").map(Number);
  const dt = atTime(dateStr, timeStr);
  if (dt.hour === hour && dt.minute === minute) return null;
  return (
    `${timeStr} doesn't exist on ${toDate(dateStr).toFormat("ccc, LLL d, yyyy")}: ` +
    `clocks spring forward from 2:00 AM PST to 3:00 AM PDT for daylight saving time. ` +
    `Pick a time before 2:00 or from 3:00 on.`
  );
}

// ---------- Display ----------

// "Thu, Nov 5, 2026 at 3:00 PM PST"
export function formatTime(dt) {
  return dt.setZone(ZONE).toFormat("ccc, LLL d, yyyy 'at' h:mm a ZZZZ");
}

// "Thursday, November 5, 2026"
export function formatDate(dt, zone = ZONE) {
  return dt.setZone(zone).toFormat("cccc, LLLL d, yyyy");
}

// 0 -> "12 AM", 15 -> "3 PM"
export function hourLabel(hour) {
  return DateTime.fromObject({ hour }, { zone: ZONE }).toFormat("h a");
}

// ---------- Days and hours ----------

// The real hours of a day. Each slot has the hour number, a label, and the
// exact start time, so events can be matched to a slot later.
// Most days have 24 hours. When clocks spring forward the day has 23
// (there is no 2 AM); when they fall back it has 25 (1 AM happens twice,
// labeled "1 AM PDT" then "1 AM PST" so the two can be told apart).
export function getHours(dateStr, zone = ZONE) {
  const day = toDate(dateStr, zone);
  const nextDay = day.plus({ days: 1 });
  const hours = [];
  for (let t = day; t < nextDay; t = t.plus({ hours: 1 })) {
    hours.push({ hour: t.hour, label: hourLabel(t.hour), start: t });
  }
  for (const slot of hours) {
    if (hours.filter((s) => s.hour === slot.hour).length > 1) {
      slot.label = `${slot.label} ${slot.start.toFormat("ZZZZ")}`;
    }
  }
  return hours;
}

// A day's hour slots as text, ready to send in a Discord message.
// The current hour is marked with ◀ when the day is today.
// fromHour/toHour (0-23) limit which hours are shown.
// events and tasks (optional) are shown next to the hour they start or are due.
// With a zone, pass events and tasks already changed to it (see toZone).
export function dayToText(
  dateStr,
  fromHour = 0,
  toHour = 23,
  events = [],
  tasks = [],
  zone = ZONE
) {
  if (fromHour > toHour) {
    throw new Error("The start hour must be before the end hour.");
  }
  const day = toDate(dateStr, zone);
  const t = now(zone);

  // What's in one hour of the day, e.g. "15:00 Team meeting (Event 3)".
  // isHere can leave some out, for an hour that happens twice.
  const itemsIn = (hour, isHere = () => true) =>
    [
      ...eventsInHour(events, dateStr, hour).filter(isHere).map((e) => `${e.time} ${e.title} (Event ${e.id})`),
      ...tasksInHour(tasks, dateStr, hour).filter(isHere).map(
        (t) => `${t.time} ${t.done ? "✅" : "📝"} Task: ${t.title} (Task ${t.id}) [${priorityLabel(t)}]`
      ),
    ].join("; ");

  // Build the rows. Daylight saving days need two extra rules:
  //  - spring forward: 2 AM doesn't exist, so show a row saying it was skipped
  //  - fall back: 1 AM happens twice; events/tasks go in the first one (PDT),
  //    which is the one atTime() picks. Ones changed to another zone have
  //    their exact start time, so they go in whichever one is right.
  const rows = [];
  const shownHours = new Set();
  let prevHour = -1;
  for (const slot of getHours(dateStr, zone)) {
    for (let h = prevHour + 1; h < slot.hour; h++) {
      if (h < fromHour || h > toHour) continue;
      const note = `(skipped: clocks spring forward to ${slot.label} ${slot.start.toFormat("ZZZZ")})`;
      const here = itemsIn(h);
      rows.push({ label: hourLabel(h), text: here ? `${here} ${note}` : note });
    }
    prevHour = slot.hour;
    if (slot.hour < fromHour || slot.hour > toHour) continue;

    const inSlot = (time) => time >= slot.start && time < slot.start.plus({ hours: 1 });
    const isNow = inSlot(t);
    const isFirst = !shownHours.has(slot.hour);
    const here = itemsIn(slot.hour, (item) => (item.startsAt ? inSlot(item.startsAt) : isFirst));
    shownHours.add(slot.hour);
    rows.push({ label: slot.label, text: here, mark: isNow ? "  ◀ now" : "" });
  }

  const width = Math.max(5, ...rows.map((r) => r.label.length));
  const lines = rows.map(
    (r) => `${r.label.padStart(width)} |${r.text ? " " + r.text : ""}${r.mark ?? ""}`
  );

  return `**${formatDate(day, zone)}** (${zoneNote(dateStr, zone)})\n\`\`\`\n${lines.join("\n")}\n\`\`\``;
}

// "PST", or on a daylight saving day something like
// "PST → PDT, clocks spring forward at 2 AM"
function zoneNote(dateStr, zone) {
  const change = dstChange(dateStr, zone);
  if (!change) return toDate(dateStr, zone).toFormat("ZZZZ");
  const verb = change.type === "spring" ? "spring forward" : "fall back";
  // Not every zone changes at 2 AM (the UK springs forward at 1 AM)
  const hour = change.at.minus({ hours: 1 }).hour + 1;
  return `${change.from} → ${change.to}, clocks ${verb} at ${hourLabel(hour)}`;
}

// ---------- Months ----------

// The weeks of a month (month is 1-12), Sunday first.
// Each week is 7 slots: a day number, or null for blank spaces.
export function getMonthGrid(year, month) {
  const first = DateTime.fromObject({ year, month, day: 1 }, { zone: ZONE });
  if (!first.isValid) throw new Error("Month must be from 1 to 12.");

  const weeks = [];
  let week = new Array(first.weekday % 7).fill(null); // Luxon: Mon=1 ... Sun=7
  for (let d = 1; d <= first.daysInMonth; d++) {
    week.push(d);
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length) {
    weeks.push([...week, ...new Array(7 - week.length).fill(null)]);
  }
  return weeks;
}

// A month as text, ready to send in a Discord message.
// Today's date is marked with *. Days with an event are marked with •.
// events (optional) is the list of events, already changed to the zone if
// there is one (see toZone).
export function monthToText(year, month, events = [], zone = ZONE) {
  const first = DateTime.fromObject({ year, month, day: 1 }, { zone });
  const t = now(zone);
  const isThisMonth = t.year === year && t.month === month;

  const lines = [" Su  Mo  Tu  We  Th  Fr  Sa"];
  for (const week of getMonthGrid(year, month)) {
    lines.push(
      week
        .map((d) => {
          if (d === null) return "    ";
          const dateStr = first.set({ day: d }).toISODate();
          const hasEvent = events.some((e) => e.date === dateStr);
          const mark = isThisMonth && d === t.day ? "*" : hasEvent ? "•" : " ";
          return String(d).padStart(3) + mark;
        })
        .join("")
        .trimEnd()
    );
  }
  const key = events.length ? "\n* = today   • = has an event" : "";
  return `**${first.toFormat("LLLL yyyy")}** (${zoneLabel(zone)})\n\`\`\`\n${lines.join("\n")}${key}\n\`\`\``;
}

// ---------- Time zones ----------

// Events and tasks are saved in Pacific time. This returns a copy with the
// date and time in another zone, which can land on a different day:
// 10 PM Pacific on Nov 5 is 1 AM Eastern on Nov 6.
// dateKey is "date" for events and "due" for tasks.
export function toZone(item, dateKey, zone = ZONE) {
  if (zone === ZONE) return item;
  const startsAt = atTime(item[dateKey], item.time).setZone(zone);
  return {
    ...item,
    [dateKey]: startsAt.toISODate(),
    time: startsAt.toFormat("HH:mm"),
    startsAt,
  };
}

// ---------- Events ----------

// The events on one date that start in a given hour, earliest first.
export function eventsInHour(events, dateStr, hour) {
  return events
    .filter((e) => e.date === dateStr && Number(e.time.split(":")[0]) === hour)
    .sort((a, b) => a.time.localeCompare(b.time));
}

// The tasks due on one date in a given hour, earliest first.
export function tasksInHour(tasks, dateStr, hour) {
  return tasks
    .filter((t) => t.due === dateStr && Number(t.time.split(":")[0]) === hour)
    .sort((a, b) => a.time.localeCompare(b.time));
}

// Events from today onward, soonest first.
export function upcomingEvents(events) {
  const todayStr = today();
  return events
    .filter((e) => e.date >= todayStr)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// ---------- Times ----------

// "9:05" -> "09:05", or null if it isn't a real 24-hour time
export function normalizeTime(text) {
  const match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}
