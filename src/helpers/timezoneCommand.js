import { SlashCommandBuilder } from "discord.js";
import { TIME_ZONES, setUserZone, zoneLabel } from "./timeZoneStore";

// /timezone zone:Eastern time   -> /calendar and /day now use Eastern time for you
// Discord doesn't tell bots a user's time zone, so each user picks their own.
export const timezoneCommand = {
  data: new SlashCommandBuilder()
    .setName("timezone")
    .setDescription("Set the time zone /calendar and /day use for you")
    .addStringOption((o) =>
      o
        .setName("zone")
        .setDescription("Your time zone")
        .setRequired(true)
        .addChoices(...TIME_ZONES)
    ),

  async execute(interaction) {
    const zone = interaction.options.getString("zone");
    setUserZone(interaction.user.id, zone);
    await interaction.reply({
      content:
        `🌎 Your time zone is now **${zoneLabel(zone)}**. /calendar and /day will use it for you.\n` +
        `Times you type for events, tasks, and reminders are still Pacific time.`,
      ephemeral: true,
    });
  },
};
