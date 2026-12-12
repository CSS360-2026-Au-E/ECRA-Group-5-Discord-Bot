// Tests for issue #78: adding and editing events with a pop-up form.
const { expect } = require("chai");
const calendarStore = require("../src/helpers/calendarStore");
const {
  FORM_LIMITS,
  buildEventForm,
  eventFormId,
  parseEventFormId,
  readEventForm,
  handleEventFormSubmit,
} = require("../src/helpers/eventCommand");

const GUILD = "event-form-test-guild";
const OWNER = { id: "form-owner", username: "owner" };
const STRANGER = { id: "form-stranger", username: "stranger" };

// Pretend form answers, like Discord's interaction.fields.
function fields(values) {
  return { getTextInputValue: (id) => values[id] ?? "" };
}

// A pretend "Submit" on the form. Replies are collected so tests can read them.
function submit(customId, values, user = OWNER) {
  const replies = [];
  const interaction = {
    customId,
    guildId: GUILD,
    user,
    memberPermissions: null,
    fields: fields(values),
    reply: async (message) => {
      replies.push(typeof message === "string" ? { content: message } : message);
    },
  };
  return handleEventFormSubmit(interaction).then(() => replies);
}

const goodForm = {
  title: "Team meeting",
  date: "2027-01-12",
  time: "15:00",
  location: "Library",
  description: "Sprint review",
};

describe("Event form (issue #78)", function () {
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

  it("has boxes for title, date, time, location and description", () => {
    const form = buildEventForm(null).toJSON();
    expect(form.title).to.equal("New event");
    const boxes = form.components.map((row) => row.components[0]);
    expect(boxes.map((b) => b.custom_id)).to.deep.equal([
      "title",
      "date",
      "time",
      "location",
      "description",
    ]);
    // Title, date and time are required; location and description are not.
    expect(boxes.map((b) => Boolean(b.required))).to.deep.equal([true, true, true, false, false]);
    expect(boxes[0].max_length).to.equal(FORM_LIMITS.title);
  });

  it("fills in the form with the event's details when editing", () => {
    const event = { id: 7, ...goodForm };
    const form = buildEventForm(event).toJSON();
    expect(form.title).to.equal("Edit event 7");
    const boxes = form.components.map((row) => row.components[0]);
    expect(boxes.map((b) => b.value)).to.deep.equal([
      "Team meeting",
      "2027-01-12",
      "15:00",
      "Library",
      "Sprint review",
    ]);
  });

  it("carries the repeat choice in the form id", () => {
    const id = eventFormId(null, "weekly", "2027-03-15");
    expect(parseEventFormId(id)).to.deep.equal({
      eventId: null,
      repeat: "weekly",
      until: "2027-03-15",
    });
    expect(parseEventFormId(eventFormId(3, null, null))).to.deep.equal({
      eventId: 3,
      repeat: null,
      until: null,
    });
    expect(parseEventFormId("page:task:2:user")).to.equal(null);
  });

  it("checks required fields before saving", () => {
    expect(readEventForm(fields({ ...goodForm, title: "   " })).error).to.include("needs a title");
    expect(readEventForm(fields({ ...goodForm, date: "2027-02-30" })).error).to.include("not a valid date");
    expect(readEventForm(fields({ ...goodForm, time: "25:00" })).error).to.include("not a valid time");
    expect(readEventForm(fields(goodForm)).values.title).to.equal("Team meeting");
  });

  it("adds a new repeating event and confirms it", async () => {
    const replies = await submit(eventFormId(null, "weekly", "2027-03-15"), goodForm);

    const events = calendarStore.getCalendarEvents(GUILD);
    expect(events).to.have.length(1);
    expect(events[0]).to.include({
      title: "Team meeting",
      date: "2027-01-12",
      time: "15:00",
      location: "Library",
      repeat: "weekly",
      until: "2027-03-15",
      createdById: OWNER.id,
    });
    expect(replies[0].content).to.include("Event added!");
    expect(replies[0].content).to.include("Repeats");
  });

  it("saves nothing and replies privately when a field is wrong", async () => {
    const replies = await submit(eventFormId(null, null, null), { ...goodForm, date: "2027-13-40" });
    expect(calendarStore.getCalendarEvents(GUILD)).to.have.length(0);
    expect(replies[0].ephemeral).to.equal(true);
    expect(replies[0].content).to.include("Nothing was saved");
  });

  it("edits an event and can clear its location", async () => {
    const event = calendarStore.addCalendarEvent({
      guildId: GUILD,
      ...goodForm,
      createdBy: OWNER.username,
      createdById: OWNER.id,
    });

    const replies = await submit(eventFormId(event.id, null, null), {
      ...goodForm,
      time: "16:30",
      location: "",
    });

    const updated = calendarStore.getCalendarEventById(event.id, GUILD);
    expect(updated.time).to.equal("16:30");
    expect(updated.location).to.equal(null);
    expect(replies[0].content).to.include("Event updated!");
    expect(replies[0].content).to.include("Changed: time, location");
  });

  it("says nothing changed when the form is submitted as-is", async () => {
    const event = calendarStore.addCalendarEvent({
      guildId: GUILD,
      ...goodForm,
      createdBy: OWNER.username,
      createdById: OWNER.id,
    });
    const replies = await submit(eventFormId(event.id, null, null), goodForm);
    expect(replies[0].content).to.include("Nothing changed");
  });

  it("only lets the creator or a moderator edit through the form", async () => {
    const event = calendarStore.addCalendarEvent({
      guildId: GUILD,
      ...goodForm,
      createdBy: OWNER.username,
      createdById: OWNER.id,
    });
    await submit(eventFormId(event.id, null, null), { ...goodForm, title: "Hacked" }, STRANGER);
    expect(calendarStore.getCalendarEventById(event.id, GUILD).title).to.equal("Team meeting");
  });
});
