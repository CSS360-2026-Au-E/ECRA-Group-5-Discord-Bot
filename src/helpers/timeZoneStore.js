import fs from "fs";
import path from "path";

// Each user's time zone is saved in data/timezones.json,
// e.g. { "100000000000000001": "America/New_York" }
const DATA_DIR = path.join(process.cwd(), "data");
const ZONES_FILE = path.join(DATA_DIR, "timezones.json");

// The choices for /timezone (Discord allows at most 25).
// The values are standard time zone names, so daylight saving is automatic.
export const TIME_ZONES = [
  { name: "Pacific time", value: "America/Los_Angeles" },
  { name: "Mountain time", value: "America/Denver" },
  { name: "Arizona time", value: "America/Phoenix" },
  { name: "Central time", value: "America/Chicago" },
  { name: "Eastern time", value: "America/New_York" },
  { name: "Alaska time", value: "America/Anchorage" },
  { name: "Hawaii time", value: "Pacific/Honolulu" },
  { name: "Atlantic time (Halifax)", value: "America/Halifax" },
  { name: "Mexico City time", value: "America/Mexico_City" },
  { name: "Brazil time (São Paulo)", value: "America/Sao_Paulo" },
  { name: "UK time", value: "Europe/London" },
  { name: "Central European time", value: "Europe/Paris" },
  { name: "Eastern European time", value: "Europe/Athens" },
  { name: "East Africa time", value: "Africa/Nairobi" },
  { name: "Gulf time (Dubai)", value: "Asia/Dubai" },
  { name: "Pakistan time", value: "Asia/Karachi" },
  { name: "India time", value: "Asia/Kolkata" },
  { name: "Bangladesh time", value: "Asia/Dhaka" },
  { name: "Vietnam time", value: "Asia/Ho_Chi_Minh" },
  { name: "China time", value: "Asia/Shanghai" },
  { name: "Philippines time", value: "Asia/Manila" },
  { name: "Japan time", value: "Asia/Tokyo" },
  { name: "Korea time", value: "Asia/Seoul" },
  { name: "Sydney time", value: "Australia/Sydney" },
  { name: "New Zealand time", value: "Pacific/Auckland" },
];

// "America/New_York" -> "Eastern time"
export function zoneLabel(zone) {
  return TIME_ZONES.find((z) => z.value === zone)?.name ?? zone;
}

// Read every saved time zone (returns {} if there are none yet).
function getZones() {
  if (!fs.existsSync(ZONES_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(ZONES_FILE, "utf8"));
  } catch {
    return {};
  }
}

// The time zone this user picked, or undefined if they haven't picked one.
// The calendar functions use Pacific time when the zone is undefined.
export function getUserZone(userId) {
  return getZones()[userId];
}

// Save the time zone this user picked, replacing any earlier one.
export function setUserZone(userId, zone) {
  const zones = getZones();
  zones[userId] = zone;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(ZONES_FILE, JSON.stringify(zones, null, 2));
}
