import { commands } from "../helpers/commands";
import {
  handleReminderEnterId,
  handleReminderItemSelect,
  handleReminderDeleteSelect,
  handleReminderModalSubmit,
  handleReminderIdModalSubmit,
  reminderListPage,
} from "../helpers/reminderCommand";
import { parsePageButtonId } from "../helpers/pagination";
import { taskListPage, handleTaskFormSubmit } from "../helpers/taskCommand";
import { handleEventConflictButton, handleEventFormSubmit } from "../helpers/eventCommand";

// Builds the page a Previous/Next button asks for.
const listPages = {
  task: taskListPage,
  reminder: reminderListPage,
};

async function handlePageButton(interaction) {
  const button = parsePageButtonId(interaction.customId);
  if (!button || !listPages[button.list]) return;

  if (button.userId !== interaction.user.id) {
    return interaction.reply({
      content: "Only the person who ran this command can change its page.",
      ephemeral: true,
    });
  }

  const page = listPages[button.list](
    interaction.guildId,
    interaction.user.id,
    button.page
  );
  return interaction.update(page);
}

// Runs whenever someone interacts with the bot.
const event = {
  name: "interactionCreate",

  async execute(interaction) {
    try {
      // Pagination buttons
      if (
        interaction.isButton?.() &&
        interaction.customId.startsWith("page:")
      ) {
        await handlePageButton(interaction);
        return;
      }

      // "Add anyway" / "Cancel" under an overlapping-event warning (issue #84)
      if (
        interaction.isButton?.() &&
        interaction.customId.startsWith("eventconflict:")
      ) {
        await handleEventConflictButton(interaction);
        return;
      }

      // /event form pop-up submission (issue #78)
      if (
        interaction.isModalSubmit?.() &&
        interaction.customId.startsWith("eventform:")
      ) {
        await handleEventFormSubmit(interaction);
        return;
      }

      // /task form pop-up submission (issue #79)
      if (
        interaction.isModalSubmit?.() &&
        interaction.customId.startsWith("taskform:")
      ) {
        await handleTaskFormSubmit(interaction);
        return;
      }

      // Slash commands
      if (interaction.isChatInputCommand()) {
        const command = commands.find(
          (c) => c.data.name === interaction.commandName
        );

        if (!command) return;

        await command.execute(interaction);
        return;
      }

      // Enter ID button
      if (
        interaction.isButton?.() &&
        interaction.customId.startsWith("reminder_enter_id:")
      ) {
        await handleReminderEnterId(interaction);
        return;
      }

      // Task/event dropdown selection
      if (
        interaction.isStringSelectMenu() &&
        interaction.customId.startsWith("reminder_item:")
      ) {
        await handleReminderItemSelect(interaction);
        return;
      }

      // Reminder deletion dropdown
      if (
        interaction.isStringSelectMenu() &&
        interaction.customId.startsWith("reminder_delete:")
      ) {
        await handleReminderDeleteSelect(interaction);
        return;
      }

      // Reminder ID form submission
      if (
        interaction.isModalSubmit() &&
        interaction.customId.startsWith("reminder_id_modal:")
      ) {
        await handleReminderIdModalSubmit(interaction);
        return;
      }

      // Reminder date/time form submission
      if (
        interaction.isModalSubmit() &&
        interaction.customId.startsWith("reminder_modal:")
      ) {
        await handleReminderModalSubmit(interaction);
      }
    } catch (err) {
      console.error(err);

      const message = {
        content: err.message || "Something went wrong.",
        ephemeral: true,
      };

      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(message);
      } else {
        await interaction.reply(message);
      }
    }
  },
};

export default event;
