import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

// How many items one page of /task list or /reminder list shows (issue #77).
export const PAGE_SIZE = 10;

// Splits a list into pages and returns the one asked for.
// Page numbers start at 1. A page past either end is moved back to the
// first or last page, so users can never go past the ends.
export function paginate(items, page = 1, pageSize = PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const start = (current - 1) * pageSize;
  return {
    page: current,
    totalPages,
    items: items.slice(start, start + pageSize),
    start,
  };
}

// The "Page X of Y" line under a list.
export function pageFooter(page, totalPages, totalItems) {
  return `Page ${page} of ${totalPages} · ${totalItems} total`;
}

// The id saved on a page button, for example "page:task:2:123456789".
// The list type keeps /task list and /reminder list separate, and the user ID
// makes sure only the person who ran the command can turn its pages.
export function pageButtonId(list, page, userId) {
  return `page:${list}:${page}:${userId}`;
}

// Reads a page button id back into its parts, or returns null if the id
// isn't a page button.
export function parsePageButtonId(customId) {
  const parts = String(customId).split(":");
  if (parts.length !== 4 || parts[0] !== "page") return null;
  const page = Number(parts[2]);
  if (!Number.isInteger(page)) return null;
  return { list: parts[1], page, userId: parts[3] };
}

// The Previous and Next buttons. Previous is turned off on the first page
// and Next is turned off on the last page. A one-page list gets no buttons.
export function pageButtons(list, page, totalPages, userId) {
  if (totalPages <= 1) return [];
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(pageButtonId(list, page - 1, userId))
      .setLabel("◀ Previous")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 1),
    new ButtonBuilder()
      .setCustomId(pageButtonId(list, page + 1, userId))
      .setLabel("Next ▶")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= totalPages)
  );
  return [row];
}
