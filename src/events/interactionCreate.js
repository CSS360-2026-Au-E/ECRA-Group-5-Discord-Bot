import { commands } from "../helpers/commands";
import {
  handleReminderEnterId,
  handleReminderItemSelect,
  handleReminderDeleteSelect,
  handleReminderModalSubmit,
  handleReminderIdModalSubmit,
} from "../helpers/reminderCommand";

// Runs whenever someone interacts with the bot.
const event = {
  name: "interactionCreate",

  async execute(interaction) {
    try {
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
        interaction.isButton() &&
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
