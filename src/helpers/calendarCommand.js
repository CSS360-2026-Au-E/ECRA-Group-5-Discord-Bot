import { SlashCommandBuilder } from "discord.js";
import * as cal from "./calendar";
import { getCalendarEvents } from "./calendarStore";
import { expandEventsInZone } from "./recurrence";
import { getUserZone } from "./timeZoneStore";

// /calendar            -> shows this month
// /calendar month:12   -> shows December of this year
// /calendar month:1 year:2027
export const calendarCommand = {
  data: new SlashCommandBuilder()
    .setName("calendar")
    .setDescription("Show a month calendar (in your time zone)")
    .addIntegerOption((o) =>
      o
        .setName("month")
        .setDescription("Month number, 1-12 (default: this month)")
        .setMinValue(1)
        .setMaxValue(12)
    )
    .addIntegerOption((o) =>
      o
        .setName("year")
        .setDescription("Year (default: this year)")
        .setMinValue(1970)
        .setMaxValue(2100)
    ),

  async execute(interaction) {
    const zone = getUserZone(interaction.user.id);
    const current = cal.now(zone);
    const month = interaction.options.getInteger("month") ?? current.month;
    const year = interaction.options.getInteger("year") ?? current.year;

    // Repeating events become one copy for each date they happen this month
    const first = `${year}-${String(month).padStart(2, "0")}-01`;
    const last = cal.toDate(first).endOf("month").toISODate();
    const events = expandEventsInZone(getCalendarEvents(interaction.guildId), first, last, zone);
    await interaction.reply(cal.monthToText(year, month, events, zone));
  },
};
