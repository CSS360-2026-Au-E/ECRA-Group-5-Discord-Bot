import {
  LabelBuilder,
  ModalBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  userMention,
} from "discord.js";
import * as cal from "./calendar";
import { addTask, getTaskById, getTasks, setTaskDone, updateTask } from "./taskStore";
import { canChangeTask, noPermissionReply } from "./permissions";
import { DEFAULT_PRIORITY, PRIORITY_CHOICES, priorityLabel, priorityRank } from "./priority";
import { paginate, pageButtons, pageFooter } from "./pagination";

// How many people one task can be assigned to.
const MAX_ASSIGNEES = 5;

// /task add title:Write sprint report due:2026-11-03 time:17:00 assignee:@Sarah
// /task add title:Demo prep due:2026-11-05 time:09:30 assignee:@Sarah assignee2:@Cam assignee3:@Zad
// /task complete id:4
// /task complete id:4 undo:true
// /task edit id:4 due:2026-11-06 add_assignee:@Cam
// /task list
// /task form          -> pop-up form to add a task (issue #79)
// /task form id:4     -> pop-up form to edit task 4, filled in with its details
export const taskCommand = {
  data: new SlashCommandBuilder()
    .setName("task")
    .setDescription("Tasks and to-dos")
    .addSubcommand((sub) => {
      sub
        .setName("add")
        .setDescription("Add a task")
        .addStringOption((o) =>
          o.setName("title").setDescription("What needs doing, e.g. Write sprint report").setRequired(true)
        )
        .addStringOption((o) =>
          o.setName("due").setDescription("Due date as YYYY-MM-DD, e.g. 2026-11-03").setRequired(true)
        )
        .addStringOption((o) =>
          o.setName("time").setDescription("Due time as HH:MM, 24-hour Pacific, e.g. 17:00").setRequired(true)
        )
        .addUserOption((o) =>
          o.setName("assignee").setDescription("Who the task is for").setRequired(true)
        )
        .addStringOption((o) =>
          o
            .setName("priority")
            .setDescription("How urgent the task is (default: Medium)")
            .addChoices(...PRIORITY_CHOICES)
        );

      // Extra optional assignees: assignee2, assignee3, ...
      for (let i = 2; i <= MAX_ASSIGNEES; i++) {
        sub.addUserOption((o) =>
          o.setName(`assignee${i}`).setDescription("Another person the task is for (optional)")
        );
      }
      return sub;
    })
    .addSubcommand((sub) =>
      sub
        .setName("complete")
        .setDescription("Mark a past or upcoming task as done")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Task ID, shown when the task was added").setRequired(true)
        )
        .addBooleanOption((o) =>
          o.setName("undo").setDescription("Mark the task as not done instead")
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("edit")
        .setDescription("Change a task. Leave an option blank to keep it.")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Task ID, shown when the task was added").setRequired(true)
        )
        .addStringOption((o) => o.setName("title").setDescription("New title"))
        .addStringOption((o) => o.setName("due").setDescription("New due date as YYYY-MM-DD"))
        .addStringOption((o) => o.setName("time").setDescription("New due time as HH:MM, 24-hour Pacific"))
        .addStringOption((o) =>
          o.setName("priority").setDescription("New priority").addChoices(...PRIORITY_CHOICES)
        )
        .addUserOption((o) => o.setName("add_assignee").setDescription("Someone to add to the task"))
        .addUserOption((o) => o.setName("remove_assignee").setDescription("Someone to take off the task"))
    )
    .addSubcommand((sub) =>
      sub.setName("list").setDescription("Show the tasks assigned to you")
    )
    .addSubcommand((sub) =>
      sub
        .setName("form")
        .setDescription("Add or edit a task with a pop-up form")
        .addIntegerOption((o) =>
          o.setName("id").setDescription("Task ID to edit (leave blank to add a new task)")
        )
    ),

  async execute(interaction) {
    switch (interaction.options.getSubcommand()) {
      case "add":
        return handleAdd(interaction);
      case "complete":
        return handleComplete(interaction);
      case "edit":
        return handleEdit(interaction);
      case "list":
        return handleList(interaction);
      case "form":
        return handleForm(interaction);
    }
  },
};

// /task add
async function handleAdd(interaction) {
  const title = interaction.options.getString("title").trim();
  const due = interaction.options.getString("due").trim();
  const time = cal.normalizeTime(interaction.options.getString("time").trim());

  // Collect everyone picked, skipping empty slots and duplicates.
  const assigneeIds = [];
  for (let i = 1; i <= MAX_ASSIGNEES; i++) {
    const user = interaction.options.getUser(i === 1 ? "assignee" : `assignee${i}`);
    if (user && !assigneeIds.includes(user.id)) assigneeIds.push(user.id);
  }

  if (!title) {
    return interaction.reply({ content: "The task needs a title.", ephemeral: true });
  }
  if (!cal.isValidDate(due)) {
    return interaction.reply({
      content: `"${due}" is not a valid date. Use YYYY-MM-DD, e.g. 2026-11-03.`,
      ephemeral: true,
    });
  }
  if (!time) {
    return interaction.reply({
      content: "That is not a valid time. Use 24-hour HH:MM, e.g. 17:00.",
      ephemeral: true,
    });
  }
  // Times skipped when clocks spring forward don't exist (daylight saving)
  const skipped = cal.skippedTimeError(due, time);
  if (skipped) {
    return interaction.reply({ content: skipped, ephemeral: true });
  }

  const dueAt = dueDateTime(due, time);
  if (dueAt < cal.now()) {
    return interaction.reply({ content: "That due time has already passed.", ephemeral: true });
  }

  const saved = addTask({
    guildId: interaction.guildId,
    title,
    due,
    time,
    assigneeIds,
    priority: interaction.options.getString("priority"),
    createdBy: interaction.user.username,
    createdById: interaction.user.id,
  });

  return interaction.reply(`📝 **Task added!**\n${taskDetails(saved)}`);
}

// /task complete
async function handleComplete(interaction) {
  const id = interaction.options.getInteger("id");
  const undo = interaction.options.getBoolean("undo") ?? false;

  const existing = getTaskById(id, interaction.guildId);
  if (!existing) {
    return interaction.reply({ content: `There is no task with ID ${id}.`, ephemeral: true });
  }
  if (!canChangeTask(existing, interaction)) {
    return interaction.reply(noPermissionReply(undo ? "reopen" : "complete", "task"));
  }

  const task = setTaskDone(id, !undo);

  return interaction.reply(
    undo
      ? `↩️ **Task reopened:** ${task.title} (ID ${task.id})`
      : `✅ **Task complete:** ${task.title} (ID ${task.id})`
  );
}

// /task edit
async function handleEdit(interaction) {
  const id = interaction.options.getInteger("id");
  const task = getTaskById(id, interaction.guildId);

  if (!task) {
    return interaction.reply({
      content: `There is no task with ID ${id}.`,
      ephemeral: true,
    });
  }

  if (!canChangeTask(task, interaction)) {
    return interaction.reply(noPermissionReply("edit", "task"));
  }
  
  const changes = {};

  const title = interaction.options.getString("title")?.trim();
  if (title) changes.title = title;

  const priority = interaction.options.getString("priority");
  if (priority) changes.priority = priority;

  const dateTimeResult = getDateTimeChanges(interaction, task);
  if (dateTimeResult.error) {
    return interaction.reply({
      content: dateTimeResult.error,
      ephemeral: true,
    });
  }
  Object.assign(changes, dateTimeResult.changes);

  const assigneeResult = getAssigneeChanges(interaction, task);
  if (assigneeResult.error) {
    return interaction.reply({
      content: assigneeResult.error,
      ephemeral: true,
    });
  }
  Object.assign(changes, assigneeResult.changes);

  const changedFields = Object.keys(changes);
  if (changedFields.length === 0) {
    return interaction.reply({
      content: "Nothing to change. Fill in at least one option besides the ID.",
      ephemeral: true,
    });
  }

  const updated = updateTask(id, changes);

  // Past due dates are allowed when editing, but we warn about them.
  // TODO: decide later whether this should stay a warning or become an error.
  let warning = "";
  if ((changes.due || changes.time) && dueDateTime(updated.due, updated.time) < cal.now()) {
    warning = "\n⚠️ The new due time has already passed.";
  }

  return interaction.reply(
    `✏️ **Task updated!** Changed: ${changedFields.join(", ")}\n${taskDetails(updated)}${warning}`
  );
}

// Validate and collect any due-date or time changes.
function getDateTimeChanges(interaction, task) {
  const changes = {};

  const due = interaction.options.getString("due")?.trim();
  if (due) {
    if (!cal.isValidDate(due)) {
      return {
        error: `"${due}" is not a valid date. Use YYYY-MM-DD, e.g. 2026-11-03.`,
      };
    }
    changes.due = due;
  }

  const timeText = interaction.options.getString("time")?.trim();
  if (timeText) {
    const time = cal.normalizeTime(timeText);
    if (!time) {
      return {
        error: "That is not a valid time. Use 24-hour HH:MM, e.g. 17:00.",
      };
    }
    changes.time = time;
  }

  // The new due date and time together must exist (daylight saving)
  if (changes.due || changes.time) {
    const skipped = cal.skippedTimeError(changes.due ?? task.due, changes.time ?? task.time);
    if (skipped) return { error: skipped };
  }

  return { changes };
}

// Collect and validate any assignee additions or removals.
function getAssigneeChanges(interaction, task) {
  const added = interaction.options.getUser("add_assignee");
  const removed = interaction.options.getUser("remove_assignee");

  if (!added && !removed) {
    return { changes: {} };
  }

  let assigneeIds = [...task.assigneeIds];

  if (added && !assigneeIds.includes(added.id)) {
    assigneeIds.push(added.id);
  }

  if (removed) {
    assigneeIds = assigneeIds.filter((userId) => userId !== removed.id);
  }

  if (assigneeIds.length === 0) {
    return {
      error: "A task needs at least one assignee. Add someone else before removing the last person.",
    };
  }

  if (assigneeIds.length > MAX_ASSIGNEES) {
    return {
      error: `A task can have at most ${MAX_ASSIGNEES} assignees.`,
    };
  }

  return { changes: { assigneeIds } };
}

// The due date and time of a task as a Pacific-time Luxon date
function dueDateTime(due, time) {
  return cal.atTime(due, time);
}

// The lines shown after a task is added or edited
function taskDetails(task) {
  return (
    `**Title:** ${task.title}\n` +
    `**Due:** ${dueDateTime(task.due, task.time).toFormat("ccc, LLL d, yyyy 'at' h:mm a ZZZZ")}\n` +
    `**Priority:** ${priorityLabel(task)}\n` +
    `**Assigned to:** ${task.assigneeIds.map((userId) => userMention(userId)).join(", ")}\n` +
    `**Task ID:** ${task.id}`
  );
}

// The tasks one user is assigned to in one server (issue #60).
// Open tasks come first, then finished ones. Within each group, higher
// priority comes first, and tasks with the same priority are soonest due first.
export function tasksAssignedTo(tasks, userId) {
  const dueAt = (t) => dueDateTime(t.due, t.time).toMillis();
  return tasks
    .filter((t) => (t.assigneeIds ?? []).includes(userId))
    .sort(
      (a, b) =>
        Number(a.done) - Number(b.done) ||
        priorityRank(a) - priorityRank(b) ||
        dueAt(a) - dueAt(b)
    );
}

// /task list
// Only the person who ran it sees the reply, since it is their own list.
// Long lists are split into pages with Previous and Next buttons (issue #77).
async function handleList(interaction) {
  return interaction.reply({
    ...taskListPage(interaction.guildId, interaction.user.id, 1),
    ephemeral: true,
  });
}

// One page of a user's task list, with its page buttons.
// The sorting from tasksAssignedTo (open first, then priority, then due date)
// stays the same on every page.
export function taskListPage(guildId, userId, page) {
  const mine = tasksAssignedTo(getTasks(guildId), userId);
  if (mine.length === 0) {
    return { content: "📭 You have no tasks assigned to you.", components: [] };
  }

  const shown = paginate(mine, page);
  const lines = shown.items.map((t) => {
    const due = dueDateTime(t.due, t.time).toFormat("ccc, LLL d 'at' h:mm a");
    return `${t.done ? "✅" : "⬜"} **ID ${t.id}** · ${priorityLabel(t)} · due ${due} · ${t.title}`;
  });
  return {
    content:
      `📋 **Tasks assigned to you**\n${lines.join("\n")}\n` +
      pageFooter(shown.page, shown.totalPages, mine.length),
    components: pageButtons("task", shown.page, shown.totalPages, userId),
  };
}

// ---------------------------------------------------------------------------
// /task form: add or edit a task through a pop-up form (issue #79)
// ---------------------------------------------------------------------------

// The longest text each text box accepts.
export const TASK_FORM_LIMITS = { title: 100, due: 10, time: 5 };

// The id saved on the form: "taskform:new" or "taskform:4"
export function taskFormId(taskId) {
  return `taskform:${taskId ?? "new"}`;
}

// Reads a form id back into the task ID (null for a new task),
// or returns undefined if it isn't a task form id.
export function parseTaskFormId(customId) {
  const parts = String(customId).split(":");
  if (parts.length !== 2 || parts[0] !== "taskform") return undefined;
  if (parts[1] === "new") return null;
  const id = Number(parts[1]);
  return Number.isInteger(id) ? id : undefined;
}

// The pop-up form. A form holds at most 5 fields, which is exactly what a
// task needs: title, due date, due time, priority (dropdown) and assignees
// (member picker). When editing, every field starts filled in.
export function buildTaskForm(task) {
  const textBox = (id, label, placeholder, value) => {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(TASK_FORM_LIMITS[id])
      .setPlaceholder(placeholder);
    if (value) input.setValue(String(value));
    return new LabelBuilder().setLabel(label).setTextInputComponent(input);
  };

  const currentPriority = task?.priority ?? DEFAULT_PRIORITY;
  const priority = new StringSelectMenuBuilder()
    .setCustomId("priority")
    .setRequired(true)
    .addOptions(
      PRIORITY_CHOICES.map((choice) => ({
        label: choice.name,
        value: choice.value,
        default: choice.value === currentPriority,
      }))
    );

  const assignees = new UserSelectMenuBuilder()
    .setCustomId("assignees")
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(MAX_ASSIGNEES)
    .setPlaceholder("Pick who the task is for");
  if (task?.assigneeIds?.length) assignees.setDefaultUsers(task.assigneeIds);

  return new ModalBuilder()
    .setCustomId(taskFormId(task?.id))
    .setTitle(task ? `Edit task ${task.id}` : "New task")
    .addLabelComponents(
      textBox("title", "Title", "Write sprint report", task?.title),
      textBox("due", "Due date (YYYY-MM-DD)", "2026-12-20", task?.due),
      textBox("time", "Due time (24-hour HH:MM, Pacific)", "17:00", task?.time),
      new LabelBuilder()
        .setLabel("Priority")
        .setStringSelectMenuComponent(priority),
      new LabelBuilder()
        .setLabel(`Assignees (up to ${MAX_ASSIGNEES})`)
        .setUserSelectMenuComponent(assignees)
    );
}

// /task form
// Opens the form. When editing, it first checks the task exists and that
// this user is allowed to change it, so nobody fills out a form for nothing.
async function handleForm(interaction) {
  const id = interaction.options.getInteger("id");

  let task = null;
  if (id !== null) {
    task = getTaskById(id, interaction.guildId);
    if (!task) {
      return interaction.reply({ content: `There is no task with ID ${id}.`, ephemeral: true });
    }
    if (!canChangeTask(task, interaction)) {
      return interaction.reply(noPermissionReply("edit", "task"));
    }
  }

  return interaction.showModal(buildTaskForm(task));
}

// Reads and checks what the user entered in the form.
// Returns { error } with a message, or { values } with the cleaned-up values.
export function readTaskForm(fields) {
  const text = (id) => (fields.getTextInputValue(id) ?? "").trim();
  const title = text("title");
  const due = text("due");
  const time = cal.normalizeTime(text("time"));

  if (!title) return { error: "The task needs a title." };
  if (!cal.isValidDate(due)) {
    return { error: `"${due}" is not a valid date. Use YYYY-MM-DD, e.g. 2026-11-03.` };
  }
  if (!time) return { error: "That is not a valid time. Use 24-hour HH:MM, e.g. 17:00." };
  const skipped = cal.skippedTimeError(due, time);
  if (skipped) return { error: skipped };

  const priority = fields.getStringSelectValues("priority")?.[0] ?? DEFAULT_PRIORITY;
  if (!PRIORITY_CHOICES.some((choice) => choice.value === priority)) {
    return { error: "Please pick High, Medium, or Low for the priority." };
  }

  const users = fields.getSelectedUsers("assignees");
  const assigneeIds = users ? [...new Set(users.keys())] : [];
  if (assigneeIds.length === 0) return { error: "A task needs at least one assignee." };
  if (assigneeIds.length > MAX_ASSIGNEES) {
    return { error: `A task can have at most ${MAX_ASSIGNEES} assignees.` };
  }

  return { values: { title, due, time, priority, assigneeIds } };
}

// Runs when someone presses Submit on the task form.
export async function handleTaskFormSubmit(interaction) {
  const taskId = parseTaskFormId(interaction.customId);
  if (taskId === undefined) return;

  const privately = (content) => interaction.reply({ content, ephemeral: true });
  const { error, values } = readTaskForm(interaction.fields);
  if (error) return privately(`${error}\nNothing was saved. Run /task form again to try again.`);

  // Adding a new task: same rules as /task add
  if (taskId === null) {
    if (dueDateTime(values.due, values.time) < cal.now()) {
      return privately("That due time has already passed.\nNothing was saved.");
    }
    const saved = addTask({
      guildId: interaction.guildId,
      ...values,
      createdBy: interaction.user.username,
      createdById: interaction.user.id,
    });
    return interaction.reply(`📝 **Task added!**\n${taskDetails(saved)}`);
  }

  // Editing a task: check again, in case it was deleted while the form was open
  const task = getTaskById(taskId, interaction.guildId);
  if (!task) return privately(`There is no task with ID ${taskId}.`);
  if (!canChangeTask(task, interaction)) {
    return interaction.reply(noPermissionReply("edit", "task"));
  }

  // Only list the fields the user actually changed
  const same = (key) =>
    key === "assigneeIds"
      ? [...values.assigneeIds].sort().join() === [...(task.assigneeIds ?? [])].sort().join()
      : values[key] === (task[key] ?? (key === "priority" ? DEFAULT_PRIORITY : null));
  const changedFields = Object.keys(values).filter((key) => !same(key));
  if (changedFields.length === 0) {
    return privately("Nothing changed, so the task was left as it was.");
  }

  const changes = Object.fromEntries(changedFields.map((key) => [key, values[key]]));
  const updated = updateTask(task.id, changes);

  // Past due dates are allowed when editing, with a warning (same as /task edit)
  let warning = "";
  if ((changes.due || changes.time) && dueDateTime(updated.due, updated.time) < cal.now()) {
    warning = "\n⚠️ The new due time has already passed.";
  }

  const names = changedFields.map((key) => (key === "assigneeIds" ? "assignees" : key));
  return interaction.reply(
    `✏️ **Task updated!** Changed: ${names.join(", ")}\n${taskDetails(updated)}${warning}`
  );
}