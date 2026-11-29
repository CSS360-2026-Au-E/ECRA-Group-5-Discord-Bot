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

// /event add title:Team meeting date:2026-10-30 time:15:00 location:Room 204 description:Sprint planning
// /event edit id:3 time:16:00 location:Library
// /event delete id:3
// /event list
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
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete")
        .setDescription("Delete a past or upcoming event")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Event ID, shown when the event was added").setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("list").setDescription("Show upcoming events and their IDs")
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

  // Save the event
  const saved = addCalendarEvent({
    guildId: interaction.guildId,
    title,
    date,
    time,
    location,
    description,
    createdBy: interaction.user.username,
    createdById: interaction.user.id,
  });

  // Confirm it was added
  return interaction.reply(`📅 **Event added!**\n${eventDetails(saved)}`);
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

  // TODO: decide how a user clears location/description (e.g. typing "none").
  changes.location = optionalText(interaction, "location");
  changes.description = optionalText(interaction, "description");

  const changedFields = Object.keys(changes).filter((key) => changes[key] !== undefined);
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
  return interaction.reply(`🗑️ **Event deleted:** ${removed.title} (ID ${removed.id})${note}`);
}

// /event list
// Shows up to 15 upcoming events, soonest first, so nobody has to remember IDs.
async function handleList(interaction) {
  const upcoming = cal.upcomingEvents(getCalendarEvents(interaction.guildId));
  if (upcoming.length === 0) {
    return interaction.reply("📭 No upcoming events. Add one with /event add.");
  }
  const lines = upcoming.slice(0, 15).map((e) => {
    const day = cal.toDate(e.date).toFormat("ccc, LLL d");
    return `**ID ${e.id}** · ${day} at ${e.time} · ${e.title}`;
  });
  const more = upcoming.length > 15 ? `\n…and ${upcoming.length - 15} more` : "";
  return interaction.reply(`📅 **Upcoming events**\n${lines.join("\n")}${more}`);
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
  if (event.location) lines.push(`**Location:** ${event.location}`);
  if (event.description) lines.push(`**Description:** ${event.description}`);
  lines.push(`**Event ID:** ${event.id}`);
  return lines.join("\n");
}
