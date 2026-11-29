// Unit tests for src/helpers/recurrence.js (repeating events).
// Run with: npm test

const { expect } = require("chai");
const rec = require("../src/helpers/recurrence");

// A Monday, 3 PM, every week through the end of March 2026
const weekly = { id: 1, title: "Standup", date: "2026-03-02", time: "15:00", repeat: "weekly", until: "2026-03-30" };

describe("Recurring event unit tests", function () {
  it("occursOn: a one-time event happens only on its date", () => {
    const once = { date: "2026-03-02", repeat: null };
    expect(rec.occursOn(once, "2026-03-02")).to.equal(true);
    expect(rec.occursOn(once, "2026-03-09")).to.equal(false);
  });

  it("occursOn: weekly repeats every 7 days, not before the start or after until", () => {
    expect(rec.occursOn(weekly, "2026-03-02")).to.equal(true);
    expect(rec.occursOn(weekly, "2026-03-09")).to.equal(true); // across the Mar 8 daylight saving change
    expect(rec.occursOn(weekly, "2026-03-30")).to.equal(true); // the until date itself
    expect(rec.occursOn(weekly, "2026-03-10")).to.equal(false);
    expect(rec.occursOn(weekly, "2026-02-23")).to.equal(false); // before it starts
    expect(rec.occursOn(weekly, "2026-04-06")).to.equal(false); // after until
  });

  it("occursOn: daily, every 2 weeks, and monthly", () => {
    const daily = { date: "2026-03-02", repeat: "daily", until: null };
    expect(rec.occursOn(daily, "2027-08-19")).to.equal(true); // no until = forever

    const biweekly = { date: "2026-03-02", repeat: "biweekly", until: null };
    expect(rec.occursOn(biweekly, "2026-03-16")).to.equal(true);
    expect(rec.occursOn(biweekly, "2026-03-09")).to.equal(false);

    const monthly = { date: "2026-01-15", repeat: "monthly", until: null };
    expect(rec.occursOn(monthly, "2026-02-15")).to.equal(true);
    expect(rec.occursOn(monthly, "2026-02-16")).to.equal(false);
  });

  it("monthly on the 31st skips months without a 31st", () => {
    const e = { date: "2026-01-31", repeat: "monthly", until: null };
    const dates = rec.expandEvents([e], "2026-01-01", "2026-06-30").map((x) => x.date);
    expect(dates).to.deep.equal(["2026-01-31", "2026-03-31", "2026-05-31"]);
    expect(rec.nextOccurrence(e, "2026-02-01")).to.equal("2026-03-31");
  });

  it("yearly repeats on the same date every year, for birthdays and holidays", () => {
    const birthday = { date: "2026-07-04", repeat: "yearly", until: null };
    expect(rec.occursOn(birthday, "2027-07-04")).to.equal(true);
    expect(rec.occursOn(birthday, "2050-07-04")).to.equal(true);
    expect(rec.occursOn(birthday, "2027-07-05")).to.equal(false);
    expect(rec.occursOn(birthday, "2026-08-04")).to.equal(false); // same day, wrong month
    expect(rec.nextOccurrence(birthday, "2026-07-05")).to.equal("2027-07-04");
    expect(rec.repeatLabel(birthday)).to.equal("Every year");
  });

  it("a yearly event on Feb 29 shows on Feb 28 in years without a Feb 29", () => {
    const leapDay = { date: "2028-02-29", repeat: "yearly", until: null };
    expect(rec.occursOn(leapDay, "2029-02-28")).to.equal(true);
    expect(rec.occursOn(leapDay, "2032-02-29")).to.equal(true); // leap year: the real date
    expect(rec.occursOn(leapDay, "2032-02-28")).to.equal(false); // not both
    expect(rec.nextOccurrence(leapDay, "2028-03-01")).to.equal("2029-02-28");
  });

  it("expandEvents makes one copy per date in the range, keeping the event's ID", () => {
    const once = { id: 2, title: "Demo", date: "2026-03-12", time: "10:00", repeat: null };
    const result = rec.expandEvents([weekly, once], "2026-03-01", "2026-03-31");
    expect(result.filter((e) => e.id === 1).map((e) => e.date)).to.deep.equal([
      "2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30",
    ]);
    expect(result.filter((e) => e.id === 2)).to.have.lengthOf(1);
    expect(rec.expandEvents([weekly], "2026-04-01", "2026-04-30")).to.be.empty;
  });

  it("nextOccurrence finds the next date, or null when the event is over", () => {
    expect(rec.nextOccurrence(weekly, "2026-03-03")).to.equal("2026-03-09");
    expect(rec.nextOccurrence(weekly, "2026-03-09")).to.equal("2026-03-09");
    expect(rec.nextOccurrence(weekly, "2026-03-31")).to.equal(null);
    expect(rec.nextOccurrence({ date: "2026-03-02", repeat: null }, "2026-03-03")).to.equal(null);
  });

  it("repeatLabel describes the repeat", () => {
    expect(rec.repeatLabel(weekly)).to.equal("Every week until 2026-03-30");
    expect(rec.repeatLabel({ repeat: "daily", until: null })).to.equal("Every day");
    expect(rec.repeatLabel({ repeat: null })).to.equal("");
  });
});
