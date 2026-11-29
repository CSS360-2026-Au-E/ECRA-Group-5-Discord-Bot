import fs from "fs";
import path from "path";

// Hands out ID numbers that are never reused (issue #41).
//
// The stores used to pick "highest ID + 1". After the newest item was
// deleted, the next new item got the deleted item's ID, so a reminder for the
// old item would fire for the new one. Now the last ID given out is saved in
// data/counters.json and only ever goes up.
//
// The file is looked up each time (not once at startup) so tests that switch
// folders still get their own copy.
function countersFile() {
  return path.join(process.cwd(), "data", "counters.json");
}

function readCounters() {
  try {
    const counters = JSON.parse(fs.readFileSync(countersFile(), "utf8"));
    return counters && typeof counters === "object" && !Array.isArray(counters) ? counters : {};
  } catch {
    return {};
  }
}

// The next ID for one kind of item ("events", "tasks" or "reminders").
// existingItems is the full saved list. Its highest ID is also checked, so
// data saved before counters.json existed keeps working.
export function nextId(kind, existingItems = []) {
  const counters = readCounters();
  const highestSaved = existingItems.reduce((max, item) => Math.max(max, item.id ?? 0), 0);
  const id = Math.max(counters[kind] ?? 0, highestSaved) + 1;

  counters[kind] = id;
  fs.mkdirSync(path.dirname(countersFile()), { recursive: true });
  fs.writeFileSync(countersFile(), JSON.stringify(counters, null, 2));
  return id;
}
