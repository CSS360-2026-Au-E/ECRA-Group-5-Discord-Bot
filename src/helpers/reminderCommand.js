
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  SlashCommandBuilder,
} from "discord.js";
import * as cal from "./calendar";
import { getTasks } from "./taskStore";
import { getCalendarEvents } from "./calendarStore";
import { DateTime } from "luxon";
import {
  addReminder,
  deleteReminder,
  getReminders,
} from "../reminders/reminderStore";
import { paginate, pageButtons, pageFooter } from "./pagination";

function getAvailableItems(type, guildId) {
  return type === "task"
    ? getTasks(guildId).filter((task) => !task.done)
    : getCalendarEvents(guildId);
}

function buildReminderComponents(type, userId, guildId) {
  const items = getAvailableItems(type, guildId);
  const components = [];

  if (items.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`reminder_item:${type}:${userId}`)
      .setPlaceholder(`Choose ${type === "event" ? "an" : "a"} ${type}`)
      .addOptions(
        items.slice(0, 25).map((item) => ({
          label: item.title.slice(0, 100),
          description: `${type === "task" ? "Task" : "Event"} ID ${item.id}`,
          value: String(item.id),
        }))
      );

    components.push(new ActionRowBuilder().addComponents(select));
  }

  const enterIdButton = new ButtonBuilder()
    .setCustomId(`reminder_enter_id:${type}:${userId}`)
    .setLabel("Enter ID")
    .setStyle(ButtonStyle.Secondary);

  components.push(new ActionRowBuilder().addComponents(enterIdButton));

  return components;
}

function buildIdModal(type, userId) {
  const modal = new ModalBuilder()
    .setCustomId(`reminder_id_modal:${type}:${userId}`)
    .setTitle("Create a reminder");

  const idInput = new TextInputBuilder()
    .setCustomId("reminder_item_id")
    .setLabel(`${type === "task" ? "Task" : "Event"} ID`)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("Enter the item ID")
    .setRequired(true);

  const dateInput = new TextInputBuilder()
    .setCustomId("reminder_date")
    .setLabel("Reminder date (YYYY-MM-DD)")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("2026-12-20")
    .setRequired(true);

  const timeInput = new TextInputBuilder()
    .setCustomId("reminder_time")
    .setLabel("Reminder time (24-hour Pacific time)")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("09:00")
    .setRequired(true);

  modal.addComponents(
    new ActionRowBuilder().addComponents(idInput),
    new ActionRowBuilder().addComponents(dateInput),
    new ActionRowBuilder().addComponents(timeInput)
  );

  return modal;
}

function buildDateTimeModal(type, itemId, userId) {
  const modal = new ModalBuilder()
    .setCustomId(`reminder_modal:${type}:${itemId}:${userId}`)
    .setTitle("Create a reminder");

  const dateInput = new TextInputBuilder()
    .setCustomId("reminder_date")
    .setLabel("Reminder date (YYYY-MM-DD)")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("2026-12-20")
    .setRequired(true);

  const timeInput = new TextInputBuilder()
    .setCustomId("reminder_time")
    .setLabel("Reminder time (24-hour Pacific time)")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("09:00")
    .setRequired(true);

  modal.addComponents(
    new ActionRowBuilder().addComponents(dateInput),
    new ActionRowBuilder().addComponents(timeInput)
  );

  return modal;
}

// Update the original ephemeral selection message after a modal submission.
async function updateReminderMessage(interaction, type, content, components = []) {
  if (typeof interaction.update === "function" && interaction.message) {
    return interaction.update({ content, components });
  }

  // Fallback for interactions without an accessible source message.
  return interaction.reply({ content, ephemeral: true });
}

async function showReminderError(interaction, type, message) {
  return updateReminderMessage(
    interaction,
    type,
    `⚠️ ${message}\n\nYou can try again below.`,
    buildReminderComponents(type, interaction.user.id, interaction.guildId)
  );
}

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
    )
    .addSubcommand((sub) =>
      sub
        .setName("list")
        .setDescription("Show your pending reminders and their IDs")
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete")
        .setDescription("Cancel one of your reminders")
    ),

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "list") return handleList(interaction);
    if (subcommand === "delete") return handleDelete(interaction);
    if (subcommand !== "add") return;

    const type = interaction.options.getString("type");
    const items = getAvailableItems(type, interaction.guildId);

    const description =
      items.length === 0
        ? `No available ${type}s were found. You can still enter an ID.`
        : `Choose ${type === "event" ? "an" : "a"} ${type} from the dropdown, or enter its ID.`;

    return interaction.reply({
      content: description,
      components: buildReminderComponents(
        type,
        interaction.user.id,
        interaction.guildId
      ),
      ephemeral: true,
    });
  },
};

// Opens the ID/date/time form from the Enter ID button.
export async function handleReminderEnterId(interaction) {
  const [, type, userId] = interaction.customId.split(":");

  if (userId !== interaction.user.id) {
    return interaction.reply({
      content: "This reminder menu belongs to another user.",
      ephemeral: true,
    });
  }

  if (type !== "task" && type !== "event") return;

  return interaction.showModal(buildIdModal(type, interaction.user.id));
}

// Opens the date/time form after a dropdown selection.
export async function handleReminderItemSelect(interaction) {
  const [, type, userId] = interaction.customId.split(":");

  if (userId !== interaction.user.id) {
    return interaction.reply({
      content: "This reminder menu belongs to another user.",
      ephemeral: true,
    });
  }

  if (type !== "task" && type !== "event") return;

  const itemId = Number(interaction.values[0]);
  const items = getAvailableItems(type, interaction.guildId);
  const item = items.find((entry) => entry.id === itemId);

  if (!item) {
    return interaction.update({
      content: `That ${type} is no longer available. Please choose another.`,
      components: buildReminderComponents(
        type,
        interaction.user.id,
        interaction.guildId
      ),
    });
  }

  return interaction.showModal(
    buildDateTimeModal(type, itemId, interaction.user.id)
  );
}

// Handles reminder creation when the user enters an ID.
export async function handleReminderIdModalSubmit(interaction) {
  const [, type, userId] = interaction.customId.split(":");

  if (userId !== interaction.user.id) {
    return interaction.reply({
      content: "This reminder form belongs to another user.",
      ephemeral: true,
    });
  }

  if (type !== "task" && type !== "event") return;

  const itemIdRaw = interaction.fields
    .getTextInputValue("reminder_item_id")
    .trim();

  if (!/^\d+$/.test(itemIdRaw)) {
    return showReminderError(interaction, type, "Enter a valid numeric ID.");
  }

  return createReminderFromInputs(interaction, type, Number(itemIdRaw));
}

// Handles the date/time form after a dropdown selection.
export async function handleReminderModalSubmit(interaction) {
  const [, type, itemIdRaw, userId] = interaction.customId.split(":");

  if (userId !== interaction.user.id) {
    return interaction.reply({
      content: "This reminder form belongs to another user.",
      ephemeral: true,
    });
  }

  if (type !== "task" && type !== "event") return;

  const itemId = Number(itemIdRaw);

  if (!Number.isSafeInteger(itemId) || itemId < 1) {
    return showReminderError(interaction, type, "Invalid item selection.");
  }

  return createReminderFromInputs(interaction, type, itemId);
}

// Validates the item and date/time before creating the reminder.
async function createReminderFromInputs(interaction, type, itemId) {
  if (!Number.isSafeInteger(itemId) || itemId < 1) {
    return showReminderError(interaction, type, "Enter a valid item ID.");
  }

  const items = getAvailableItems(type, interaction.guildId);
  const item = items.find((entry) => entry.id === itemId);

  if (!item) {
    return showReminderError(
      interaction,
      type,
      `I couldn't find ${type} ID ${itemId} in this server.`
    );
  }

  const date = interaction.fields
    .getTextInputValue("reminder_date")
    .trim();

  const time = cal.normalizeTime(
    interaction.fields.getTextInputValue("reminder_time").trim()
  );

  if (!cal.isValidDate(date)) {
    return showReminderError(
      interaction,
      type,
      "Use a valid date in YYYY-MM-DD format."
    );
  }

  if (!time) {
    return showReminderError(
      interaction,
      type,
      "Use a valid time in 24-hour HH:MM format, Pacific time. For example, 09:30."
    );
  }

  const skipped = cal.skippedTimeError(date, time);

  if (skipped) {
    return showReminderError(interaction, type, skipped);
  }

  const remindAt = cal.atTime(date, time);

  if (remindAt <= cal.now()) {
    return showReminderError(
      interaction,
      type,
      "The reminder date and time must be in the future."
    );
  }

  const reminder = addReminder({
    guildId: interaction.guildId,
    type,
    itemId,
    title: item.title,
    remindAt: remindAt.toISO(),
    createdBy: interaction.user.id,
  });

  return updateReminderMessage(
    interaction,
    type,
    `⏰ **Reminder created!**\n` +
      `**For:** ${item.title} (${type} ID ${itemId})\n` +
      `**When:** ${cal.formatTime(remindAt)}\n` +
      `**Reminder ID:** ${reminder.id}\n` +
      `I'll notify you when it's due.`
  );
}

// The reminders one user still has waiting in one server, soonest first.
export function pendingRemindersFor(reminders, userId, guildId) {
  return reminders
    .filter(
      (r) =>
        !r.sent &&
        r.createdBy === userId &&
        r.guildId === guildId
    )
    .sort(
      (a, b) =>
        new Date(a.remindAt) - new Date(b.remindAt)
    );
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
async function handleDelete(interaction) {
  const reminders = getReminders().filter(
    (r) =>
      !r.sent &&
      !r.skipped &&
      r.createdBy === interaction.user.id &&
      r.guildId === interaction.guildId
  );

  if (reminders.length === 0) {
    return interaction.reply({
      content: "You have no pending reminders to cancel.",
      ephemeral: true,
    });
  }

  const visibleReminders = reminders.slice(0, 25);

  const select = new StringSelectMenuBuilder()
    .setCustomId(`reminder_delete:${interaction.user.id}`)
    .setPlaceholder("Choose a reminder to cancel")
    .addOptions(
      visibleReminders.map((r) => ({
        label: r.title.slice(0, 100),
        description: `${r.type} · ${cal.formatTime(DateTime.fromISO(r.remindAt))} · ID ${r.id}`.slice(0, 100),
        value: String(r.id),
      }))
    );

  const extraMessage =
    reminders.length > 25
      ? "\nShowing the first 25 reminders."
      : "";

  return interaction.reply({
    content: `Choose the reminder you want to cancel:${extraMessage}`,
    components: [new ActionRowBuilder().addComponents(select)],
    ephemeral: true,
  });
}

// Handles a selection from the reminder deletion dropdown.
export async function handleReminderDeleteSelect(interaction) {
  const [, userId] = interaction.customId.split(":");

  if (userId !== interaction.user.id) {
    return interaction.reply({
      content: "This reminder menu belongs to another user.",
      ephemeral: true,
    });
  }

  const id = Number(interaction.values[0]);

  if (!Number.isInteger(id) || id < 1) {
    return interaction.update({
      content: "Invalid reminder selection.",
      components: [],
    });
  }

  const reminder = getReminders().find(
    (r) =>
      r.id === id &&
      r.guildId === interaction.guildId &&
      r.createdBy === interaction.user.id &&
      !r.sent &&
      !r.skipped
  );

  if (!reminder) {
    return interaction.update({
      content: "That reminder is no longer available to cancel.",
      components: [],
    });
  }

  deleteReminder(id);

  return interaction.update({
    content: `🗑️ Reminder cancelled: ${reminder.title} (reminder ID ${id})`,
    components: [],
  });
}
