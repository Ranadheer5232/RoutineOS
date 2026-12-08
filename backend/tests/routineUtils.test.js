const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getLocalDateString,
  isRoutineScheduledForDate,
  calculateCurrentStreak,
  hasAnyPerfectDay,
  validateRoutinePayload,
} = require("../utils/routineUtils");

test("getLocalDateString respects client tzOffsetMinutes", () => {
  // 2026-12-08T20:00:00.000Z -> in IST (+05:30, tzOffset = -330), it is 2026-12-09 01:30
  const utcDate = new Date("2026-12-08T20:00:00.000Z");
  assert.equal(getLocalDateString(utcDate, -330), "2026-12-09");
  // In UTC (tzOffset = 0), it is 2026-12-08
  assert.equal(getLocalDateString(utcDate, 0), "2026-12-08");
  // In PST (-08:00, tzOffset = 480), it is 2026-12-08
  assert.equal(getLocalDateString(utcDate, 480), "2026-12-08");
});

test("calculateCurrentStreak handles consecutive completed days and missed days", () => {
  const routines = [
    {
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [
        {
          title: "Drink Water",
          completedDates: ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"],
        },
      ],
    },
  ];

  assert.equal(calculateCurrentStreak(routines, "2026-12-08", 0), 4);

  // Missed 2026-12-06 -> streak should only be 2 (Dec 7 + Dec 8)
  routines[0].tasks[0].completedDates = ["2026-12-05", "2026-12-07", "2026-12-08"];
  assert.equal(calculateCurrentStreak(routines, "2026-12-08", 0), 2);
});

test("calculateCurrentStreak applies today's grace rule when today is incomplete", () => {
  const routines = [
    {
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [
        {
          title: "Meditate",
          completedDates: ["2026-12-06", "2026-12-07"], // Dec 8 not completed yet
        },
      ],
    },
  ];

  assert.equal(calculateCurrentStreak(routines, "2026-12-08", 0), 2);
});

test("calculateCurrentStreak skips empty/rest days for weekly, monthly, and specific routines", () => {
  // 2026-12-08 is Tuesday; 2026-12-07 is Monday; 2026-12-04 is Friday
  const weeklyRoutine = [
    {
      frequency: "weekly",
      weekdays: ["monday", "friday"],
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [
        {
          title: "Gym",
          completedDates: ["2026-12-04", "2026-12-07"],
        },
      ],
    },
  ];
  // On Tuesday Dec 8 (rest day), streak should still be 2 (Fri Dec 4 + Mon Dec 7)
  assert.equal(calculateCurrentStreak(weeklyRoutine, "2026-12-08", 0), 2);

  const monthlyRoutine = [
    {
      frequency: "monthly",
      monthDates: [1, 5],
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [
        {
          title: "Pay Bills",
          completedDates: ["2026-12-01", "2026-12-05"],
        },
      ],
    },
  ];
  assert.equal(calculateCurrentStreak(monthlyRoutine, "2026-12-08", 0), 2);

  const specificRoutine = [
    {
      frequency: "specific",
      specificDates: ["2026-12-02", "2026-12-06"],
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [
        {
          title: "Dentist",
          completedDates: ["2026-12-02", "2026-12-06"],
        },
      ],
    },
  ];
  assert.equal(calculateCurrentStreak(specificRoutine, "2026-12-08", 0), 2);
  assert.equal(hasAnyPerfectDay(specificRoutine, "2026-12-08", 0), true);
});

test("isRoutineScheduledForDate rejects invalid date strings", () => {
  const routine = { frequency: "daily" };
  assert.equal(isRoutineScheduledForDate(routine, "not-a-date"), false);
  assert.equal(isRoutineScheduledForDate(routine, "2026-12-08"), true);
});

test("validateRoutinePayload rejects invalid payloads and sanitizes valid ones", () => {
  assert.equal(validateRoutinePayload({ title: "   " }).valid, false);
  assert.equal(
    validateRoutinePayload({ title: "Test", category: "invalid-cat" }).valid,
    false
  );
  assert.equal(
    validateRoutinePayload({ title: "Test", frequency: "weekly", weekdays: [] }).valid,
    false
  );
  assert.equal(
    validateRoutinePayload({ title: "Test", frequency: "monthly", monthDates: [99] }).valid,
    false
  );

  const ok = validateRoutinePayload({
    title: "  Morning Run  ",
    category: "fitness",
    frequency: "weekly",
    weekdays: ["MONDAY", "wednesday"],
    tasks: [{ title: "  Warmup  " }, { title: "   " }],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.sanitized.title, "Morning Run");
  assert.deepEqual(ok.sanitized.weekdays, ["monday", "wednesday"]);
  assert.equal(ok.sanitized.tasks.length, 1);
  assert.equal(ok.sanitized.tasks[0].title, "Warmup");
});
