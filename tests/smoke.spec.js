// Smoke test: drives every major feature of the bot end to end, without
// connecting to Discord. Fake "interaction" objects stand in for slash
// commands and go through the real interactionCreate handler, so command
// routing, validation, the JSON stores and the replies are all exercised.
//
// Run with: npm test
//
// The stores save to <current working directory>/data, so the test switches
// into a temporary folder BEFORE loading any bot code. Your real data/ folder
// is never touched.

// Written with require() (CommonJS) so newer Node versions don't load this
// file as an ES module, which would bypass esbuild-runner.
const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");

// ---------- Fakes ----------

// The text of a reply, whether it was sent as a string or as { content }.
const textOf = (reply) => (typeof reply === "string" ? reply : reply.content);

// A fake slash-command interaction. `options` maps option names to values;
// user options are passed as { id: "..." } objects.
function fakeInteraction(commandName, subcommand, options = {}, actor = {}) {
  const interaction = {
    commandName,
    user: actor.user ?? { id: "100000000000000001", username: "smoke-tester" },
    memberPermissions: actor.memberPermissions ?? null,
    guildId: actor.guildId ?? "guild-1",
    replies: [],
    replied: false,
    deferred: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => subcommand,
      getString: (name) => options[name] ?? null,
      getInteger: (name) => options[name] ?? null,
      getBoolean: (name) => options[name] ?? null,
      getUser: (name) => options[name] ?? null,
    },
    async reply(message) {
      interaction.replies.push(message);
      interaction.replied = true;
    },
    async followUp(message) {
      interaction.replies.push(message);
    },
  };
  return interaction;
}

// A fake dropdown selection interaction.
function fakeSelectInteraction(customId, value, actor = {}) {
  const interaction = {
    customId,
    values: [String(value)],
    user: actor.user ?? { id: "100000000000000001", username: "smoke-tester" },
    guildId: actor.guildId ?? "guild-1",
    message: {},
    replies: [],
    updates: [],
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isStringSelectMenu: () => true,
    isModalSubmit: () => false,
    async showModal(modal) {
      interaction.modal = modal;
    },
    async reply(message) {
      interaction.replies.push(message);
      interaction.replied = true;
    },
    async update(message) {
      interaction.updates.push(message);
      interaction.replied = true;
    },
    async followUp(message) {
      interaction.replies.push(message);
    },
  };
  return interaction;
}

// A fake button interaction.
function fakeButtonInteraction(customId, actor = {}) {
  const interaction = {
    customId,
    user: actor.user ?? { id: "100000000000000001", username: "smoke-tester" },
    guildId: actor.guildId ?? "guild-1",
    replies: [],
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isButton: () => true,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    async showModal(modal) {
      interaction.modal = modal;
    },
    async reply(message) {
      interaction.replies.push(message);
      interaction.replied = true;
    },
    async followUp(message) {
      interaction.replies.push(message);
    },
  };
  return interaction;
}

// A fake reminder form submission.
function fakeModalInteraction(customId, date, time, actor = {}, itemId = "") {
  const interaction = {
    customId,
    user: actor.user ?? { id: "100000000000000001", username: "smoke-tester" },
    guildId: actor.guildId ?? "guild-1",
    message: {},
    replies: [],
    updates: [],
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => true,
    fields: {
      getTextInputValue(name) {
        if (name === "reminder_date") return date;
        if (name === "reminder_time") return time;
        if (name === "reminder_item_id") return String(itemId);
        return "";
      },
    },
    async reply(message) {
      interaction.replies.push(message);
      interaction.replied = true;
    },
    async update(message) {
      interaction.updates.push(message);
      interaction.replied = true;
    },
    async followUp(message) {
      interaction.replies.push(message);
    },
  };
  return interaction;
}

// A fake Discord client with one server. Records registered commands and DMs.
function fakeClient() {
  const client = {
    registered: [],
    dms: [],
    user: { username: "SmokeBot" },
    guilds: {
      cache: new Map([
        ["guild-1", { commands: { set: async (data) => client.registered.push(...data) } }],
      ]),
    },
    users: {
      cache: { size: 0 },
      fetch: async (id) => ({
        send: async (text) => client.dms.push({ to: id, text }),
      }),
    },
  };
  return client;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Test setup ----------

describe("Smoke test: core bot features", function () {
  this.timeout(10000);

  let originalCwd;
  let tmpDir;
  let handleInteraction; // interactionCreate.execute
  let commands;
  let readyEvent;
  let taskStore;
  let reminderStore;

  // Dates one year out so the test never goes stale.
  const nextYear = new Date().getFullYear() + 1;
  const futureDate = `${nextYear}-06-15`;
  const reminderDate = `${nextYear}-06-14`;
  const assignee = { id: "100000000000000002" };
  const assignee2 = { id: "100000000000000003" };

  // People other than the creator, for the permission checks (#34).
  const stranger = { user: { id: "100000000000000009", username: "stranger" } };
  const moderator = {
    user: { id: "100000000000000008", username: "mod" },
    memberPermissions: { has: () => true },
  };
  const asAssignee = { user: { id: assignee.id, username: "assignee" } };

  // The same user, but running commands in a different server.
  const otherServer = { guildId: "guild-2" };

  // Send a slash command through the real handler; return its last reply.
  async function run(commandName, subcommand, options, actor) {
    const interaction = fakeInteraction(commandName, subcommand, options, actor);
    await handleInteraction(interaction);

    expect(
      interaction.replies,
      `${commandName} ${subcommand ?? ""} sent no reply`
    ).to.not.be.empty;

    return interaction.replies[interaction.replies.length - 1];
  }

  // Runs the full reminder dropdown and form workflow.
  async function createReminder(type, itemId, date, time, actor) {
    // First, run /reminder add to display the item dropdown.
    await run("reminder", "add", { type }, actor);

    const userId = actor?.user?.id ?? "100000000000000001";

    // Select the task or event from the dropdown.
    const selection = fakeSelectInteraction(
      `reminder_item:${type}:${userId}`,
      itemId,
      actor
    );

    await handleInteraction(selection);

    // If the item is invalid, return the updated message.
    if (!selection.modal) {
      const result = selection.updates[0] ?? selection.replies[0];

      expect(result, "Invalid dropdown selection produced no response").to.exist;

      return result;
    }

    // Submit the date and time form.
    const submission = fakeModalInteraction(
      `reminder_modal:${type}:${itemId}:${userId}`,
      date,
      time,
      actor,
      itemId
    );

    await handleInteraction(submission);

    const result = submission.updates[0] ?? submission.replies[0];

    expect(result, "Form submission produced no response").to.exist;

    return result;
  }

  const readJson = (file) =>
    JSON.parse(fs.readFileSync(path.join(tmpDir, "data", file), "utf8"));

  before(() => {
    originalCwd = process.cwd();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-smoke-"));
    process.chdir(tmpDir);

    // Load bot code only after switching folders (see note at the top).
    handleInteraction = require("../src/events/interactionCreate").default.execute;
    commands = require("../src/helpers/commands").commands;
    readyEvent = require("../src/events/ready").default;
    taskStore = require("../src/helpers/taskStore");
    reminderStore = require("../src/reminders/reminderStore");
  });

  after(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ---------- Startup ----------

  it("defines all six slash commands with valid Discord definitions", () => {
    const names = commands.map((c) => c.data.toJSON().name);
    expect(names).to.have.members(["calendar", "day", "event", "task", "reminder", "timezone"]);
  });

  // ---------- Calendar ----------

  it("/calendar shows the current month and a chosen month", async () => {
    expect(textOf(await run("calendar", null, {}))).to.include("Su  Mo  Tu");
    expect(textOf(await run("calendar", null, { month: 2, year: 2028 }))).to.include("February 2028");
  });

  it("/day shows a day's hour slots, and rejects a bad date without crashing", async () => {
    const reply = textOf(await run("day", null, { date: futureDate, from: 9, to: 17 }));
    expect(reply).to.include("9 AM").and.include("5 PM");

    // The handler logs the caught error; hide that expected log here.
    const originalError = console.error;
    console.error = () => {};
    let bad;

    try {
      bad = await run("day", null, { date: "not-a-date" });
    } finally {
      console.error = originalError;
    }

    expect(bad.ephemeral).to.equal(true);
    expect(textOf(bad)).to.include("not a valid date");
  });

  // ---------- Events ----------

  it("/event add saves an event and rejects an invalid date", async () => {
    const reply = textOf(
      await run("event", "add", {
        title: "Sprint demo",
        date: futureDate,
        time: "15:00",
        location: "UW1-031",
      })
    );

    expect(reply).to.include("Event added").and.include("Event ID:** 1");
    expect(readJson("events.json")[0]).to.include({
      title: "Sprint demo",
      location: "UW1-031",
    });

    const bad = await run("event", "add", {
      title: "Bad",
      date: "2026-02-30",
      time: "10:00",
    });

    expect(bad.ephemeral).to.equal(true);
  });

  it("/event edit changes only the fields given", async () => {
    const reply = textOf(await run("event", "edit", { id: 1, time: "16:30" }));

    expect(reply).to.include("Event updated").and.include("Changed: time");
    expect(readJson("events.json")[0]).to.include({
      time: "16:30",
      location: "UW1-031",
    });
  });

  it("/event edit and delete refuse anyone who isn't the creator or a moderator", async () => {
    const before = readJson("events.json");

    const edit = await run("event", "edit", { id: 1, title: "Hijacked" }, stranger);
    expect(edit.ephemeral).to.equal(true);
    expect(textOf(edit)).to.include("don't have permission");

    const del = await run("event", "delete", { id: 1 }, stranger);
    expect(del.ephemeral).to.equal(true);
    expect(textOf(del)).to.include("don't have permission");

    expect(readJson("events.json")).to.deep.equal(before);
  });

  it("/event edit lets a moderator change someone else's event", async () => {
    const reply = textOf(
      await run("event", "edit", { id: 1, location: "UW1-031" }, moderator)
    );

    expect(reply).to.include("Event updated");
  });

  it("keeps events separate between servers", async () => {
    expect(readJson("events.json")[0]).to.include({ guildId: "guild-1" });

    const list = textOf(await run("event", "list", {}, otherServer));
    expect(list).to.include("No upcoming events");

    const edit = await run("event", "edit", { id: 1, title: "Other server" }, otherServer);
    expect(edit.ephemeral).to.equal(true);
    expect(textOf(edit)).to.include("There is no event with ID 1");
  });

  // ---------- Tasks ----------

  it("/task add saves a task with assignees", async () => {
    const reply = textOf(
      await run("task", "add", {
        title: "Write report",
        due: futureDate,
        time: "17:00",
        assignee,
      })
    );

    expect(reply).to.include("Task added").and.include(`<@${assignee.id}>`);
    expect(readJson("tasks.json")[0]).to.include({ id: 1, done: false });
  });

  it("/task add defaults to Medium priority, and saves a chosen priority", async () => {
    expect(readJson("tasks.json")[0]).to.include({ priority: "medium" });

    const reply = textOf(
      await run("task", "add", {
        title: "Fix bug",
        due: futureDate,
        time: "12:00",
        assignee,
        priority: "high",
      })
    );

    expect(reply).to.include("**Priority:** 🔴 High");
    expect(readJson("tasks.json")[1]).to.include({
      title: "Fix bug",
      priority: "high",
    });
  });

  it("/task edit changes the priority", async () => {
    const reply = textOf(await run("task", "edit", { id: 2, priority: "low" }));

    expect(reply).to.include("Changed: priority").and.include("🟢 Low");
    expect(readJson("tasks.json")[1]).to.include({ priority: "low" });
  });

  it("/task edit adds an assignee", async () => {
    const reply = textOf(
      await run("task", "edit", { id: 1, add_assignee: assignee2 })
    );

    expect(reply).to.include("Task updated");
    expect(readJson("tasks.json")[0].assigneeIds).to.deep.equal([
      assignee.id,
      assignee2.id,
    ]);
  });

  it("/task edit changes the due date and time", async () => {
    const newDue = `${nextYear}-06-16`;

    const reply = textOf(
      await run("task", "edit", { id: 1, due: newDue, time: "18:30" })
    );

    expect(reply).to.include("Task updated");
    expect(readJson("tasks.json")[0]).to.include({
      due: newDue,
      time: "18:30",
    });
  });

  it("/task edit rejects invalid dates and times without changing the task", async () => {
    const originalTask = { ...readJson("tasks.json")[0] };

    const badDate = await run("task", "edit", {
      id: 1,
      due: "2026-02-30",
    });

    expect(badDate.ephemeral).to.equal(true);
    expect(readJson("tasks.json")[0]).to.deep.equal(originalTask);

    const badTime = await run("task", "edit", {
      id: 1,
      time: "25:99",
    });

    expect(badTime.ephemeral).to.equal(true);
    expect(readJson("tasks.json")[0]).to.deep.equal(originalTask);
  });

  it("/task edit removes an assignee", async () => {
    const reply = textOf(
      await run("task", "edit", { id: 1, remove_assignee: assignee2 })
    );

    expect(reply).to.include("Task updated");
    expect(readJson("tasks.json")[0].assigneeIds).to.deep.equal([assignee.id]);
  });

  it("/task edit prevents removing the last assignee", async () => {
    const reply = await run("task", "edit", {
      id: 1,
      remove_assignee: assignee,
    });

    expect(reply.ephemeral).to.equal(true);
    expect(textOf(reply)).to.include("at least one assignee");
    expect(readJson("tasks.json")[0].assigneeIds).to.deep.equal([assignee.id]);
  });

  it("/task complete marks a task done and undo reopens it", async () => {
    expect(textOf(await run("task", "complete", { id: 1 }))).to.include("Task complete");
    expect(readJson("tasks.json")[0].done).to.equal(true);

    expect(textOf(await run("task", "complete", { id: 1, undo: true }))).to.include("Task reopened");
    expect(readJson("tasks.json")[0].done).to.equal(false);
  });

  it("/task edit and complete refuse anyone who isn't the creator, an assignee, or a moderator", async () => {
    const before = readJson("tasks.json");

    const edit = await run("task", "edit", { id: 1, title: "Hijacked" }, stranger);
    expect(edit.ephemeral).to.equal(true);
    expect(textOf(edit)).to.include("don't have permission");

    const complete = await run("task", "complete", { id: 1 }, stranger);
    expect(complete.ephemeral).to.equal(true);
    expect(textOf(complete)).to.include("don't have permission");

    expect(readJson("tasks.json")).to.deep.equal(before);
  });

  it("keeps tasks separate between servers", async () => {
    expect(readJson("tasks.json")[0]).to.include({ guildId: "guild-1" });

    const complete = await run("task", "complete", { id: 1 }, otherServer);
    expect(complete.ephemeral).to.equal(true);
    expect(textOf(complete)).to.include("There is no task with ID 1");
    expect(readJson("tasks.json")[0].done).to.equal(false);
  });

  it("/task complete works for an assignee who didn't create the task", async () => {
    expect(textOf(await run("task", "complete", { id: 1 }, asAssignee))).to.include("Task complete");
    expect(textOf(await run("task", "complete", { id: 1, undo: true }, asAssignee))).to.include("Task reopened");
    expect(readJson("tasks.json")[0].done).to.equal(false);
  });

  it("/task list shows only the tasks assigned to you, privately (#60)", async () => {
    const mine = await run("task", "list", {}, asAssignee);

    expect(mine.ephemeral).to.equal(true);
    expect(textOf(mine))
      .to.include("Tasks assigned to you")
      .and.include("**ID 1**")
      .and.include("Write report");

    // The creator isn't an assignee, so the task isn't on their list.
    const creator = await run("task", "list", {});
    expect(creator.ephemeral).to.equal(true);
    expect(textOf(creator)).to.include("You have no tasks assigned to you");

    // The same assignee in another server has no tasks there.
    const elsewhere = await run(
      "task",
      "list",
      {},
      { ...asAssignee, guildId: "guild-2" }
    );

    expect(textOf(elsewhere)).to.include("You have no tasks assigned to you");
  });

  it("/task list puts open tasks first, soonest due first (#60)", () => {
    const { tasksAssignedTo } = require("../src/helpers/taskCommand");
    const me = "user-1";

    const tasks = [
      { id: 1, assigneeIds: [me], due: "2030-03-05", time: "09:00", done: false },
      { id: 2, assigneeIds: [me], due: "2030-03-01", time: "09:00", done: true },
      { id: 3, assigneeIds: ["someone-else"], due: "2030-03-01", time: "09:00", done: false },
      { id: 4, assigneeIds: ["someone-else", me], due: "2030-03-02", time: "17:00", done: false },
      { id: 5, assigneeIds: [me], due: "2030-03-02", time: "08:00", done: false },
    ];

    expect(tasksAssignedTo(tasks, me).map((t) => t.id)).to.deep.equal([5, 4, 1, 2]);
  });

  it("/task list sorts open tasks by priority, then by due date (#60)", () => {
    const { tasksAssignedTo } = require("../src/helpers/taskCommand");
    const me = "user-1";

    const tasks = [
      { id: 1, assigneeIds: [me], due: "2030-03-01", time: "09:00", priority: "low", done: false },
      { id: 2, assigneeIds: [me], due: "2030-03-09", time: "09:00", priority: "high", done: false },
      { id: 3, assigneeIds: [me], due: "2030-03-03", time: "09:00", done: false }, // no priority = medium
      { id: 4, assigneeIds: [me], due: "2030-03-02", time: "09:00", priority: "medium", done: false },
      { id: 5, assigneeIds: [me], due: "2030-03-01", time: "08:00", priority: "high", done: true },
      { id: 6, assigneeIds: [me], due: "2030-03-05", time: "09:00", priority: "high", done: false },
    ];

    // High (6, 2 by due date), then medium (4, 3), then low (1), then the done task.
    expect(tasksAssignedTo(tasks, me).map((t) => t.id)).to.deep.equal([6, 2, 4, 3, 1, 5]);
  });

  it("/task list shows each task's priority (#60)", async () => {
    const mine = await run("task", "list", {}, asAssignee);
    expect(textOf(mine)).to.match(/\*\*ID 1\*\* · 🟡 Medium · due /);
  });

  it("notifies the user when saved task data is corrupted without overwriting it", async () => {
    const tasksFile = path.join(tmpDir, "data", "tasks.json");
    const originalData = fs.readFileSync(tasksFile, "utf8");
    const corruptedData = "{ invalid json";

    fs.writeFileSync(tasksFile, corruptedData);

    // Hide the expected error log from the centralized interaction handler.
    const originalError = console.error;
    console.error = () => {};

    try {
      const reply = await run("task", "add", {
        title: "New task",
        due: futureDate,
        time: "17:00",
        assignee,
      });

      expect(reply.ephemeral).to.equal(true);
      expect(textOf(reply)).to.include("corrupted");
      expect(textOf(reply)).to.include("not been overwritten");

      expect(fs.readFileSync(tasksFile, "utf8")).to.equal(corruptedData);
    } finally {
      console.error = originalError;

      // Restore the original task data for the remaining smoke tests.
      fs.writeFileSync(tasksFile, originalData);
    }
  });

  // ---------- Reminders ----------

  it("/reminder add creates a reminder for an existing task", async () => {
    const reply = textOf(
      await createReminder("task", 1, reminderDate, "09:00")
    );

    expect(reply).to.include("Reminder created");
    expect(readJson("reminders.json")[0]).to.include({
      type: "task",
      itemId: 1,
      sent: false,
    });
  });

  it("/reminder add lets users enter an item ID manually", async () => {
    const userId = "100000000000000001";

    await run("reminder", "add", { type: "task" });

    const button = fakeButtonInteraction(
      `reminder_enter_id:task:${userId}`
    );

    await handleInteraction(button);

    expect(button.modal).to.exist;
    expect(button.modal.data.custom_id).to.equal(
      `reminder_id_modal:task:${userId}`
    );
  });

  it("/reminder add creates a reminder when users enter an ID manually", async () => {
    const userId = "100000000000000001";

    await run("reminder", "add", { type: "task" });

    const button = fakeButtonInteraction(
      `reminder_enter_id:task:${userId}`
    );

    await handleInteraction(button);

    const submission = fakeModalInteraction(
      `reminder_id_modal:task:${userId}`,
      reminderDate,
      "09:00",
      {},
      1
    );

    await handleInteraction(submission);

    expect(submission.updates).to.have.lengthOf(1);
    expect(textOf(submission.updates[0])).to.include("Reminder created");

    expect(
      readJson("reminders.json").some(
        (reminder) =>
          reminder.type === "task" &&
          reminder.itemId === 1 &&
          reminder.sent === false
      )
    ).to.equal(true);
  });

  it("/event, /task and /reminder reject a time skipped when clocks spring forward", async () => {
    const event = textOf(
      await run("event", "add", {
        title: "Ghost",
        date: "2030-03-10",
        time: "02:30",
      })
    );

    expect(event).to.include("doesn't exist");

    const task = textOf(
      await run("task", "add", {
        title: "Ghost",
        due: "2030-03-10",
        time: "02:15",
        assignee,
      })
    );

    expect(task).to.include("doesn't exist");

    const reminder = textOf(
      await createReminder("task", 1, "2030-03-10", "02:00")
    );

    expect(reminder).to.include("doesn't exist");

    // An hour later is fine, and shows PDT.
    const ok = textOf(
      await createReminder("task", 1, "2030-03-10", "03:00")
    );

    expect(ok).to.include("Mar 10, 2030 at 3:00 AM PDT");
  });

  it("/day shows 25 hours when clocks fall back", async () => {
    const reply = textOf(await run("day", null, { date: "2030-11-03" }));

    expect(reply).to.include("clocks fall back");
    expect(reply).to.include("1 AM PDT").and.include("1 AM PST");
    expect(reply.split("\n").filter((line) => line.includes("|"))).to.have.lengthOf(25);
  });

  it("/reminder add shows PST for a winter date and PDT for a summer date (#42)", async () => {
    const winter = textOf(
      await createReminder("task", 1, `${nextYear}-01-15`, "09:00")
    );

    expect(winter).to.include(`Jan 15, ${nextYear} at 9:00 AM PST`);
    expect(winter).to.not.include("PDT");

    const summer = textOf(
      await createReminder("task", 1, `${nextYear}-07-15`, "09:00")
    );

    expect(summer).to.include(`Jul 15, ${nextYear} at 9:00 AM PDT`);
    expect(summer).to.not.include("PST");
  });

  it("/reminder add refuses an item that does not exist", async () => {
    const bad = await createReminder("event", 99, reminderDate, "09:00");

    expect(textOf(bad)).to.include("no longer available");
});

  it("/reminder list shows only your pending reminders, soonest first, privately (#63)", async () => {
    // A second reminder that comes due before the one added above.
    const earlierDate = `${nextYear}-06-01`;

    await createReminder("task", 1, earlierDate, "08:00");

    const list = await run("reminder", "list", {});
    expect(list.ephemeral).to.equal(true);

    const text = textOf(list);

    expect(text)
      .to.include("Your pending reminders")
      .and.include("task 1: Write report");

    expect(text).to.include(`Jun 1, ${nextYear} at 8:00 AM PDT`);
    expect(text.indexOf(`Jun 1, ${nextYear}`)).to.be.lessThan(
      text.indexOf(`Jun 14, ${nextYear}`)
    );

    // Someone else, or the same person in another server, sees none of them.
    for (const actor of [stranger, otherServer]) {
      const empty = await run("reminder", "list", {}, actor);

      expect(empty.ephemeral).to.equal(true);
      expect(textOf(empty)).to.include("You have no pending reminders");
    }
  });

  it("/reminder list leaves out sent and skipped reminders (#63)", () => {
    const { pendingRemindersFor } = require("../src/helpers/reminderCommand");
    const me = "user-1";

    const reminders = [
      { id: 1, createdBy: me, guildId: "g", sent: false, remindAt: "2030-03-02T09:00:00-08:00" },
      { id: 2, createdBy: me, guildId: "g", sent: true, remindAt: "2030-03-01T09:00:00-08:00" },
      { id: 3, createdBy: me, guildId: "g", sent: true, skipped: true, remindAt: "2030-03-01T09:00:00-08:00" },
      { id: 4, createdBy: "someone-else", guildId: "g", sent: false, remindAt: "2030-03-01T09:00:00-08:00" },
      { id: 5, createdBy: me, guildId: "other", sent: false, remindAt: "2030-03-01T09:00:00-08:00" },
      { id: 6, createdBy: me, guildId: "g", sent: false, remindAt: "2030-03-01T09:00:00-08:00" },
    ];

    expect(pendingRemindersFor(reminders, me, "g").map((r) => r.id)).to.deep.equal([6, 1]);
  });

  it("/reminder delete only shows your own reminders in the current server (#64)", async () => {
    const before = readJson("reminders.json");

    const mine = reminderStore.addReminder({
      guildId: "guild-1",
      type: "task",
      itemId: 1,
      title: "My reminder",
      remindAt: new Date(Date.now() + 60_000).toISOString(),
      createdBy: "100000000000000001",
    });

    const someoneElses = reminderStore.addReminder({
      guildId: "guild-1",
      type: "task",
      itemId: 1,
      title: "Someone else's reminder",
      remindAt: new Date(Date.now() + 60_000).toISOString(),
      createdBy: "someone-else",
    });

    const otherServersReminder = reminderStore.addReminder({
      guildId: "other-server",
      type: "task",
      itemId: 1,
      title: "Other server reminder",
      remindAt: new Date(Date.now() + 60_000).toISOString(),
      createdBy: "100000000000000001",
    });

    const reply = await run("reminder", "delete", {});

    expect(reply.ephemeral).to.equal(true);
    expect(reply.components).to.have.lengthOf(1);

    const options = reply.components[0].components[0].toJSON().options;
    const optionValues = options.map((option) => option.value);

    expect(optionValues).to.include(String(mine.id));
    expect(optionValues).to.not.include(String(someoneElses.id));
    expect(optionValues).to.not.include(String(otherServersReminder.id));

    // Restore the reminder data so this test doesn't affect later tests.
    reminderStore.saveReminders(before);
  });

  it("/reminder delete cancels your selected reminder (#64)", async () => {
    const due = reminderStore.addReminder({
      guildId: "guild-1",
      type: "task",
      itemId: 1,
      title: "Write report",
      remindAt: new Date(Date.now() - 60_000).toISOString(),
      createdBy: "100000000000000001",
    });

    const selection = fakeSelectInteraction(
      "reminder_delete:100000000000000001",
      due.id
    );

    await handleInteraction(selection);

    expect(selection.updates).to.have.lengthOf(1);
    expect(textOf(selection.updates[0])).to.include(
      `Reminder cancelled: Write report (reminder ID ${due.id})`
    );

    expect(readJson("reminders.json").map((r) => r.id)).to.not.include(due.id);
  });

  it("/reminder delete refuses a reminder that was already sent (#64)", async () => {
    const sent = reminderStore.addReminder({
      guildId: "guild-1",
      type: "task",
      itemId: 1,
      title: "Already sent",
      remindAt: new Date(Date.now() - 60_000).toISOString(),
      createdBy: "100000000000000001",
    });

    reminderStore.saveReminders(
      reminderStore.getReminders().map((r) =>
        r.id === sent.id ? { ...r, sent: true } : r
      )
    );

    const selection = fakeSelectInteraction(
      "reminder_delete:100000000000000001",
      sent.id
    );

    await handleInteraction(selection);

    expect(selection.updates).to.have.lengthOf(1);
    expect(textOf(selection.updates[0])).to.include(
      "That reminder is no longer available to cancel"
    );
  });

  // ---------- Event delete ----------

  it("/event delete removes the event, and a second delete reports it is gone", async () => {
    expect(textOf(await run("event", "delete", { id: 1 }))).to.include("Event deleted");
    expect(readJson("events.json")).to.be.empty;

    const again = await run("event", "delete", { id: 1 });
    expect(again.ephemeral).to.equal(true);
  });

  it("never reuses the ID of a deleted event (#41)", async () => {
    // Different times, so no event overlaps another (#84)
    const add = async (title, time) => {
      await run("event", "add", { title, date: futureDate, time });
      return readJson("events.json").find((e) => e.title === title).id;
    };

    // Event 1 was deleted above, so a new event must not get ID 1 again.
    const first = await add("ID test A", "10:00");
    const second = await add("ID test B", "12:00");

    expect(first).to.equal(2);
    expect(second).to.equal(3);

    // Delete the newest event, then add another: it gets a new ID, not 3.
    await run("event", "delete", { id: second });
    expect(await add("ID test C", "14:00")).to.equal(4);
  });

  it("cancels an event's pending reminders when the event is deleted (#41)", async () => {
    const eventId = readJson("events.json").find((e) => e.title === "ID test C").id;

    await createReminder("event", eventId, reminderDate, "09:00");

    const reply = textOf(await run("event", "delete", { id: eventId }));

    expect(reply).to.include("Event deleted").and.include("1 reminder for it cancelled");

    const reminder = readJson("reminders.json").find(
      (r) => r.type === "event" && r.itemId === eventId
    );

    expect(reminder).to.include({ sent: true, skipped: true });

    // A new event never takes over the cancelled reminder.
    await run("event", "add", {
      title: "ID test D",
      date: futureDate,
      time: "16:00", // a free time, so no overlap warning (#84)
    });

    expect(readJson("events.json").find((e) => e.title === "ID test D").id).to.not.equal(eventId);
  });

  it("gives tasks and reminders new IDs from a counter that only goes up (#41)", () => {
    const counters = readJson("counters.json");
    const highest = (file) => Math.max(...readJson(file).map((item) => item.id));

    expect(counters.events).to.equal(highest("events.json"));
    expect(counters.tasks).to.equal(highest("tasks.json"));
    expect(counters.reminders).to.equal(highest("reminders.json"));
  });

  // ---------- Bot startup + reminder delivery ----------

  it("on ready: registers commands with each server and DMs any reminder that is due", async () => {
    // A reminder that came due a minute ago, for the open task.
    expect(taskStore.getTaskById(1)).to.include({ done: false });

    reminderStore.addReminder({
      type: "task",
      itemId: 1,
      title: "Write report",
      remindAt: new Date(Date.now() - 60_000).toISOString(),
      createdBy: assignee.id,
    });

    const client = fakeClient();

    await readyEvent.execute(client); // also starts the reminder scheduler
    await wait(200); // the scheduler's first check runs right away

    expect(client.registered.map((c) => c.name)).to.include.members([
      "calendar",
      "task",
      "reminder",
    ]);

    expect(client.dms).to.have.lengthOf(1);
    expect(client.dms[0]).to.include({ to: assignee.id });

    expect(client.dms[0].text)
      .to.include("Reminder: Write report")
      .and.include("Type:** task")
      .and.include(`Jun 16, ${nextYear} at 6:30 PM`)
      .and.include("ID:** 1");

    const due = readJson("reminders.json").find((r) => r.createdBy === assignee.id);
    expect(due.sent).to.equal(true);
  });

  it("/event edit rejects moving an event onto a skipped time", async () => {
    await run("event", "add", {
      title: "Early run",
      date: "2030-03-09",
      time: "02:30",
    });

    const id = readJson("events.json").find((e) => e.title === "Early run").id;

    const reply = textOf(await run("event", "edit", { id, date: "2030-03-10" }));

    expect(reply).to.include("doesn't exist");
    expect(readJson("events.json").find((e) => e.id === id).date).to.equal("2030-03-09");

    await run("event", "delete", { id }); // leave the event list as later tests expect
  });

  // ---------- Repeating events ----------
  // (at the end so the event IDs earlier tests expect don't change)

  it("/event add with repeat shows the event on every matching day", async () => {
    // Mondays in January 2030: 7, 14, 21, 28
    const reply = textOf(
      await run("event", "add", {
        title: "Weekly sync",
        date: "2030-01-07",
        time: "10:00",
        repeat: "weekly",
        until: "2030-01-21",
      })
    );

    expect(reply).to.include("Event added").and.include("Repeats:** Every week until 2030-01-21");

    const saved = readJson("events.json").find((e) => e.title === "Weekly sync");
    expect(saved).to.include({ repeat: "weekly", until: "2030-01-21" });

    expect(textOf(await run("day", null, { date: "2030-01-14" }))).to.include("Weekly sync");
    expect(textOf(await run("day", null, { date: "2030-01-15" }))).to.not.include("Weekly sync");
    expect(textOf(await run("day", null, { date: "2030-01-28" }))).to.not.include("Weekly sync"); // after until

    // Month view marks Jan 7, 14 and 21 with •
    const month = textOf(await run("calendar", null, { month: 1, year: 2030 }));

    expect(month).to.include("  7•").and.include(" 14•").and.include(" 21•");
    expect(month).to.not.include(" 28•");

    const list = textOf(await run("event", "list"));
    expect(list).to.include("Weekly sync · 🔁 Every week until 2030-01-21");
  });

  it("/event add with repeat yearly shows a birthday every year", async () => {
    const reply = textOf(
      await run("event", "add", {
        title: "Sam's birthday",
        date: "2030-05-20",
        time: "00:00",
        repeat: "yearly",
      })
    );

    expect(reply).to.include("Repeats:** Every year");
    expect(textOf(await run("calendar", null, { month: 5, year: 2035 }))).to.include(" 20•");
    expect(textOf(await run("day", null, { date: "2031-05-20" }))).to.include("Sam's birthday");

    const id = readJson("events.json").find((e) => e.title === "Sam's birthday").id;
    await run("event", "delete", { id });
  });

  it("/event add rejects bad repeat settings", async () => {
    const before = textOf(
      await run("event", "add", {
        title: "X",
        date: "2030-02-10",
        time: "10:00",
        repeat: "daily",
        until: "2030-02-01",
      })
    );

    expect(before).to.include("can't be before");

    const noRepeat = textOf(
      await run("event", "add", {
        title: "X",
        date: "2030-02-10",
        time: "10:00",
        until: "2030-03-01",
      })
    );

    expect(noRepeat).to.include("Pick how often it repeats");

    const badDate = textOf(
      await run("event", "add", {
        title: "X",
        date: "2030-02-10",
        time: "10:00",
        repeat: "daily",
        until: "soon",
      })
    );

    expect(badDate).to.include("not a valid until date");
    expect(readJson("events.json").filter((e) => e.title === "X")).to.be.empty;
  });

  it("/event edit can change or stop a repeat, and delete removes the whole series", async () => {
    const id = readJson("events.json").find((e) => e.title === "Weekly sync").id;

    expect(textOf(await run("event", "edit", { id, until: "none" }))).to.include(
      "Repeats:** Every week\n"
    );

    expect(readJson("events.json").find((e) => e.id === id).until).to.equal(null);

    await run("event", "edit", { id, repeat: "monthly", until: "2030-06-30" });

    const stop = textOf(await run("event", "edit", { id, repeat: "none" }));

    expect(stop).to.include("Changed: repeat").and.not.include("Repeats:");
    expect(readJson("events.json").find((e) => e.id === id)).to.include({
      repeat: null,
      until: null,
    });

    const del = textOf(await run("event", "delete", { id }));
    expect(del).to.include("Event deleted");
  });

  // ---------- RSVPs with reactions ----------

  it("/event add reacts ✅ 🤔 ❌ and reactions save, change, and remove RSVPs", async () => {
    const reactionAdd = require("../src/events/messageReactionAdd").default;
    const reactionRemove = require("../src/events/messageReactionRemove").default;

    // A fake "Event added!" message that records the bot's reactions.
    const removed = [];

    const message = {
      id: "msg-1",
      channelId: "chan-1",
      partial: false,
      reacted: [],
      async react(emoji) {
        message.reacted.push(emoji);
      },
      reactions: {
        cache: new Map(
          ["✅", "🤔", "❌"].map((e) => [
            e,
            { users: { remove: async (id) => removed.push([e, id]) } },
          ])
        ),
      },
    };

    const interaction = fakeInteraction("event", "add", {
      title: "Game night",
      date: futureDate,
      time: "19:00",
    });

    interaction.fetchReply = async () => message;

    await handleInteraction(interaction);

    expect(textOf(interaction.replies[0])).to.include("React to RSVP");
    expect(message.reacted).to.deep.equal(["✅", "🤔", "❌"]);

    const id = readJson("events.json").find((e) => e.title === "Game night").id;

    expect(readJson("events.json").find((e) => e.id === id)).to.include({
      messageId: "msg-1",
    });

    const react = (handler, emoji, user) =>
      handler.execute({ emoji: { name: emoji }, message }, user);

    const alex = { id: "200000000000000001", bot: false };
    const sam = { id: "200000000000000002", bot: false };

    const rsvps = () => readJson("events.json").find((e) => e.id === id).rsvps ?? {};

    await react(reactionAdd, "✅", alex);
    await react(reactionAdd, "🤔", sam);
    await react(reactionAdd, "✅", { id: "bot", bot: true }); // the bot's own reaction doesn't count
    await react(reactionAdd, "🎉", sam); // not an RSVP emoji

    expect(rsvps()).to.deep.equal({
      [alex.id]: "going",
      [sam.id]: "maybe",
    });

    // Alex switches to ❌: the bot takes off Alex's ✅ and 🤔, and the answer changes.
    await react(reactionAdd, "❌", alex);

    expect(removed).to.deep.include(["✅", alex.id]);

    await react(reactionRemove, "✅", alex); // Discord reports the ✅ the bot just removed.
    expect(rsvps()[alex.id]).to.equal("no");

    // /event who lists people without pinging them.
    const who = await run("event", "who", { id });

    expect(who.content)
      .to.include(`🤔 Maybe (1):** <@${sam.id}>`)
      .and.include(`Can't make it (1):** <@${alex.id}>`);

    expect(who.content).to.include("✅ Going (0):** nobody yet");
    expect(who.allowedMentions).to.deep.equal({ parse: [] });

    // Taking a reaction off removes the RSVP.
    await react(reactionRemove, "🤔", sam);
    expect(rsvps()).to.deep.equal({ [alex.id]: "no" });

    await run("event", "delete", { id });
  });

  it("/event who explains when an event has no RSVP message", async () => {
    await run("event", "add", {
      title: "Old style",
      date: futureDate,
      time: "08:00",
    });

    const id = readJson("events.json").find((e) => e.title === "Old style").id;
    const who = await run("event", "who", { id });

    expect(who.content).to.include("nobody yet").and.include("no message to react to");
    expect(textOf(await run("event", "who", { id: 9999 }))).to.include("no event with ID 9999");

    await run("event", "delete", { id });
  });
});