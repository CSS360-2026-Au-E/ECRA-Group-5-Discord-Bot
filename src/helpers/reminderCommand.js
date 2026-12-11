import { SlashCommandBuilder } from "discord.js";
import * as cal from "./calendar";
import { getTasks } from "./taskStore";
import { getCalendarEvents } from "./calendarStore";
import { DateTime } from "luxon";
import { addReminder, deleteReminder, getReminders } from "../reminders/reminderStore";
import { paginate, pageButtons, pageFooter } from "./pagination";

export const reminderCommand = {
  data: new SlashCommandBuilder()
    .setName("reminder")
    .setDescription("Create reminders for tasks and events")
    .addSubcommand((sub) =>
      sub
        .setName("add")
        .setDescription("Add a reminder for a task or event")
        .addStringOption((o) =>
          o
            .setName("type")
            .setDescription("What the reminder is for")
            .setRequired(true)
            .addChoices(
              { name: "Task", value: "task" },
              { name: "Event", value: "event" }
            )
        )
        .addIntegerOption((o) =>
          o
            .setName("item_id")
            .setDescription("The ID of the existing task or event")
            .setRequired(true)
            .setMinValue(1)
        )
        .addStringOption((o) =>
          o
            .setName("date")
            .setDescription("Reminder date, YYYY-MM-DD")
            .setRequired(true)
        )
        .addStringOption((o) =>
          o
            .setName("time")
            .setDescription("Reminder time, 24-hour Pacific time, HH:MM")
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName("list").setDescription("Show your pending reminders and their IDs")
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete")
        .setDescription("Cancel one of your reminders")
        .addIntegerOption((o) =>
          o
            .setName("id")
            .setDescription("Reminder ID, shown by /reminder add and /reminder list")
            .setRequired(true)
            .setMinValue(1)
        )
    ),

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === "list") return handleList(interaction);
    if (subcommand === "delete") return handleDelete(interaction);
    if (subcommand !== "add") return;

    const type = interaction.options.getString("type");
    const itemId = interaction.options.getInteger("item_id");
    const date = interaction.options.getString("date").trim();
    const time = cal.normalizeTime(
      interaction.options.getString("time").trim()
    );

    if (!cal.isValidDate(date)) {
      return interaction.reply({
        content: "Use a valid date in YYYY-MM-DD format.",
        ephemeral: true,
      });
    }

    if (!time) {
      return interaction.reply({
        content: "Use a valid time in 24-hour HH:MM format, Pacific time.",
        ephemeral: true,
      });
    }

    // Only look at this server's tasks/events.
    const items =
      type === "task" ? getTasks(interaction.guildId) : getCalendarEvents(interaction.guildId);
    const item = items.find((entry) => entry.id === itemId);

    if (!item) {
      return interaction.reply({
        content: `I couldn't find ${type} ID ${itemId}.`,
        ephemeral: true,
      });
    }

    if (type === "task" && item.done) {
      return interaction.reply({
        content: "You can't create a reminder for a completed task.",
        ephemeral: true,
      });
    }

    // Times skipped when clocks spring forward don't exist (daylight saving)
    const skipped = cal.skippedTimeError(date, time);
    if (skipped) {
      return interaction.reply({ content: skipped, ephemeral: true });
    }

    const remindAt = cal.atTime(date, time);

    if (remindAt <= cal.now()) {
      return interaction.reply({
        content: "The reminder date and time must be in the future.",
        ephemeral: true,
      });
    }

    const reminder = addReminder({
      guildId: interaction.guildId,
      type,
      itemId,
      title: item.title,
      remindAt: remindAt.toISO(),
      createdBy: interaction.user.id,
    });

    return interaction.reply(
      `⏰ **Reminder created!**\n` +
        `**For:** ${item.title} (${type} ID ${itemId})\n` +
        `**When:** ${cal.formatTime(remindAt)}\n` +
        `**Reminder ID:** ${reminder.id}\n` +
        `I'll notify you when it's due.`
    );
  },
};

// The reminders one user still has waiting in one server, soonest first
// (issue #63). Sent and skipped reminders are left out.
export function pendingRemindersFor(reminders, userId, guildId) {
  return reminders
    .filter((r) => !r.sent && r.createdBy === userId && r.guildId === guildId)
    .sort((a, b) => new Date(a.remindAt) - new Date(b.remindAt));
}

// /reminder list
// Only the person who ran it sees the reply, since reminders are personal.
// Long lists are split into pages with Previous and Next buttons (issue #77).
async function handleList(interaction) {
  return interaction.reply({
    ...reminderListPage(interaction.guildId, interaction.user.id, 1),
    ephemeral: true,
  });
}

// One page of a user's pending reminders, soonest first, with its page buttons.
export function reminderListPage(guildId, userId, page) {
  const pending = pendingRemindersFor(getReminders(), userId, guildId);
  if (pending.length === 0) {
    return {
      content: "📭 You have no pending reminders. Add one with /reminder add.",
      components: [],
    };
  }

  const shown = paginate(pending, page);
  const lines = shown.items.map((r) => {
    const when = cal.formatTime(DateTime.fromISO(r.remindAt));
    return `**ID ${r.id}** · ${when} · ${r.type} ${r.itemId}: ${r.title}`;
  });
  return {
    content:
      `⏰ **Your pending reminders**\n${lines.join("\n")}\n` +
      pageFooter(shown.page, shown.totalPages, pending.length),
    components: pageButtons("reminder", shown.page, shown.totalPages, userId),
  };
}

// /reminder delete
// Cancels a reminder before it is sent. Only the person who created it can,
// since reminders are private DMs (issue #64).
async function handleDelete(interaction) {
  const id = interaction.options.getInteger("id");
  const reminder = getReminders().find((r) => r.id === id && r.guildId === interaction.guildId);
  const privately = (content) => interaction.reply({ content, ephemeral: true });

  if (!reminder) return privately(`I couldn't find reminder ID ${id}.`);
  if (reminder.createdBy !== interaction.user.id) {
    return privately("🚫 You can only cancel your own reminders.");
  }
  if (reminder.skipped) return privately("That reminder was already cancelled.");
  if (reminder.sent) return privately("That reminder was already sent.");

  deleteReminder(id);
  return privately(`🗑️ Reminder cancelled: ${reminder.title} (reminder ID ${id})`);
}
