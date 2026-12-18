# Calendar and Tasks Discord Bot

A Discord bot that helps server members organize events, manage tasks, and keep track of their schedules. Users can view a calendar, create and manage events, assign tasks to other members, and receive reminders through Discord direct messages.

## Features

### Calendar
- View a monthly calendar using `/calendar`.
- Select a month and year to view.
- View a specific day's schedule using `/day`, with its events and tasks in each hour.
- Days with events are marked on the monthly calendar.
- Displays dates and times in Pacific Time, switching between PST and PDT automatically.
- Set your own time zone with `/timezone` to see `/calendar` and `/day` in it. Times you type are still Pacific.
- Handles daylight saving time: the day clocks spring forward shows 23 hours (2 AM is skipped), and the day they fall back shows 25 (1 AM PDT and 1 AM PST).

### Events
- Add events with a title, date, and time.
- Include optional locations and descriptions.
- Give an event an end time to block off a range, like 2:00–5:00 PM. Events without one last an hour.
- If a new event overlaps another one, the bot warns you privately and asks whether to add it anyway. Editing an event into an overlap saves the change and shows a warning.
- Make an event repeat every day, every week, every 2 weeks, every month, or every year (for birthdays and holidays), with an optional end date.
- RSVP by reacting ✅ (going), 🤔 (maybe), or ❌ (can't make it) on the bot's "Event added!" message, and see who's coming with `/event who`.
- See upcoming events with `/event list`.
- Edit existing events.
- Delete events (deleting a repeating event deletes every date of it).
- Only the event's creator or a moderator can edit or delete it.
- Times that don't exist because of daylight saving (like 2:30 AM on the day clocks spring forward) are rejected.
- Each event has a unique ID.

### Tasks
- Create tasks with a title, due date, and time.
- Assign tasks to one or more Discord users.
- Give tasks a priority: High, Medium, or Low.
- See the tasks assigned to you with `/task list`.
- Edit existing tasks and manage assignees.
- Mark tasks as complete.
- Reopen completed tasks.
- Only the task's creator, its assignees, or a moderator can change it.
- Each task has a unique ID.

### Reminders
- Create reminders for existing tasks and events.
- See your pending reminders with `/reminder list`.
- Cancel one of your reminders with `/reminder delete`.
- Receive reminders through Discord direct messages.
- Reminders are checked automatically by the bot.
- Reminders for deleted events and completed tasks are skipped.
- A reminder for a repeating event shows the date it happens that time.

### Servers
- Each Discord server has its own events, tasks, and reminders.

## Usage

The bot uses Discord slash commands. Type `/` in a server where the bot is installed to view the available commands.

| Command | Purpose |
|---|---|
| `/calendar` | View a monthly calendar. |
| `/day` | View a specific day's schedule. |
| `/timezone` | Set the time zone `/calendar` and `/day` use for you. |
| `/event add` | Create an event, optionally repeating or with an end time. Warns about overlaps. React ✅ 🤔 ❌ on the reply to RSVP. |
| `/event list` | See upcoming events and their IDs. |
| `/event who` | See who's going to an event. |
| `/event edit` | Edit an existing event, including how it repeats. |
| `/event delete` | Delete an event. |
| `/task add` | Create and assign a task. |
| `/task list` | See the tasks assigned to you. |
| `/task edit` | Edit a task and manage its assignees. |
| `/task complete` | Complete or reopen a task. |
| `/reminder add` | Create a reminder for a task or event. |
| `/reminder list` | See your pending reminders and their IDs. |
| `/reminder delete` | Cancel one of your reminders. |

Dates use the `YYYY-MM-DD` format, and times use the 24-hour `HH:MM` format.

Examples:
```
/event add title:Standup date:2026-12-07 time:09:00 repeat:Every week until:2027-03-01
/event add title:Mom's birthday date:2026-12-12 time:00:00 repeat:Every year
/event add title:Workshop date:2026-12-10 time:14:00 end:17:00
/event who id:3
```

## Running the bot

1. Install packages: `npm install`
2. Copy `.env-sample` to `.env` and fill in `TOKEN` (your bot token from the Discord Developer Portal).
3. Start the bot: `npm start`

The bot needs the **Add Reactions** permission for RSVPs. **Manage Messages** is optional; it lets the bot remove a person's old RSVP reaction when they pick a different one.

## Testing

- `npm test` runs the unit and smoke tests.
- `npm run fuzz` runs the fast-check fuzzer on the calendar and `/event add`.

## Release notes

See [RELEASE_NOTES.md](RELEASE_NOTES.md).

## Team

**ECRA Group 5**  
CSS 360 – Software Engineering  
University of Washington Bothell

- Zad
- Ilakshi
- Hakan
- Sarah
- Cam
