import { clearRsvp } from "../helpers/rsvp";

// Runs when someone takes a reaction off a message. If it was their RSVP
// on an "Event added!" message, their answer is removed.
const event = {
  name: "messageReactionRemove",
  async execute(reaction, user) {
    try {
      if (user.partial) await user.fetch();
      if (user.bot) return;
      clearRsvp(reaction.message.id, user.id, reaction.emoji.name);
    } catch (error) {
      console.error("Could not remove RSVP:", error);
    }
  },
};

export default event;
