// Tests for issue #86: /calendar and /day in the user's own time zone.
const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { DateTime } = require("luxon");
const cal = require("../src/helpers/calendar");
const { expandEventsInZone } = require("../src/helpers/recurrence");
const { TIME_ZONES, getUserZone } = require("../src/helpers/timeZoneStore");
const { saveCalendarEvents, getCalendarEvents } = require("../src/helpers/calendarStore");
const { commands } = require("../src/helpers/commands");

const EASTERN = "America/New_York";
const LONDON = "Europe/London";
const GUILD = "timezone-test-guild";
const ZONES_FILE = path.join(process.cwd(), "data", "timezones.json");

// Runs a slash command as this user and returns the text of the reply.
async function run(name, options, userId) {
  let reply;
  await commands
    .find((c) => c.data.name === name)
    .execute({
      guildId: GUILD,
      user: { id: userId, username: "tester" },
      options: {
        getString: (key) => options[key] ?? null,
        getInteger: (key) => options[key] ?? null,
      },
      reply: async (message) => {
        reply = message;
      },
    });
  return reply.content ?? reply;
}

const lineFor = (text, label) => text.split("\n").find((l) => l.trim().startsWith(`${label} |`));

describe("Time zones (issue #86)", function () {
  const late = { id: 1, guildId: GUILD, title: "Late call", date: "2030-11-05", time: "22:00" };
  let savedEvents;
  let savedZones;

  before(() => {
    savedEvents = getCalendarEvents();
    savedZones = fs.existsSync(ZONES_FILE) ? fs.readFileSync(ZONES_FILE) : null;
    saveCalendarEvents([late]);
  });

  // Put back any real data that was there before the tests
  after(() => {
    saveCalendarEvents(savedEvents);
    if (savedZones) fs.writeFileSync(ZONES_FILE, savedZones);
    else fs.rmSync(ZONES_FILE, { force: true });
  });

  it("every choice is a real time zone, and there are at most 25", () => {
    expect(TIME_ZONES).to.have.length.at.most(25);
    for (const { value } of TIME_ZONES) {
      expect(DateTime.now().setZone(value).isValid, value).to.equal(true);
    }
  });

  it("users who haven't picked a zone still see Pacific time", async () => {
    expect(getUserZone("tz-user-none")).to.equal(undefined);
    const day = await run("day", { date: "2030-11-05" }, "tz-user-none");
    expect(day).to.include("(PST)");
    expect(lineFor(day, "10 PM")).to.include("22:00 Late call");
    expect(await run("calendar", { month: 11, year: 2030 }, "tz-user-none")).to.include("(Pacific time)");
  });

  it("/timezone saves a zone for one user, and can change it", async () => {
    expect(await run("timezone", { zone: LONDON }, "tz-user-1")).to.include("UK time");
    expect(await run("timezone", { zone: EASTERN }, "tz-user-1")).to.include("Eastern time");
    expect(getUserZone("tz-user-1")).to.equal(EASTERN);
    expect(getUserZone("tz-user-2")).to.equal(undefined);
  });

  it("/day moves an event to the next day when the zone does", async () => {
    await run("timezone", { zone: EASTERN }, "tz-user-1");
    const next = await run("day", { date: "2030-11-06" }, "tz-user-1");
    expect(next).to.include("(EST)");
    expect(lineFor(next, "1 AM")).to.include("01:00 Late call");
    expect(await run("day", { date: "2030-11-05" }, "tz-user-1")).to.not.include("Late call");
  });

  it("/calendar marks the event on the user's date and names the zone", async () => {
    await run("timezone", { zone: EASTERN }, "tz-user-1");
    const month = await run("calendar", { month: 11, year: 2030 }, "tz-user-1");
    expect(month).to.include("(Eastern time)").and.include(" 6•").and.not.include(" 5•");
  });

  it("finds an event that moves into the month from the day before it", () => {
    const event = { id: 2, title: "Edge", date: "2030-10-31", time: "23:00" };
    const [moved] = expandEventsInZone([event], "2030-11-01", "2030-11-30", EASTERN);
    expect(moved).to.include({ date: "2030-11-01", time: "02:00" });
  });

  it("moves every date of a repeating event", () => {
    const event = { id: 3, title: "Weekly", date: "2030-11-05", time: "22:00", repeat: "weekly" };
    const dates = expandEventsInZone([event], "2030-11-01", "2030-11-30", EASTERN).map((e) => e.date);
    expect(dates).to.deep.equal(["2030-11-06", "2030-11-13", "2030-11-20", "2030-11-27"]);
  });

  it("moves a task's due date and time too", () => {
    const task = { id: 4, title: "Report", due: "2030-11-05", time: "22:00" };
    expect(cal.toZone(task, "due", EASTERN)).to.include({ due: "2030-11-06", time: "01:00" });
  });

  it("uses the zone's own daylight saving dates and hours", () => {
    // The UK falls back on Oct 25, 2026, a week before the US. 6 PM Pacific
    // the day before is the second 1 AM there (GMT), not the first (BST).
    const event = { id: 5, title: "Sync", date: "2026-10-24", time: "18:00" };
    const events = expandEventsInZone([event], "2026-10-25", "2026-10-25", LONDON);
    const rows = cal.dayToText("2026-10-25", 0, 23, events, [], LONDON).split("\n");
    expect(rows.filter((l) => l.includes(" |"))).to.have.length(25);
    expect(rows.filter((l) => l.includes("Sync"))).to.have.length(1);
    const ones = rows.filter((l) => l.trim().startsWith("1 AM"));
    expect(ones[0]).to.not.include("Sync");
    expect(ones[1]).to.include("01:00 Sync");
    expect(cal.dayToText("2026-03-29", 0, 3, [], [], LONDON)).to.include("spring forward at 1 AM");
  });
});
