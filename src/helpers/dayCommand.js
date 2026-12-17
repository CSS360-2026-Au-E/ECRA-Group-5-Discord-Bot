import { SlashCommandBuilder } from "discord.js";
import * as cal from "./calendar";
import { getCalendarEvents } from "./calendarStore";
import { getTasks } from "./taskStore";
import { expandEventsInZone } from "./recurrence";
import { getUserZone } from "./timeZoneStore";

// /day                         -> today's hours
// /day date:2026-11-05         -> that day's hours
// /day date:2026-11-05 from:8 to:18   -> only 8 AM to 6 PM
export const dayCommand = {
  data: new SlashCommandBuilder()
    .setName("day")
    .setDescription("Show a day's hour slots (in your time zone)")
    .addStringOption((o) =>
      o.setName("date").setDescription("Date as YYYY-MM-DD (default: today)")
    )
    .addIntegerOption((o) =>
      o
        .setName("from")
        .setDescription("First hour to show, 0-23 (default: 0, midnight)")
        .setMinValue(0)
        .setMaxValue(23)
    )
    .addIntegerOption((o) =>
      o
        .setName("to")
        .setDescription("Last hour to show, 0-23 (default: 23, 11 PM)")
        .setMinValue(0)
        .setMaxValue(23)
    ),

  async execute(interaction) {
    const zone = getUserZone(interaction.user.id);
    const date = interaction.options.getString("date") ?? cal.today(zone);
    const from = interaction.options.getInteger("from") ?? 0;
    const to = interaction.options.getInteger("to") ?? 23;

    // Repeating events become one copy for this date
    const events = expandEventsInZone(getCalendarEvents(interaction.guildId), date, date, zone);
    const tasks = getTasks(interaction.guildId).map((t) => cal.toZone(t, "due", zone));
    await interaction.reply(cal.dayToText(date, from, to, events, tasks, zone));
  },
};
