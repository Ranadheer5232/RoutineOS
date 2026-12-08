const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const VALID_CATEGORIES = [
  "fitness",
  "work",
  "learning",
  "mindfulness",
  "lifestyle",
  "finance",
  "other",
];

const VALID_FREQUENCIES = ["daily", "weekly", "monthly", "specific"];

const VALID_WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/**
 * Formats a Date into "YYYY-MM-DD".
 * When tzOffsetMinutes (from Date.prototype.getTimezoneOffset()) is provided,
 * shifts the UTC timestamp to match the client's local calendar date.
 */
const getLocalDateString = (date = new Date(), tzOffsetMinutes = null) => {
  if (typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)) {
    const shifted = new Date(date.getTime() - tzOffsetMinutes * 60000);
    const year = shifted.getUTCFullYear();
    const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    const day = String(shifted.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const parseTzOffset = (query = {}) => {
  if (query.tzOffset === undefined || query.tzOffset === null || query.tzOffset === "") {
    return null;
  }
  const parsed = Number(query.tzOffset);
  if (!Number.isFinite(parsed) || parsed < -840 || parsed > 840) {
    return null;
  }
  return parsed;
};

const resolveClientToday = (query = {}) => {
  const candidate = query.today || query.date;
  if (typeof candidate === "string" && DATE_REGEX.test(candidate)) {
    return candidate;
  }
  const tzOffset = parseTzOffset(query);
  return getLocalDateString(new Date(), tzOffset);
};

/**
 * Pure calendar arithmetic on YYYY-MM-DD strings using UTC to avoid DST/server-TZ drift.
 */
const shiftDateString = (dateString, deltaDays) => {
  const [y, m, d] = dateString.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/**
 * Checks whether a routine is scheduled on a given YYYY-MM-DD date string.
 * Uses UTC day-of-week/day-of-month parsed from YYYY-MM-DD so server timezone never skews results.
 */
const isRoutineScheduledForDate = (routine, dateString) => {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return false;
  }

  const [y, m, d] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));

  if (routine.frequency === "daily") {
    return true;
  }

  if (routine.frequency === "weekly") {
    const dayName = VALID_WEEKDAYS[date.getUTCDay()];
    return (routine.weekdays || []).includes(dayName);
  }

  if (routine.frequency === "monthly") {
    const dayOfMonth = date.getUTCDate();
    return (routine.monthDates || []).includes(dayOfMonth);
  }

  if (routine.frequency === "specific") {
    return (routine.specificDates || []).includes(dateString);
  }

  return false;
};

/**
 * Evaluates total and completed scheduled tasks for a specific YYYY-MM-DD date.
 */
const evaluateDayCompletion = (routines, dateString, tzOffsetMinutes = null) => {
  let totalTasks = 0;
  let completedTasks = 0;

  for (const routine of routines) {
    const createdDate = routine.createdAt
      ? getLocalDateString(new Date(routine.createdAt), tzOffsetMinutes)
      : "0000-00-00";

    if (createdDate > dateString) {
      continue;
    }

    if (!isRoutineScheduledForDate(routine, dateString)) {
      continue;
    }

    for (const task of routine.tasks || []) {
      totalTasks++;
      if ((task.completedDates || []).includes(dateString)) {
        completedTasks++;
      }
    }
  }

  return { totalTasks, completedTasks };
};

const getEarliestCreatedDate = (routines, tzOffsetMinutes = null) => {
  let earliest = null;
  for (const r of routines) {
    if (!r.createdAt) continue;
    const d = getLocalDateString(new Date(r.createdAt), tzOffsetMinutes);
    if (!earliest || d < earliest) {
      earliest = d;
    }
  }
  return earliest;
};

/**
 * Shared Streak Calculation Rules:
 * 1. A day is "perfect" when totalTasks > 0 and completedTasks === totalTasks.
 * 2. Rest/empty days (totalTasks === 0) neither increment nor break an active streak.
 * 3. Today's grace rule: if today has scheduled tasks and is not yet 100% completed,
 *    streak evaluation begins from yesterday so an in-progress day doesn't reset the streak.
 * 4. Loop terminates on the first scheduled day with incomplete tasks, at the earliest
 *    routine creation date, or after 3650 days (10 years).
 */
const calculateCurrentStreak = (routines, todayString, tzOffsetMinutes = null) => {
  if (!routines || routines.length === 0) return 0;

  const earliestDate = getEarliestCreatedDate(routines, tzOffsetMinutes);
  if (!earliestDate) return 0;

  const todayEval = evaluateDayCompletion(routines, todayString, tzOffsetMinutes);
  let startOffset = 0;

  if (todayEval.totalTasks > 0 && todayEval.completedTasks < todayEval.totalTasks) {
    startOffset = 1;
  }

  let streak = 0;
  for (let i = startOffset; i < 3650; i++) {
    const dateString = shiftDateString(todayString, -i);
    if (dateString < earliestDate) {
      break;
    }

    const { totalTasks, completedTasks } = evaluateDayCompletion(
      routines,
      dateString,
      tzOffsetMinutes
    );

    if (totalTasks === 0) {
      continue;
    }

    if (completedTasks === totalTasks) {
      streak++;
    } else {
      break;
    }
  }

  return streak;
};

/**
 * Checks if the user has achieved at least one perfect day in history (up to 3650 days).
 */
const hasAnyPerfectDay = (routines, todayString, tzOffsetMinutes = null) => {
  if (!routines || routines.length === 0) return false;
  const earliestDate = getEarliestCreatedDate(routines, tzOffsetMinutes);
  if (!earliestDate) return false;

  for (let i = 0; i < 3650; i++) {
    const dateString = shiftDateString(todayString, -i);
    if (dateString < earliestDate) {
      break;
    }

    const { totalTasks, completedTasks } = evaluateDayCompletion(
      routines,
      dateString,
      tzOffsetMinutes
    );

    if (totalTasks > 0 && completedTasks === totalTasks) {
      return true;
    }
  }

  return false;
};

/**
 * Validates and sanitizes routine create/update payloads.
 */
const validateRoutinePayload = (body = {}) => {
  const {
    title,
    description,
    category,
    frequency,
    weekdays,
    monthDates,
    specificDates,
    tasks,
  } = body;

  if (typeof title !== "string" || !title.trim()) {
    return { valid: false, message: "Routine title is required" };
  }

  if (title.trim().length > 150) {
    return { valid: false, message: "Routine title must be 150 characters or less" };
  }

  const resolvedCategory = category || "lifestyle";
  if (!VALID_CATEGORIES.includes(resolvedCategory)) {
    return { valid: false, message: "Invalid routine category" };
  }

  const resolvedFrequency = frequency || "daily";
  if (!VALID_FREQUENCIES.includes(resolvedFrequency)) {
    return { valid: false, message: "Invalid routine frequency" };
  }

  const sanitizedWeekdays = Array.isArray(weekdays)
    ? [...new Set(weekdays.map((w) => String(w).toLowerCase().trim()))].filter((w) =>
        VALID_WEEKDAYS.includes(w)
      )
    : [];

  const sanitizedMonthDates = Array.isArray(monthDates)
    ? [...new Set(monthDates.map(Number))].filter(
        (n) => Number.isInteger(n) && n >= 1 && n <= 31
      )
    : [];

  const sanitizedSpecificDates = Array.isArray(specificDates)
    ? [...new Set(specificDates.map((d) => String(d).trim()))].filter((d) =>
        DATE_REGEX.test(d)
      )
    : [];

  if (resolvedFrequency === "weekly" && sanitizedWeekdays.length === 0) {
    return { valid: false, message: "Please select at least one valid weekday" };
  }
  if (resolvedFrequency === "monthly" && sanitizedMonthDates.length === 0) {
    return { valid: false, message: "Please provide at least one valid day of the month (1-31)" };
  }
  if (resolvedFrequency === "specific" && sanitizedSpecificDates.length === 0) {
    return { valid: false, message: "Please provide at least one valid specific date (YYYY-MM-DD)" };
  }

  const sanitizedTasks = Array.isArray(tasks)
    ? tasks
        .filter((t) => t && typeof t.title === "string" && t.title.trim())
        .map((t) => ({
          ...(t._id ? { _id: t._id } : {}),
          title: t.title.trim().slice(0, 200),
          completedDates: Array.isArray(t.completedDates)
            ? t.completedDates.filter((d) => typeof d === "string" && DATE_REGEX.test(d))
            : [],
        }))
    : [];

  return {
    valid: true,
    sanitized: {
      title: title.trim(),
      description: typeof description === "string" ? description.trim().slice(0, 1000) : "",
      category: resolvedCategory,
      frequency: resolvedFrequency,
      weekdays: sanitizedWeekdays,
      monthDates: sanitizedMonthDates,
      specificDates: sanitizedSpecificDates,
      tasks: sanitizedTasks,
    },
  };
};

module.exports = {
  DATE_REGEX,
  VALID_CATEGORIES,
  VALID_FREQUENCIES,
  VALID_WEEKDAYS,
  getLocalDateString,
  parseTzOffset,
  resolveClientToday,
  shiftDateString,
  isRoutineScheduledForDate,
  evaluateDayCompletion,
  calculateCurrentStreak,
  hasAnyPerfectDay,
  validateRoutinePayload,
};
