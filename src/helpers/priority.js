// Task priority levels (issue #44).

export const DEFAULT_PRIORITY = "medium";

// How each priority is shown to users.
export const PRIORITY_LABELS = {
  high: "🔴 High",
  medium: "🟡 Medium",
  low: "🟢 Low",
};

// The choices for the slash command's priority option (a dropdown in Discord).
export const PRIORITY_CHOICES = [
  { name: "High", value: "high" },
  { name: "Medium", value: "medium" },
  { name: "Low", value: "low" },
];

// A task's priority as text, e.g. "🔴 High".
// Tasks saved before priorities existed count as the default (Medium).
export function priorityLabel(task) {
  return PRIORITY_LABELS[task.priority] ?? PRIORITY_LABELS[DEFAULT_PRIORITY];
}

// A number for sorting by priority: high is 0, medium 1, low 2.
// Tasks saved before priorities existed count as the default (Medium).
const PRIORITY_ORDER = ["high", "medium", "low"];
export function priorityRank(task) {
  const rank = PRIORITY_ORDER.indexOf(task.priority);
  return rank === -1 ? PRIORITY_ORDER.indexOf(DEFAULT_PRIORITY) : rank;
}