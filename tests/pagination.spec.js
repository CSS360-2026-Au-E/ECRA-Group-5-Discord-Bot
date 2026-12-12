// Tests for issue #77: pages for /task list and /reminder list.
const { expect } = require("chai");
const {
  PAGE_SIZE,
  paginate,
  pageButtons,
  pageButtonId,
  parsePageButtonId,
  pageFooter,
} = require("../src/helpers/pagination");
const taskStore = require("../src/helpers/taskStore");
const reminderStore = require("../src/reminders/reminderStore");
const { taskListPage } = require("../src/helpers/taskCommand");
const { reminderListPage } = require("../src/helpers/reminderCommand");

const GUILD = "pagination-test-guild";
const USER = "pagination-test-user";

// The button labels and on/off states from one page's components.
function buttonStates(components) {
  if (components.length === 0) return [];
  return components[0].toJSON().components.map((b) => ({
    label: b.label,
    disabled: Boolean(b.disabled),
    id: b.custom_id,
  }));
}

describe("Pagination helper (issue #77)", function () {
  const items = Array.from({ length: 23 }, (_, i) => i + 1);

  it("shows a limited number of items per page", () => {
    const first = paginate(items, 1);
    expect(first.items).to.have.length(PAGE_SIZE);
    expect(first.items[0]).to.equal(1);
    expect(first.totalPages).to.equal(3);

    const last = paginate(items, 3);
    expect(last.items).to.deep.equal([21, 22, 23]);
  });

  it("never goes past the first or last page", () => {
    expect(paginate(items, 0).page).to.equal(1);
    expect(paginate(items, -5).page).to.equal(1);
    expect(paginate(items, 99).page).to.equal(3);
    expect(paginate(items, 99).items).to.deep.equal([21, 22, 23]);
  });

  it("treats an empty list as one empty page", () => {
    const result = paginate([], 1);
    expect(result.page).to.equal(1);
    expect(result.totalPages).to.equal(1);
    expect(result.items).to.deep.equal([]);
  });

  it("shows the current page and total pages", () => {
    expect(pageFooter(2, 3, 23)).to.equal("Page 2 of 3 · 23 total");
  });

  it("turns off Previous on the first page and Next on the last page", () => {
    const first = buttonStates(pageButtons("task", 1, 3, USER));
    expect(first.map((b) => b.disabled)).to.deep.equal([true, false]);

    const middle = buttonStates(pageButtons("task", 2, 3, USER));
    expect(middle.map((b) => b.disabled)).to.deep.equal([false, false]);

    const last = buttonStates(pageButtons("task", 3, 3, USER));
    expect(last.map((b) => b.disabled)).to.deep.equal([false, true]);
  });

  it("adds no buttons when everything fits on one page", () => {
    expect(pageButtons("task", 1, 1, USER)).to.deep.equal([]);
  });

  it("keeps task and reminder buttons separate and tied to one user", () => {
    const taskId = pageButtonId("task", 2, USER);
    const reminderId = pageButtonId("reminder", 2, USER);
    expect(taskId).to.not.equal(reminderId);
    expect(parsePageButtonId(taskId)).to.deep.equal({ list: "task", page: 2, userId: USER });
    expect(parsePageButtonId(reminderId).list).to.equal("reminder");
    expect(parsePageButtonId("rsvp:yes")).to.equal(null);
    expect(parsePageButtonId("page:task:abc:1")).to.equal(null);
  });
});

describe("/task list and /reminder list pages (issue #77)", function () {
  let savedTasks;
  let savedReminders;

  before(() => {
    savedTasks = taskStore.getTasks();
    savedReminders = reminderStore.getReminders();
  });

  after(() => {
    taskStore.saveTasks(savedTasks);
    reminderStore.saveReminders(savedReminders);
  });

  it("splits /task list into pages and keeps its sorting", () => {
    // 12 open tasks plus 1 finished one: 13 tasks, so 2 pages.
    const tasks = Array.from({ length: 12 }, (_, i) => ({
      id: 1000 + i,
      guildId: GUILD,
      title: `Task ${i + 1}`,
      due: "2027-06-15",
      time: `${String(8 + (i % 10)).padStart(2, "0")}:00`,
      assigneeIds: [USER],
      done: false,
    }));
    tasks.push({
      id: 2000,
      guildId: GUILD,
      title: "Finished task",
      due: "2027-06-01",
      time: "09:00",
      assigneeIds: [USER],
      done: true,
    });
    taskStore.saveTasks(tasks);

    const page1 = taskListPage(GUILD, USER, 1);
    expect(page1.content).to.include("Page 1 of 2 · 13 total");
    expect(page1.content).to.not.include("Finished task");
    expect(buttonStates(page1.components).map((b) => b.disabled)).to.deep.equal([true, false]);

    const page2 = taskListPage(GUILD, USER, 2);
    expect(page2.content).to.include("Page 2 of 2 · 13 total");
    // Finished tasks stay at the end of the list.
    expect(page2.content).to.include("✅ **ID 2000**");
    expect(buttonStates(page2.components).map((b) => b.disabled)).to.deep.equal([false, true]);
  });

  it("splits /reminder list into pages, soonest first", () => {
    const reminders = Array.from({ length: 11 }, (_, i) => ({
      id: 3000 + i,
      guildId: GUILD,
      createdBy: USER,
      type: "task",
      itemId: 1000 + i,
      title: `Reminder ${i + 1}`,
      // Saved out of order on purpose, to check the list sorts them.
      remindAt: `2027-07-${String(20 - i).padStart(2, "0")}T09:00:00.000-07:00`,
      sent: false,
    }));
    reminderStore.saveReminders(reminders);

    const page1 = reminderListPage(GUILD, USER, 1);
    expect(page1.content).to.include("Page 1 of 2 · 11 total");
    // The soonest reminder (July 10, saved last) is shown first.
    const firstLine = page1.content.split("\n")[1];
    expect(firstLine).to.include("ID 3010");

    const page2 = reminderListPage(GUILD, USER, 2);
    expect(page2.content).to.include("Page 2 of 2 · 11 total");
    expect(page2.content).to.include("ID 3000");
    expect(buttonStates(page2.components)[1].id).to.equal(pageButtonId("reminder", 3, USER));
  });

  it("shows one page with no buttons for a short list", () => {
    taskStore.saveTasks([
      {
        id: 4000,
        guildId: GUILD,
        title: "Only task",
        due: "2027-06-15",
        time: "10:00",
        assigneeIds: [USER],
        done: false,
      },
    ]);
    const page = taskListPage(GUILD, USER, 1);
    expect(page.content).to.include("Page 1 of 1 · 1 total");
    expect(page.components).to.deep.equal([]);
  });

  it("still shows the empty message when there is nothing to list", () => {
    taskStore.saveTasks([]);
    reminderStore.saveReminders([]);
    expect(taskListPage(GUILD, USER, 1).content).to.include("You have no tasks");
    expect(reminderListPage(GUILD, USER, 1).content).to.include("You have no pending reminders");
  });
});
