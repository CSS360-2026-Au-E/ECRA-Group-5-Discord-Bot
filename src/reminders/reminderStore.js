import fs from "fs";
import path from "path";
import { nextId } from "../helpers/idCounter";

const DATA_DIR = path.join(process.cwd(), "data");
const REMINDERS_FILE = path.join(DATA_DIR, "reminders.json");

// Read saved reminders, or return an empty list.
export function getReminders() {
  if (!fs.existsSync(REMINDERS_FILE)) return [];

  try {
    return JSON.parse(fs.readFileSync(REMINDERS_FILE, "utf8"));
  } catch {
    return [];
  }
}

// Remove one reminder so it is never sent (issue #64).
// Returns the removed reminder, or null if there is no reminder with that ID.
export function deleteReminder(id) {
  const reminders = getReminders();
  const index = reminders.findIndex((r) => r.id === id);
  if (index === -1) return null;

  const [removed] = reminders.splice(index, 1);
  saveReminders(reminders);
  return removed;
}

// Save all reminders.
export function saveReminders(reminders) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(REMINDERS_FILE, JSON.stringify(reminders, null, 2));
}

// Add a reminder with its own ID (never a reused one).
export function addReminder({
  guildId,
  type,
  itemId,
  title,
  remindAt,
  createdBy,
}) {
  const reminders = getReminders();
  const reminder = {
    id: nextId("reminders", reminders),
    guildId: guildId ?? null,
    type,
    itemId,
    title,
    remindAt,
    createdBy,
    sent: false,
  };

  reminders.push(reminder);
  saveReminders(reminders);
  return reminder;
}

// Cancel every pending reminder for one task or event, e.g. after the event
// is deleted (issue #41). They are kept, marked sent and skipped, so the
// scheduler never DMs them. Returns how many were cancelled.
export function skipRemindersFor(type, itemId) {
  const reminders = getReminders();
  let count = 0;

  for (const reminder of reminders) {
    if (reminder.type === type && reminder.itemId === itemId && !reminder.sent) {
      reminder.sent = true;
      reminder.skipped = true;
      count++;
    }
  }

  if (count > 0) saveReminders(reminders);
  return count;
}
