import { Client, GatewayIntentBits, Partials, Collection } from "discord.js";
import { loadEvents } from "./helpers";
import path from "path";

const TOKEN = process.env.TOKEN;

const { Guilds, GuildMembers, GuildMessages, MessageContent, GuildMessageReactions } =
  GatewayIntentBits;
const { User, Message, GuildMember, ThreadMember, Reaction } = Partials;

// GuildMessageReactions and Reaction let the bot see ✅ 🤔 ❌ RSVPs on
// event messages, even ones sent before the bot last restarted.
const client = new Client({
  intents: [Guilds, GuildMembers, GuildMessages, MessageContent, GuildMessageReactions],
  partials: [User, Message, GuildMember, ThreadMember, Reaction],
});

client.events = new Collection();

loadEvents(client, path.join(__dirname, "events"));

client.login(TOKEN);
