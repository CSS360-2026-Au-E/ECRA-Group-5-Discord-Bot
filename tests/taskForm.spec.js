// Tests for issue #79: adding and editing tasks with a pop-up form.
const { expect } = require("chai");
const taskStore = require("../src/helpers/taskStore");
const {
  buildTaskForm,
  taskFormId,
  parseTaskFormId,
  readTaskForm,
  handleTaskFormSubmit,
} = require("../src/helpers/taskCommand");

const GUILD = "task-form-test-guild";
const OWNER = { id: "100000000000000011", username: "owner" };
const MATE = { id: "100000000000000012", username: "mate" };
const STRANGER = { id: "100000000000000019", username: "stranger" };

// Pretend form answers, like Discord's interaction.fields.
// assignees is a list of user IDs; Discord gives back a Collection (a Map).
function fields({ title = "", due = "", time = "", priority, assignees = [] }) {
  const text = { title, due, time };
  return {
    getTextInputValue: (id) => text[id] ?? "",
    getStringSelectValues: () => (priority ? [priority] : []),
    getSelectedUsers: () =>
      assignees.length ? new Map(assignees.map((id) => [id, { id }])) : null,
  };
}

// A pretend "Submit" on the form. Replies are collected so tests can read them.
function submit(customId, values, user = OWNER) {
  const replies = [];
  const interaction = {
    customId,
    guildId: GUILD,
    user,
    memberPermissions: null,
    fields: fields(values),
    reply: async (message) => {
      replies.push(typeof message === "string" ? { content: message } : message);
    },
  };
  return handleTaskFormSubmit(interaction).then(() => replies);
}

const nextYear = new Date().getFullYear() + 1;
const goodForm = {
  title: "Write sprint report",
  due: `${nextYear}-01-12`,
  time: "17:00",
  priority: "high",
  assignees: [OWNER.id, MATE.id],
};

describe("Task form (issue #79)", function () {
  let savedTasks;

  before(() => {
    try {
      savedTasks = taskStore.getTasks();
    } catch {
      savedTasks = [];
    }
  });

  beforeEach(() => {
    taskStore.saveTasks([]);
  });

  after(() => {
    taskStore.saveTasks(savedTasks);
  });

  it("form ids round-trip, and other ids are ignored", () => {
    expect(parseTaskFormId(taskFormId())).to.equal(null);
    expect(parseTaskFormId(taskFormId(4))).to.equal(4);
    expect(parseTaskFormId("eventform:new:-:-")).to.equal(undefined);
    expect(parseTaskFormId("taskform:abc")).to.equal(undefined);
  });

  it("builds a valid form with title, due date, time, priority, and assignees", () => {
    const json = buildTaskForm(null).toJSON();
    expect(json.title).to.equal("New task");
    expect(json.components).to.have.length(5);

    const ids = json.components.map((label) => label.component.custom_id);
    expect(ids).to.deep.equal(["title", "due", "time", "priority", "assignees"]);

    const assignees = json.components[4].component;
    expect(assignees.min_values).to.equal(1);
    expect(assignees.max_values).to.equal(5);
  });

  it("fills in the form with an existing task's details when editing", () => {
    const task = {
      id: 7,
      title: "Demo prep",
      due: `${nextYear}-02-01`,
      time: "09:30",
      priority: "low",
      assigneeIds: [MATE.id],
    };
    const json = buildTaskForm(task).toJSON();
    expect(json.title).to.equal("Edit task 7");
    expect(json.components[0].component.value).to.equal("Demo prep");

    const priority = json.components[3].component.options.find((o) => o.default);
    expect(priority.value).to.equal("low");
    expect(json.components[4].component.default_values).to.deep.equal([
      { id: MATE.id, type: "user" },
    ]);
  });

  it("checks the required fields before anything is saved", () => {
    expect(readTaskForm(fields({ ...goodForm, title: "  " })).error).to.include("title");
    expect(readTaskForm(fields({ ...goodForm, due: "2027-02-30" })).error).to.include("not a valid date");
    expect(readTaskForm(fields({ ...goodForm, time: "25:00" })).error).to.include("not a valid time");
    expect(readTaskForm(fields({ ...goodForm, assignees: [] })).error).to.include("at least one assignee");
    expect(readTaskForm(fields(goodForm)).values).to.include({ title: "Write sprint report", priority: "high" });
  });

  it("adds a task from the form and confirms it", async () => {
    const [reply] = await submit(taskFormId(), goodForm);
    expect(reply.content).to.include("Task added").and.include("🔴 High");
    expect(reply.content).to.include(`<@${OWNER.id}>`).and.include(`<@${MATE.id}>`);

    const [saved] = taskStore.getTasks(GUILD);
    expect(saved).to.include({ title: "Write sprint report", priority: "high", createdById: OWNER.id });
    expect(saved.assigneeIds).to.deep.equal([OWNER.id, MATE.id]);
  });

  it("defaults to Medium when no priority is picked", async () => {
    await submit(taskFormId(), { ...goodForm, priority: undefined });
    expect(taskStore.getTasks(GUILD)[0].priority).to.equal("medium");
  });

  it("refuses a new task that is already past due, and saves nothing", async () => {
    const [reply] = await submit(taskFormId(), { ...goodForm, due: "2020-01-01" });
    expect(reply.ephemeral).to.equal(true);
    expect(reply.content).to.include("already passed");
    expect(taskStore.getTasks(GUILD)).to.have.length(0);
  });

  it("edits a task and lists only the fields that changed", async () => {
    await submit(taskFormId(), goodForm);
    const id = taskStore.getTasks(GUILD)[0].id;

    const [reply] = await submit(taskFormId(id), { ...goodForm, priority: "low", assignees: [MATE.id] });
    expect(reply.content).to.include("Task updated").and.include("Changed: priority, assignees");

    const updated = taskStore.getTaskById(id, GUILD);
    expect(updated.priority).to.equal("low");
    expect(updated.assigneeIds).to.deep.equal([MATE.id]);
  });

  it("says so when an edit changes nothing", async () => {
    await submit(taskFormId(), goodForm);
    const id = taskStore.getTasks(GUILD)[0].id;

    const [reply] = await submit(taskFormId(id), goodForm);
    expect(reply.ephemeral).to.equal(true);
    expect(reply.content).to.include("Nothing changed");
  });

  it("only lets the creator, an assignee, or a moderator edit through the form", async () => {
    await submit(taskFormId(), { ...goodForm, assignees: [OWNER.id] });
    const id = taskStore.getTasks(GUILD)[0].id;

    const [reply] = await submit(taskFormId(id), { ...goodForm, title: "Hijacked" }, STRANGER);
    expect(reply.ephemeral).to.equal(true);
    expect(reply.content).to.include("don't have permission");
    expect(taskStore.getTaskById(id, GUILD).title).to.equal("Write sprint report");
  });

  it("works with the existing task storage (tasks from the form show up by ID)", async () => {
    await submit(taskFormId(), goodForm);
    const saved = taskStore.getTasks(GUILD)[0];
    expect(taskStore.getTaskById(saved.id, GUILD)).to.deep.equal(saved);
    expect(saved).to.include({ guildId: GUILD, done: false });
  });
});