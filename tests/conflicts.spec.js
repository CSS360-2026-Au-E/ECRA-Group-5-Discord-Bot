// Tests for issue #84: event end times and warnings about overlapping events.
const { expect } = require("chai");
const calendarStore = require("../src/helpers/calendarStore");
const {
  DEFAULT_DURATION_MINUTES,
  endMinutes,
  endTimeError,
  findConflicts,
  timeRange,
  timesOverlap,
} = require("../src/helpers/conflicts");
const { eventCommand, handleEventConflictButton } = require("../src/helpers/eventCommand");
const interactionCreate = require("../src/events/interactionCreate").default;

const GUILD = "conflict-test-guild";
const OWNER = { id: "conflict-owner", username: "owner" };
const STRANGER = { id: "conflict-stranger", username: "stranger" };
const DATE = "2030-03-12"; // a Tuesday

const textOf = (reply) => (typeof reply === "string" ? reply : reply.content);

// A pretend slash command. Replies are collected so tests can read them.
function slash(subcommand, options, user = OWNER) {
  const interaction = {
    commandName: "event",
    guildId: GUILD,
    user,
    memberPermissions: null,
    replies: [],
    isChatInputCommand: () => true,
    isButton: () => false,
    isModalSubmit: () => false,
    options: {
      getSubcommand: () => subcommand,
      getString: (name) => options[name] ?? null,
      getInteger: (name) => options[name] ?? null,
    },
    reply: async (message) => interaction.replies.push(message),
  };
  return interaction;
}

// A pretend button press.
function press(customId, user = OWNER) {
  const interaction = {
    customId,
    guildId: GUILD,
    user,
    replies: [],
    updates: [],
    followUps: [],
    isChatInputCommand: () => false,
    isButton: () => true,
    isModalSubmit: () => false,
    reply: async (message) => interaction.replies.push(message),
    update: async (message) => interaction.updates.push(message),
    followUp: async (message) => interaction.followUps.push(message),
  };
  return interaction;
}

async function addEvent(options, user) {
  const interaction = slash("add", { date: DATE, ...options }, user);
  await interactionCreate.execute(interaction);
  return interaction.replies[0];
}

// The custom IDs of the buttons under a warning.
const buttonIds = (reply) => reply.components[0].toJSON().components.map((b) => b.custom_id);

const event = (id, time, extra = {}) => ({ id, title: `Event ${id}`, date: DATE, time, ...extra });

describe("Event end times and overlaps (issue #84)", function () {
  let savedEvents;

  before(() => {
    savedEvents = calendarStore.getCalendarEvents();
  });

  beforeEach(() => {
    calendarStore.saveCalendarEvents([]);
  });

  after(() => {
    calendarStore.saveCalendarEvents(savedEvents);
  });

  describe("time ranges", () => {
    it("lasts the default hour when there is no end time", () => {
      expect(DEFAULT_DURATION_MINUTES).to.equal(60);
      expect(timeRange(event(1, "15:00"))).to.equal("15:00–16:00");
      expect(timeRange(event(1, "14:00", { endTime: "17:00" }))).to.equal("14:00–17:00");
    });

    it("never runs a default-length event past midnight", () => {
      expect(endMinutes(event(1, "23:30"))).to.equal(24 * 60);
      expect(timeRange(event(1, "23:30"))).to.equal("23:30–24:00");
    });

    it("needs the end time to be after the start time", () => {
      expect(endTimeError("15:00", "17:00")).to.equal(null);
      expect(endTimeError("15:00", null)).to.equal(null);
      expect(endTimeError("15:00", "15:00")).to.include("must be after");
      expect(endTimeError("15:00", "09:00")).to.include("must be after");
    });

    it("counts overlapping times, but not back-to-back events", () => {
      const workshop = event(1, "14:00", { endTime: "17:00" });
      expect(timesOverlap(workshop, event(2, "16:30"))).to.equal(true);
      expect(timesOverlap(workshop, event(2, "13:30"))).to.equal(true); // 13:30–14:30
      expect(timesOverlap(workshop, event(2, "17:00"))).to.equal(false);
      expect(timesOverlap(workshop, event(2, "13:00"))).to.equal(false); // ends at 14:00
    });
  });

  describe("findConflicts", () => {
    it("finds events on the same date whose times overlap", () => {
      const others = [
        event(1, "14:30"),
        event(2, "18:00"),
        { ...event(3, "14:30"), date: "2030-03-13" },
      ];
      const found = findConflicts(event(9, "14:00", { endTime: "17:00" }), others);
      expect(found.map((e) => e.id)).to.deep.equal([1]);
    });

    it("finds a repeating event on the date it repeats", () => {
      const standup = { ...event(1, "09:00"), date: "2030-03-05", repeat: "weekly" };
      expect(findConflicts(event(9, "09:30"), [standup]).map((e) => e.id)).to.deep.equal([1]);
      // Wednesday isn't a standup day
      expect(findConflicts({ ...event(9, "09:30"), date: "2030-03-13" }, [standup])).to.be.empty;
    });

    it("checks each date of a new repeating event", () => {
      const later = { ...event(1, "10:00"), date: "2030-04-09" }; // 4 weeks later
      const weekly = { ...event(9, "10:00"), repeat: "weekly" };
      expect(findConflicts(weekly, [later]).map((e) => e.date)).to.deep.equal(["2030-04-09"]);
      // ...but not after its until date
      expect(findConflicts({ ...weekly, until: "2030-04-01" }, [later])).to.be.empty;
    });

    it("leaves out the event itself when editing", () => {
      expect(findConflicts(event(1, "10:00"), [event(1, "10:00")], { ignoreId: 1 })).to.be.empty;
    });
  });

  describe("/event add", () => {
    it("saves an end time and shows the time range", async () => {
      const reply = await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      expect(textOf(reply)).to.include("Event added").and.include("14:00–17:00");
      expect(calendarStore.getCalendarEvents(GUILD)[0]).to.include({ endTime: "17:00" });
    });

    it("rejects an end time before the start or that isn't a time", async () => {
      const before = await addEvent({ title: "Backwards", time: "14:00", end: "13:00" });
      expect(before.ephemeral).to.equal(true);
      expect(textOf(before)).to.include("must be after");

      const bad = await addEvent({ title: "Bad", time: "14:00", end: "5pm" });
      expect(textOf(bad)).to.include("not a valid end time");
      expect(calendarStore.getCalendarEvents(GUILD)).to.be.empty;
    });

    it("adds an event right away when it overlaps nothing", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const reply = await addEvent({ title: "Dinner", time: "17:00" });
      expect(textOf(reply)).to.include("Event added");
      expect(calendarStore.getCalendarEvents(GUILD)).to.have.length(2);
    });

    it("warns privately about an overlap and saves nothing yet", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const reply = await addEvent({ title: "Team meeting", time: "15:00" });

      expect(reply.ephemeral).to.equal(true);
      expect(textOf(reply))
        .to.include("overlaps with")
        .and.include("Workshop")
        .and.include("14:00–17:00")
        .and.include("Add it anyway?");
      const [add, cancel] = buttonIds(reply);
      expect(add).to.match(/^eventconflict:add:/);
      expect(cancel).to.match(/^eventconflict:cancel:/);
      expect(calendarStore.getCalendarEvents(GUILD)).to.have.length(1);
    });

    it('"Add anyway" saves the event and posts "Event added!" for everyone', async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const [add] = buttonIds(await addEvent({ title: "Team meeting", time: "15:00" }));

      const button = press(add);
      await interactionCreate.execute(button);

      expect(textOf(button.updates[0])).to.include("Added **Team meeting**");
      expect(button.updates[0].components).to.deep.equal([]);
      expect(textOf(button.followUps[0])).to.include("Event added").and.include("Team meeting");
      expect(button.followUps[0].ephemeral).to.not.equal(true);
      expect(calendarStore.getCalendarEvents(GUILD).map((e) => e.title)).to.deep.equal([
        "Workshop",
        "Team meeting",
      ]);

      // Pressing it again can't add a second copy
      const again = press(add);
      await handleEventConflictButton(again);
      expect(textOf(again.updates[0])).to.include("expired");
      expect(calendarStore.getCalendarEvents(GUILD)).to.have.length(2);
    });

    it('"Cancel" saves nothing', async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const [, cancel] = buttonIds(await addEvent({ title: "Team meeting", time: "15:00" }));

      const button = press(cancel);
      await interactionCreate.execute(button);

      expect(textOf(button.updates[0])).to.include("Cancelled");
      expect(calendarStore.getCalendarEvents(GUILD)).to.have.length(1);
    });

    it("only lets the person adding the event answer", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const [add] = buttonIds(await addEvent({ title: "Team meeting", time: "15:00" }));

      const button = press(add, STRANGER);
      await interactionCreate.execute(button);

      expect(button.replies[0].ephemeral).to.equal(true);
      expect(textOf(button.replies[0])).to.include("Only the person adding");
      expect(calendarStore.getCalendarEvents(GUILD)).to.have.length(1);
    });

    it("doesn't ping anyone from the warning", async () => {
      await addEvent({ title: "@everyone party", time: "14:00" });
      const reply = await addEvent({ title: "Clash", time: "14:30" });
      expect(reply.allowedMentions).to.deep.equal({ parse: [] });
    });
  });

  describe("/event edit", () => {
    it("changes or clears the end time", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const id = calendarStore.getCalendarEvents(GUILD)[0].id;

      const edit = slash("edit", { id, end: "16:00" });
      await eventCommand.execute(edit);
      expect(textOf(edit.replies[0])).to.include("Changed: end").and.include("14:00–16:00");

      const clear = slash("edit", { id, end: "none" });
      await eventCommand.execute(clear);
      expect(textOf(clear.replies[0])).to.include("14:00–15:00 (default 1 hour)");
      expect(calendarStore.getCalendarEvents(GUILD)[0].endTime).to.equal(null);
    });

    it("rejects a new start time after the saved end time", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const id = calendarStore.getCalendarEvents(GUILD)[0].id;

      const edit = slash("edit", { id, time: "18:00" });
      await eventCommand.execute(edit);
      expect(textOf(edit.replies[0])).to.include("must be after");
      expect(calendarStore.getCalendarEvents(GUILD)[0].time).to.equal("14:00");
    });

    it("saves the change but warns when the event now overlaps another", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      await addEvent({ title: "Dinner", time: "18:00" });
      const dinner = calendarStore.getCalendarEvents(GUILD).find((e) => e.title === "Dinner");

      const edit = slash("edit", { id: dinner.id, time: "16:00" });
      await eventCommand.execute(edit);

      expect(textOf(edit.replies[0]))
        .to.include("Event updated")
        .and.include("now overlaps with")
        .and.include("Workshop");
      expect(calendarStore.getCalendarEventById(dinner.id).time).to.equal("16:00");
    });

    it("doesn't warn about the event overlapping itself", async () => {
      await addEvent({ title: "Workshop", time: "14:00", end: "17:00" });
      const id = calendarStore.getCalendarEvents(GUILD)[0].id;

      const edit = slash("edit", { id, title: "Long workshop" });
      await eventCommand.execute(edit);
      expect(textOf(edit.replies[0])).to.not.include("overlaps");
    });
  });
});
