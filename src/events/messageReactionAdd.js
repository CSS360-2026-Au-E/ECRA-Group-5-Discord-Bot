import { RSVP_EMOJIS, setRsvp } from "../helpers/rsvp";

// Runs when someone adds a reaction to any message. If the message is an
// "Event added!" message and the emoji is ✅ 🤔 or ❌, it saves their RSVP.
const event = {
  name: "messageReactionAdd",
  async execute(reaction, user) {
    try {
      // After the bot restarts, older messages arrive only partly loaded.
      if (user.partial) await user.fetch();
      if (user.bot) return; // ignore the bot's own ✅ 🤔 ❌

      const emoji = reaction.emoji.name;
      const saved = setRsvp(reaction.message.id, user.id, emoji);
      if (!saved) return; // not an event message, or not an RSVP emoji

      // One answer per person: take off their other RSVP reactions so the
      // counts under the message stay right. Needs the "Manage Messages"
      // permission; without it the saved answer is still correct.
      const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
      for (const other of Object.keys(RSVP_EMOJIS)) {
        if (other === emoji) continue;
        await message.reactions.cache.get(other)?.users.remove(user.id).catch(() => {});
      }
    } catch (error) {
      console.error("Could not save RSVP:", error);
    }
  },
};

export default event;
