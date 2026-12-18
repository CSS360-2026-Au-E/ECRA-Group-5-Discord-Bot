# Release Notes

## v2.1 (December 17, 2026)

The third sprint: pop-up forms, your own time zone, event end times with overlap warnings, and pages for long lists.

### New features

**Calendar**
- `/timezone` lets each user pick their time zone. `/calendar` and `/day` then show events and tasks in that zone, on the right date even when the zone changes the day, with daylight saving following that zone's rules. Users who haven't picked one still see Pacific time. (#86, #91)

**Events**
- `/event form` adds or edits an event with a pop-up form, filled in with the event's details when editing. (#78, #89)
- Events can have an end time, like 14:00–17:00. Events without one last an hour. (#84, #92)
- When a new event overlaps another one, the bot warns you privately and asks whether to add it anyway. Editing an event into an overlap saves the change and shows a warning. (#84, #92)

**Tasks**
- `/task form` adds or edits a task with a pop-up form, including a priority dropdown and a member picker for assignees. (#79, #90)
- `/task list` shows 10 tasks per page with Previous and Next buttons. (#77, #87)

**Reminders**
- `/reminder add` lets you pick the task or event from a dropdown (or enter its ID), then set the date and time in a pop-up form. (#80, #81, #88)
- `/reminder delete` lets you pick the reminder from a dropdown. (#88)
- `/reminder list` shows 10 reminders per page with Previous and Next buttons. (#77, #87)

### Changes
- Removed the leftover MemeBot starter code: the welcome message for new members and the `MEME_URL` and `CHANNEL_NAME` settings. Only `TOKEN` is needed now. (#76, #88)
- Updated discord.js from 14.5.0 to 14.28.1. (#88)

### Development
- New tests for the event and task forms, list pages, overlap checks, and time zones: 149 tests in all. (#87, #89, #90, #91, #92)
- README and SBOM updated for v2.1; the SBOM was regenerated with syft. (#93)

### Known issues
- Times typed for events, tasks, and reminders are still Pacific time, even after picking another zone with `/timezone`.
- `/event form` has no room for an end time, so events added with it last the default hour.
- The fuzzer still finds that `/event add` accepts a blank title, can reply with more than Discord's 2,000-character limit when given very long text, and can echo `@everyone` or `@here` from a title or location.
- An RSVP on a repeating event covers the whole series, not a single date.
- A single date of a repeating event can't be deleted on its own.

### Contributors
Zad, Ilakshi, Hakan, Sarah, and Cam (ECRA Group 5).

## v2.0 (November 29, 2026)

The first full release of the Calendar and Tasks bot: events, tasks, reminders, and the calendar views, built on top of the v1.0 starter bot.

### New features

**Calendar**
- `/day` shows each hour of a day with its events and tasks; `/calendar` marks the days that have events. (#53)
- Daylight saving time is handled correctly: the day clocks spring forward shows 23 hours with 2 AM marked as skipped, the day they fall back shows 25 hours (1 AM PDT and 1 AM PST), and the header says when the change happens. (#71)

**Events**
- `/event list` shows upcoming events and their IDs. (#53)
- Repeating events: every day, every week, every 2 weeks, every month, or every year, with an optional end date. Repeating events show on every date in `/day`, `/calendar`, and `/event list`. (#72)
- RSVPs with reactions: react ✅ 🤔 ❌ on the "Event added!" message, and see who's coming with `/event who`. (#74)
- Only an event's creator or a moderator can edit or delete it. (#59)

**Tasks**
- Task priorities (High, Medium, Low). (#65)
- `/task list` shows the tasks assigned to you, sorted by priority. (#70)
- Only a task's creator, its assignees, or a moderator can change it. (#59)

**Reminders**
- `/reminder list` shows your pending reminders, and `/reminder delete` cancels one. (#68, #69)
- Reminder DMs are more descriptive. (#54)
- Reminders for a repeating event show the date it happens that time. (#72)

**Servers**
- Each Discord server keeps its own events, tasks, and reminders. (#62)

### Bug fixes
- Times that don't exist because of daylight saving (like 2:30 AM on the day clocks spring forward) are rejected instead of quietly moved to 3:30 AM. (#71)
- Reminder confirmations show PST or PDT correctly for the date. (#66)
- Reminder times keep their minutes. (#57)
- IDs are never reused, and reminders for deleted events are cancelled. (#67)
- Task data that fails to load is handled safely instead of being overwritten. (#56)

### Development
- Unit tests, smoke tests, and a fast-check fuzzer (`npm test`, `npm run fuzz`). (#36, #38, #40, #43, #46)
- GitHub Actions workflow to test and deploy. (#58)
- Software bill of materials (SBOM) in SPDX and CycloneDX formats, generated with syft. (#50)
- Architecture guide (`ARCHITECTURE.md`) and code analysis report (`CODE_ANALYSIS.md`). (bot task 4 and task 5 PRs)
- `taskCommand.js` simplified to reduce complexity. (#55)

### Known issues
- The fuzzer finds that `/event add` accepts a blank title, can reply with more than Discord's 2,000-character limit when given very long text, and can echo `@everyone` or `@here` from a title or location.
- An RSVP on a repeating event covers the whole series, not a single date.
- A single date of a repeating event can't be deleted on its own.

### Contributors
Zad, Ilakshi, Hakan, Sarah, and Cam (ECRA Group 5).

## v1.0 (October 30, 2026)

- Starter Discord bot with a welcome message and meme for new members.
- README with project description and team.