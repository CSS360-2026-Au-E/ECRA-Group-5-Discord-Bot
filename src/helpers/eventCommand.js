import { SlashCommandBuilder } from "discord.js";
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

// The repeat choices for /event add, and for /event edit (which can also stop repeating)
const repeatChoices = Object.entries(REPEAT_OPTIONS).map(([value, name]) => ({ name, value }));

// /event add title:Team meeting date:2026-10-30 time:15:00 location:Room 204 description:Sprint planning
// /event add title:Standup date:2026-12-01 time:09:00 repeat:weekly until:2027-03-15
// /event edit id:3 time:16:00 location:Library
// /event edit id:3 repeat:none     -> stop repeating
// /event delete id:3
// /event list
// /event who id:3   -> who RSVP'd going, maybe, or can't make it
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

  // Check the repeat settings make sense
  const repeatError = checkRepeat(date, repeat, until);
  if (repeatError) {
    return interaction.reply({ content: repeatError, ephemeral: true });
  }

  // Save the event
  const saved = addCalendarEvent({
    guildId: interaction.guildId,
    title,
    date,
    time,
    location,
    description,
    repeat,
    until,
    createdBy: interaction.user.username,
    createdById: interaction.user.id,
  });

  // Confirm it was added, then react ✅ 🤔 ❌ so people can RSVP
  await interaction.reply(`📅 **Event added!**\n${eventDetails(saved)}\n${RSVP_HINT}`);
  await addRsvpReactions(interaction, saved);
}

// React to the "Event added!" message with ✅ 🤔 ❌ and remember which
// message it was, so reactions on it count as RSVPs for this event.
async function addRsvpReactions(interaction, event) {
  if (typeof interaction.fetchReply !== "function") return;
  try {
    const message = await interaction.fetchReply();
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
  const changedFields = Object.keys(changes).filter(
    (key) => changes[key] !== undefined && !(key === "until" && untilText === undefined)
  );
  if (changedFields.length === 0) {
    return interaction.reply({
      content: "Nothing to change. Fill in at least one option besides the ID.",
      ephemeral: true,
    });
  }

  const updated = updateCalendarEvent(id, changes);
  return interaction.reply(
    `✏️ **Event updated!** Changed: ${changedFields.join(", ")}\n${eventDetails(updated)}`
  );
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
    return `**ID ${e.id}** · ${day} at ${e.time} · ${e.title}${repeats}`;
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
    `**Time:** ${event.time}`,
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
