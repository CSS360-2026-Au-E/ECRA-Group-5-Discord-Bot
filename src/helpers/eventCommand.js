import { randomUUID } from "crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import * as cal from "./calendar";
import {
  addCalendarEvent,
  deleteCalendarEvent,
  getCalendarEventById,
  getCalendarEvents,
  updateCalendarEvent,
} from "./calendarStore";
import { canChangeEvent, noPermissionReply } from "./permissions";
import { skipRemindersFor } from "../reminders/reminderStore";
import { REPEAT_OPTIONS, nextOccurrence, repeatLabel } from "./recurrence";
import { RSVP_EMOJIS, RSVP_HINT, RSVP_LABELS, rsvpCounts, rsvpLists } from "./rsvp";
import { conflictLines, endTimeError, findConflicts, timeRange } from "./conflicts";

// The repeat choices for /event add, and for /event edit (which can also stop repeating)
const repeatChoices = Object.entries(REPEAT_OPTIONS).map(([value, name]) => ({ name, value }));

// /event add title:Team meeting date:2026-10-30 time:15:00 location:Room 204 description:Sprint planning
// /event add title:Standup date:2026-12-01 time:09:00 repeat:weekly until:2027-03-15
// /event add title:Workshop date:2026-12-03 time:14:00 end:17:00   -> blocks off 2:00-5:00 PM
// /event edit id:3 end:none        -> back to the default length (1 hour)
// /event edit id:3 time:16:00 location:Library
// /event edit id:3 repeat:none     -> stop repeating
// /event delete id:3
// /event list
// /event who id:3   -> who RSVP'd going, maybe, or can't make it
// /event form                      -> pop-up form to add an event (issue #78)
// /event form repeat:weekly        -> form for a repeating event
// /event form id:3                 -> pop-up form to edit event 3, filled in with its details
export const eventCommand = {
  data: new SlashCommandBuilder()
    .setName("event")
    .setDescription("Calendar events")
    .addSubcommand((sub) =>
      sub
        .setName("add")
        .setDescription("Add an event to the calendar")
        .addStringOption((o) =>
          o.setName("title").setDescription("What the event is, e.g. Team meeting").setRequired(true)
        )
        .addStringOption((o) =>
          o.setName("date").setDescription("Date as YYYY-MM-DD, e.g. 2026-10-30").setRequired(true)
        )
        .addStringOption((o) =>
          o.setName("time").setDescription("Time as HH:MM (24-hour, Pacific), e.g. 15:00").setRequired(true)
        )
        .addStringOption((o) =>
          o.setName("end").setDescription("End time as HH:MM, same day (optional, default: 1 hour)")
        )
        .addStringOption((o) =>
          o.setName("location").setDescription("Where it happens, e.g. Room 204 (optional)")
        )
        .addStringOption((o) =>
          o.setName("description").setDescription("More details about the event (optional)")
        )
        .addStringOption((o) =>
          o
            .setName("repeat")
            .setDescription("Make it a repeating event (optional)")
            .addChoices(...repeatChoices)
        )
        .addStringOption((o) =>
          o.setName("until").setDescription("Last date it repeats, YYYY-MM-DD (optional, default: forever)")
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("edit")
        .setDescription("Change an event. Leave an option blank to keep it.")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Event ID, shown when the event was added").setRequired(true)
        )
        .addStringOption((o) => o.setName("title").setDescription("New title"))
        .addStringOption((o) => o.setName("date").setDescription("New date as YYYY-MM-DD"))
        .addStringOption((o) => o.setName("time").setDescription("New time as HH:MM (24-hour, Pacific)"))
        .addStringOption((o) =>
          o.setName("end").setDescription('New end time as HH:MM, or "none" for the default (1 hour)')
        )
        .addStringOption((o) => o.setName("location").setDescription("New location"))
        .addStringOption((o) => o.setName("description").setDescription("New description"))
        .addStringOption((o) =>
          o
            .setName("repeat")
            .setDescription("New repeat, or Don't repeat to make it a one-time event")
            .addChoices(...repeatChoices, { name: "Don't repeat", value: "none" })
        )
        .addStringOption((o) =>
          o.setName("until").setDescription('New last date, YYYY-MM-DD, or "none" to repeat forever')
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete")
        .setDescription("Delete an event (for a repeating event, every date of it)")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Event ID, shown when the event was added").setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("list").setDescription("Show upcoming events and their IDs")
    )
    .addSubcommand((sub) =>
      sub
        .setName("form")
        .setDescription("Add or edit an event with a pop-up form")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Event ID to edit (leave blank to add a new event)")
        )
        .addStringOption((o) =>
          o
            .setName("repeat")
            .setDescription("Make it repeat (optional), or Don't repeat when editing")
            .addChoices(...repeatChoices, { name: "Don't repeat", value: "none" })
        )
        .addStringOption((o) =>
          o.setName("until").setDescription('Last date it repeats, YYYY-MM-DD, or "none" (optional)')
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("who")
        .setDescription("See who's going to an event (RSVP by reacting ✅ 🤔 ❌)")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Event ID, shown by /event list").setRequired(true)
        )
    ),

  async execute(interaction) {
    switch (interaction.options.getSubcommand()) {
      case "add":
        return handleAdd(interaction);
      case "edit":
        return handleEdit(interaction);
      case "delete":
        return handleDelete(interaction);
      case "list":
        return handleList(interaction);
      case "who":
        return handleWho(interaction);
      case "form":
        return handleForm(interaction);
    }
  },
};

// /event add
async function handleAdd(interaction) {
  const title = interaction.options.getString("title").trim();
  const date = interaction.options.getString("date").trim();
  const time = cal.normalizeTime(interaction.options.getString("time").trim());
  const location = optionalText(interaction, "location");
  const description = optionalText(interaction, "description");
  const repeat = interaction.options.getString("repeat") ?? null;
  const until = optionalText(interaction, "until") ?? null;

  // Check the date and time are real
  if (!cal.isValidDate(date)) {
    return interaction.reply({
      content: `"${date}" is not a valid date. Use YYYY-MM-DD, e.g. 2026-10-30.`,
      ephemeral: true,
    });
  }
  if (!time) {
    return interaction.reply({
      content: "That is not a valid time. Use 24-hour HH:MM, e.g. 15:00.",
      ephemeral: true,
    });
  }
  // Times skipped when clocks spring forward don't exist (daylight saving)
  const skipped = cal.skippedTimeError(date, time);
  if (skipped) {
    return interaction.reply({ content: skipped, ephemeral: true });
  }

  // Check the end time is a real time after the start (issue #84)
  const endText = optionalText(interaction, "end");
  const endTime = endText === undefined ? null : cal.normalizeTime(endText);
  if (endText !== undefined && !endTime) {
    return interaction.reply({
      content: "That is not a valid end time. Use 24-hour HH:MM, e.g. 17:00.",
      ephemeral: true,
    });
  }
  const endError = endTimeError(time, endTime);
  if (endError) {
    return interaction.reply({ content: endError, ephemeral: true });
  }

  // Check the repeat settings make sense
  const repeatError = checkRepeat(date, repeat, until);
  if (repeatError) {
    return interaction.reply({ content: repeatError, ephemeral: true });
  }

  // Save the event, or first ask if it overlaps another one
  return addOrAskAboutConflicts(interaction, {
    guildId: interaction.guildId,
    title,
    date,
    time,
    endTime,
    location,
    description,
    repeat,
    until,
    createdBy: interaction.user.username,
    createdById: interaction.user.id,
  });
}

// ---------------------------------------------------------------------------
// Overlapping events (issue #84)
// ---------------------------------------------------------------------------

// Events waiting for "Add anyway" or "Cancel", by a random token saved in the
// buttons. Kept in memory only: after a restart the buttons just say expired.
const pendingEvents = new Map();
export const PENDING_MINUTES = 15;

// The buttons under an overlap warning.
function conflictButtons(token) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`eventconflict:add:${token}`)
      .setLabel("Add anyway")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`eventconflict:cancel:${token}`)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Secondary)
  );
}

// Saves a new event and posts "Event added!" if it overlaps nothing.
// Otherwise nothing is saved yet: only the creator sees a warning listing
// the overlapping events, with "Add anyway" and "Cancel" buttons.
async function addOrAskAboutConflicts(interaction, data) {
  const conflicts = findConflicts(data, getCalendarEvents(data.guildId));
  if (conflicts.length === 0) {
    const saved = addCalendarEvent(data);
    await interaction.reply({ content: addedMessage(saved), allowedMentions: { parse: [] } });
    await addRsvpReactions(interaction, saved);
    return;
  }

  // Forget warnings nobody answered
  const now = Date.now();
  for (const [token, pending] of pendingEvents) {
    if (pending.expires < now) pendingEvents.delete(token);
  }
  const token = randomUUID();
  pendingEvents.set(token, {
    data,
    userId: interaction.user.id,
    expires: now + PENDING_MINUTES * 60 * 1000,
  });

  return interaction.reply({
    content:
      `⚠️ **${data.title}** (${data.date}, ${timeRange(data)}) overlaps with:\n` +
      `${conflictLines(conflicts)}\nAdd it anyway?`,
    components: [conflictButtons(token)],
    ephemeral: true,
    allowedMentions: { parse: [] },
  });
}

// Runs when someone presses "Add anyway" or "Cancel" under an overlap warning.
export async function handleEventConflictButton(interaction) {
  const [, action, token] = String(interaction.customId).split(":");
  const pending = pendingEvents.get(token);

  if (!pending || pending.expires < Date.now()) {
    pendingEvents.delete(token);
    return interaction.update({
      content: "⌛ This warning expired, so nothing was saved. Add the event again.",
      components: [],
    });
  }
  if (pending.userId !== interaction.user.id) {
    return interaction.reply({
      content: "Only the person adding this event can answer.",
      ephemeral: true,
    });
  }
  pendingEvents.delete(token);

  if (action !== "add") {
    return interaction.update({
      content: `❌ Cancelled. **${pending.data.title}** was not added.`,
      components: [],
      allowedMentions: { parse: [] },
    });
  }

  const saved = addCalendarEvent(pending.data);
  await interaction.update({
    content: `✅ Added **${saved.title}** even though it overlaps.`,
    components: [],
    allowedMentions: { parse: [] },
  });
  // Post "Event added!" for everyone, like a normal /event add
  const message = await interaction.followUp({
    content: addedMessage(saved),
    allowedMentions: { parse: [] },
  });
  await addRsvpReactions(interaction, saved, message);
}

// A warning line for /event edit and the edit form when the changed event
// now overlaps others, or "" when it doesn't.
function overlapWarning(event) {
  const conflicts = findConflicts(event, getCalendarEvents(event.guildId), { ignoreId: event.id });
  return conflicts.length === 0
    ? ""
    : `\n⚠️ **Heads up:** this event now overlaps with:\n${conflictLines(conflicts)}`;
}

// The "Event added!" message
function addedMessage(event) {
  return `📅 **Event added!**\n${eventDetails(event)}\n${RSVP_HINT}`;
}

// React to the "Event added!" message with ✅ 🤔 ❌ and remember which
// message it was, so reactions on it count as RSVPs for this event.
// Pass the message when it isn't the interaction's own reply (a follow-up).
async function addRsvpReactions(interaction, event, sentMessage) {
  if (!sentMessage && typeof interaction.fetchReply !== "function") return;
  try {
    const message = sentMessage ?? (await interaction.fetchReply());
    if (!message || typeof message.react !== "function") return;
    updateCalendarEvent(event.id, { messageId: message.id, channelId: message.channelId });
    for (const emoji of Object.keys(RSVP_EMOJIS)) {
      await message.react(emoji);
    }
  } catch (error) {
    // e.g. the bot is missing the Add Reactions permission in this channel
    console.error("Could not add RSVP reactions:", error);
  }
}

// /event edit
async function handleEdit(interaction) {
  const id = interaction.options.getInteger("id");
  const event = getCalendarEventById(id, interaction.guildId);
  if (!event) {
    return interaction.reply({ content: `There is no event with ID ${id}.`, ephemeral: true });
  }
  if (!canChangeEvent(event, interaction)) {
    return interaction.reply(noPermissionReply("edit", "event"));
  }

  const changes = {};

  const title = optionalText(interaction, "title");
  if (title !== undefined) changes.title = title;

  const date = optionalText(interaction, "date");
  if (date !== undefined) {
    if (!cal.isValidDate(date)) {
      return interaction.reply({
        content: `"${date}" is not a valid date. Use YYYY-MM-DD, e.g. 2026-10-30.`,
        ephemeral: true,
      });
    }
    changes.date = date;
  }

  const timeText = optionalText(interaction, "time");
  if (timeText !== undefined) {
    const time = cal.normalizeTime(timeText);
    if (!time) {
      return interaction.reply({
        content: "That is not a valid time. Use 24-hour HH:MM, e.g. 15:00.",
        ephemeral: true,
      });
    }
    changes.time = time;
  }

  // The new date and time together must exist (daylight saving)
  if (changes.date !== undefined || changes.time !== undefined) {
    const skipped = cal.skippedTimeError(changes.date ?? event.date, changes.time ?? event.time);
    if (skipped) {
      return interaction.reply({ content: skipped, ephemeral: true });
    }
  }

  // End time: "none" goes back to the default length (issue #84)
  const endText = optionalText(interaction, "end");
  if (endText !== undefined) {
    if (endText.toLowerCase() === "none") {
      changes.endTime = null;
    } else {
      const endTime = cal.normalizeTime(endText);
      if (!endTime) {
        return interaction.reply({
          content: "That is not a valid end time. Use 24-hour HH:MM, e.g. 17:00.",
          ephemeral: true,
        });
      }
      changes.endTime = endTime;
    }
  }
  if (changes.time !== undefined || changes.endTime !== undefined) {
    const endError = endTimeError(
      changes.time ?? event.time,
      changes.endTime !== undefined ? changes.endTime : event.endTime ?? null
    );
    if (endError) {
      return interaction.reply({ content: endError, ephemeral: true });
    }
  }

  // Repeat settings: "none" turns repeating off (repeat) or repeats forever (until)
  const repeatText = interaction.options.getString("repeat");
  if (repeatText) changes.repeat = repeatText === "none" ? null : repeatText;
  const untilText = optionalText(interaction, "until");
  if (untilText !== undefined) {
    changes.until = untilText.toLowerCase() === "none" ? null : untilText;
  }
  // A one-time event has no "until"
  if (changes.repeat === null) changes.until = null;

  if (changes.repeat !== undefined || changes.until !== undefined || changes.date !== undefined) {
    const repeatError = checkRepeat(
      changes.date ?? event.date,
      changes.repeat !== undefined ? changes.repeat : event.repeat ?? null,
      changes.until !== undefined ? changes.until : event.until ?? null
    );
    if (repeatError) {
      return interaction.reply({ content: repeatError, ephemeral: true });
    }
  }

  // TODO: decide how a user clears location/description (e.g. typing "none").
  changes.location = optionalText(interaction, "location");
  changes.description = optionalText(interaction, "description");

  // Turning repeat off also clears until, but only list what the user asked to change
  const changedFields = Object.keys(changes)
    .filter((key) => changes[key] !== undefined && !(key === "until" && untilText === undefined))
    .map((key) => (key === "endTime" ? "end" : key));
  if (changedFields.length === 0) {
    return interaction.reply({
      content: "Nothing to change. Fill in at least one option besides the ID.",
      ephemeral: true,
    });
  }

  const updated = updateCalendarEvent(id, changes);
  // The edit is saved either way; a new overlap only adds a warning (issue #84)
  return interaction.reply({
    content:
      `✏️ **Event updated!** Changed: ${changedFields.join(", ")}\n${eventDetails(updated)}` +
      overlapWarning(updated),
    allowedMentions: { parse: [] },
  });
}

// /event delete
async function handleDelete(interaction) {
  const id = interaction.options.getInteger("id");
  const event = getCalendarEventById(id, interaction.guildId);
  if (!event) {
    return interaction.reply({ content: `There is no event with ID ${id}.`, ephemeral: true });
  }
  if (!canChangeEvent(event, interaction)) {
    return interaction.reply(noPermissionReply("delete", "event"));
  }

  const removed = deleteCalendarEvent(id);
  // Its reminders must never fire, not even for a later event (issue #41).
  const cancelled = skipRemindersFor("event", removed.id);
  const note =
    cancelled > 0 ? `\n${cancelled} reminder${cancelled === 1 ? "" : "s"} for it cancelled.` : "";
  const series = removed.repeat ? " (every date of this repeating event)" : "";
  return interaction.reply(`🗑️ **Event deleted:** ${removed.title} (ID ${removed.id})${series}${note}`);
}

// /event list
// Shows up to 15 upcoming events, soonest first, so nobody has to remember IDs.
async function handleList(interaction) {
  // A repeating event is listed once, at the next date it happens.
  const todayStr = cal.today();
  const upcoming = cal.upcomingEvents(
    getCalendarEvents(interaction.guildId)
      .map((e) => ({ ...e, date: nextOccurrence(e, todayStr) }))
      .filter((e) => e.date !== null)
  );
  if (upcoming.length === 0) {
    return interaction.reply("📭 No upcoming events. Add one with /event add.");
  }
  const lines = upcoming.slice(0, 15).map((e) => {
    const day = cal.toDate(e.date).toFormat("ccc, LLL d");
    const repeats = e.repeat ? ` · 🔁 ${repeatLabel(e)}` : "";
    return `**ID ${e.id}** · ${day} · ${timeRange(e)} · ${e.title}${repeats}`;
  });
  const more = upcoming.length > 15 ? `\n…and ${upcoming.length - 15} more` : "";
  return interaction.reply(`📅 **Upcoming events**\n${lines.join("\n")}${more}`);
}

// /event who
// Lists who reacted ✅ 🤔 or ❌ on the event's "Event added!" message.
async function handleWho(interaction) {
  const id = interaction.options.getInteger("id");
  const event = getCalendarEventById(id, interaction.guildId);
  if (!event) {
    return interaction.reply({ content: `There is no event with ID ${id}.`, ephemeral: true });
  }

  const lists = rsvpLists(event);
  const lines = Object.entries(RSVP_LABELS).map(([answer, label]) => {
    const people = lists[answer].map((userId) => `<@${userId}>`).join(", ");
    return `**${label} (${lists[answer].length}):** ${people || "nobody yet"}`;
  });
  const hint = event.messageId
    ? ""
    : "\n_This event was added before RSVPs existed, so there's no message to react to._";

  return interaction.reply({
    content: `🙋 **Who's coming to ${event.title}** (ID ${event.id})\n${lines.join("\n")}${hint}`,
    allowedMentions: { parse: [] }, // show names without pinging anyone
  });
}

// The text of an optional string option, trimmed. undefined if left blank.
function optionalText(interaction, name) {
  const text = interaction.options.getString(name)?.trim();
  return text ? text : undefined;
}

// The lines shown after an event is added or edited
function eventDetails(event) {
  const lines = [
    `**Title:** ${event.title}`,
    `**Date:** ${event.date}`,
    `**Time:** ${timeRange(event)}${event.endTime ? "" : " (default 1 hour)"}`,
  ];
  if (event.repeat) lines.push(`**Repeats:** ${repeatLabel(event)}`);
  if (event.location) lines.push(`**Location:** ${event.location}`);
  const counts = rsvpCounts(event);
  if (counts) lines.push(`**RSVPs:** ${counts}`);
  if (event.description) lines.push(`**Description:** ${event.description}`);
  lines.push(`**Event ID:** ${event.id}`);
  return lines.join("\n");
}

// A message saying what's wrong with the repeat settings, or null if they're fine.
// repeat and until are null when not set.
function checkRepeat(date, repeat, until) {
  if (repeat && !REPEAT_OPTIONS[repeat]) {
    return `"${repeat}" is not a repeat option.`;
  }
  if (until === null) return null;
  if (!repeat) {
    return "Pick how often it repeats (repeat option) to use an until date.";
  }
  if (!cal.isValidDate(until)) {
    return `"${until}" is not a valid until date. Use YYYY-MM-DD, e.g. 2027-03-15.`;
  }
  if (until < date) {
    return `The until date (${until}) can't be before the event's first date (${date}).`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// /event form: add or edit an event through a pop-up form (issue #78)
// ---------------------------------------------------------------------------

// The longest text each form box accepts, so the bot's reply stays well
// under Discord's 2,000-character limit.
export const FORM_LIMITS = { title: 100, date: 10, time: 5, location: 100, description: 1000 };

// The id saved on the form, for example "eventform:new:weekly:2027-03-15"
// or "eventform:3:-:-". A form has room for only 5 text boxes, so the repeat
// choice from the slash command travels in this id instead of a 6th box.
export function eventFormId(eventId, repeat, until) {
  return `eventform:${eventId ?? "new"}:${repeat ?? "-"}:${until ?? "-"}`;
}

// Reads a form id back into its parts, or returns null if it isn't one.
export function parseEventFormId(customId) {
  const parts = String(customId).split(":");
  if (parts.length !== 4 || parts[0] !== "eventform") return null;
  const id = parts[1] === "new" ? null : Number(parts[1]);
  if (id !== null && !Number.isInteger(id)) return null;
  return {
    eventId: id,
    repeat: parts[2] === "-" ? null : parts[2],
    until: parts[3] === "-" ? null : parts[3],
  };
}

// The pop-up form. With an event, every box starts filled in with its details.
export function buildEventForm(event, { repeat = null, until = null } = {}) {
  const box = (id, label, style, required, placeholder, value) => {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(FORM_LIMITS[id])
      .setPlaceholder(placeholder);
    if (value) input.setValue(String(value));
    return new ActionRowBuilder().addComponents(input);
  };

  return new ModalBuilder()
    .setCustomId(eventFormId(event?.id, repeat, until))
    .setTitle(event ? `Edit event ${event.id}` : "New event")
    .addComponents(
      box("title", "Title", TextInputStyle.Short, true, "Team meeting", event?.title),
      box("date", "Date (YYYY-MM-DD)", TextInputStyle.Short, true, "2026-12-10", event?.date),
      box("time", "Time (24-hour HH:MM, Pacific)", TextInputStyle.Short, true, "15:00", event?.time),
      box("location", "Location (optional)", TextInputStyle.Short, false, "Library", event?.location),
      box(
        "description",
        "Description (optional)",
        TextInputStyle.Paragraph,
        false,
        "Sprint review",
        event?.description
      )
    );
}

// /event form
// Opens the form. When editing, it first checks the event exists and that
// this user is allowed to change it, so nobody fills out a form for nothing.
async function handleForm(interaction) {
  const id = interaction.options.getInteger("id");
  const repeat = interaction.options.getString("repeat") ?? null;
  const until = optionalText(interaction, "until") ?? null;

  if (until && until.toLowerCase() !== "none" && !cal.isValidDate(until)) {
    return interaction.reply({
      content: `"${until}" is not a valid until date. Use YYYY-MM-DD, e.g. 2027-03-15.`,
      ephemeral: true,
    });
  }

  let event = null;
  if (id !== null) {
    event = getCalendarEventById(id, interaction.guildId);
    if (!event) {
      return interaction.reply({ content: `There is no event with ID ${id}.`, ephemeral: true });
    }
    if (!canChangeEvent(event, interaction)) {
      return interaction.reply(noPermissionReply("edit", "event"));
    }
  }

  return interaction.showModal(
    buildEventForm(event, { repeat, until: until ? until.toLowerCase() : null })
  );
}

// Reads and checks what the user typed into the form.
// Returns { error } with a message, or { values } with the cleaned-up values.
export function readEventForm(fields) {
  const text = (id) => (fields.getTextInputValue(id) ?? "").trim();
  const title = text("title");
  const date = text("date");
  const timeText = text("time");

  if (!title) return { error: "The event needs a title." };
  if (!cal.isValidDate(date)) {
    return { error: `"${date}" is not a valid date. Use YYYY-MM-DD, e.g. 2026-10-30.` };
  }
  const time = cal.normalizeTime(timeText);
  if (!time) return { error: "That is not a valid time. Use 24-hour HH:MM, e.g. 15:00." };
  const skipped = cal.skippedTimeError(date, time);
  if (skipped) return { error: skipped };

  return {
    values: {
      title,
      date,
      time,
      location: text("location") || null,
      description: text("description") || null,
    },
  };
}

// Runs when someone presses Submit on the event form.
export async function handleEventFormSubmit(interaction) {
  const form = parseEventFormId(interaction.customId);
  if (!form) return;

  const privately = (content) => interaction.reply({ content, ephemeral: true });
  const { error, values } = readEventForm(interaction.fields);
  if (error) return privately(`${error}\nNothing was saved. Run /event form again to try again.`);

  // "none" means: stop repeating (repeat) or repeat forever (until)
  const repeatChoice = form.repeat === "none" ? null : form.repeat;
  const untilChoice = form.until === "none" ? null : form.until;

  // Adding a new event
  if (form.eventId === null) {
    const repeatError = checkRepeat(values.date, repeatChoice, repeatChoice ? untilChoice : null);
    if (repeatError) return privately(repeatError);

    // The form has no room for an end time, so it lasts the default hour
    return addOrAskAboutConflicts(interaction, {
      guildId: interaction.guildId,
      ...values,
      endTime: null,
      repeat: repeatChoice,
      until: repeatChoice ? untilChoice : null,
      createdBy: interaction.user.username,
      createdById: interaction.user.id,
    });
  }

  // Editing an event: check again, in case it was deleted while the form was open
  const event = getCalendarEventById(form.eventId, interaction.guildId);
  if (!event) return privately(`There is no event with ID ${form.eventId}.`);
  if (!canChangeEvent(event, interaction)) {
    return interaction.reply(noPermissionReply("edit", "event"));
  }

  const changes = { ...values };
  // A saved end time that is no longer after the new start goes back to the default
  if (event.endTime && endTimeError(values.time, event.endTime)) changes.endTime = null;
  if (form.repeat !== null) changes.repeat = repeatChoice;
  if (form.until !== null) changes.until = untilChoice;
  const finalRepeat = changes.repeat !== undefined ? changes.repeat : event.repeat ?? null;
  if (finalRepeat === null) changes.until = null;
  const finalUntil = changes.until !== undefined ? changes.until : event.until ?? null;

  const repeatError = checkRepeat(values.date, finalRepeat, finalUntil);
  if (repeatError) return privately(repeatError);

  // Only list the boxes the user actually changed. Clearing the location or
  // description box removes it.
  const changedFields = Object.keys(changes).filter(
    (key) => (changes[key] ?? null) !== (event[key] ?? null)
  );
  if (changedFields.length === 0) {
    return privately("Nothing changed, so the event was left as it was.");
  }

  const updated = updateCalendarEvent(event.id, changes);
  return interaction.reply({
    content:
      `✏️ **Event updated!** Changed: ${changedFields.join(", ")}\n${eventDetails(updated)}` +
      overlapWarning(updated),
    allowedMentions: { parse: [] },
  });
}
