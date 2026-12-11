import { commands } from "../helpers/commands";
import { parsePageButtonId } from "../helpers/pagination";
import { taskListPage } from "../helpers/taskCommand";
import { reminderListPage } from "../helpers/reminderCommand";

// Builds the page a Previous/Next button asks for (issue #77).
const listPages = {
  task: taskListPage,
  reminder: reminderListPage,
};

// Runs when someone clicks Previous or Next under /task list or /reminder list.
// Each list turns its own pages, and only the person who ran the command can
// turn them.
async function handlePageButton(interaction) {
  const button = parsePageButtonId(interaction.customId);
  if (!button || !listPages[button.list]) return;

  if (button.userId !== interaction.user.id) {
    return interaction.reply({
      content: "Only the person who ran this command can change its page.",
      ephemeral: true,
    });
  }

  const page = listPages[button.list](interaction.guildId, interaction.user.id, button.page);
  return interaction.update(page);
}

// Runs whenever someone uses a slash command, and passes it to the
// matching command in helpers/commands.js.
const event = {
  name: "interactionCreate",
  async execute(interaction) {
    try {
      if (interaction.isButton?.()) {
        await handlePageButton(interaction);
        return;
      }
      if (!interaction.isChatInputCommand()) return;

      const command = commands.find(
        (c) => c.data.name === interaction.commandName
      );
      if (!command) return;

      await command.execute(interaction);
    } catch (err) {
      console.error(err);
      // Only the person who ran the command sees this.
      const message = { content: err.message, ephemeral: true };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(message);
      } else {
        await interaction.reply(message);
      }
    }
  },
};

export default event;
