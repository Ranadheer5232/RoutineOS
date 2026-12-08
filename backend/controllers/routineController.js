const mongoose = require("mongoose");
const Routine = require("../models/Routine");
const {
  DATE_REGEX,
  getLocalDateString,
  parseTzOffset,
  resolveClientToday,
  shiftDateString,
  isRoutineScheduledForDate,
  evaluateDayCompletion,
  calculateCurrentStreak,
  validateRoutinePayload,
} = require("../utils/routineUtils");

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const logControllerError = (label, error) => {
  if (process.env.NODE_ENV !== "production") {
    console.error(`${label}:`, error.message);
  }
};

// =========================
// CREATE ROUTINE
// =========================
const createRoutine = async (req, res) => {
  try {
    const validation = validateRoutinePayload(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        message: validation.message,
      });
    }

    const routine = await Routine.create({
      user: req.user._id,
      ...validation.sanitized,
    });

    res.status(201).json({
      message: "Routine created successfully",
      routine,
    });
  } catch (error) {
    logControllerError("Create routine error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// GET MY ROUTINES (SCHEDULED FOR SELECTED DATE)
// =========================
const getMyRoutines = async (req, res) => {
  try {
    const selectedDate = resolveClientToday(req.query);
    const tzOffset = parseTzOffset(req.query);

    const allRoutines = await Routine.find({
      user: req.user._id,
    }).sort({ createdAt: -1 });

    const scheduledRoutines = allRoutines.filter((routine) =>
      isRoutineScheduledForDate(routine, selectedDate)
    );

    const formattedRoutines = scheduledRoutines.map((routine) => ({
      _id: routine._id,
      title: routine.title,
      description: routine.description,
      category: routine.category || "lifestyle",
      frequency: routine.frequency,
      weekdays: routine.weekdays || [],
      monthDates: routine.monthDates || [],
      specificDates: routine.specificDates || [],
      createdAt: routine.createdAt,
      tasks: routine.tasks.map((task) => ({
        _id: task._id,
        title: task.title,
        completedDates: task.completedDates || [],
        completed: (task.completedDates || []).includes(selectedDate),
      })),
    }));

    const todayString =
      req.query.today && DATE_REGEX.test(req.query.today)
        ? req.query.today
        : getLocalDateString(new Date(), tzOffset);

    const currentStreak = calculateCurrentStreak(allRoutines, todayString, tzOffset);

    res.status(200).json({
      date: selectedDate,
      count: formattedRoutines.length,
      currentStreak,
      routines: formattedRoutines,
    });
  } catch (error) {
    logControllerError("Get my routines error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// TOGGLE TASK COMPLETION
// =========================
const toggleTaskCompletion = async (req, res) => {
  try {
    const { routineId, taskId } = req.params;
    const { date } = req.body || {};

    if (!isValidObjectId(routineId) || !isValidObjectId(taskId)) {
      return res.status(400).json({
        message: "Invalid routine or task ID",
      });
    }

    if (typeof date !== "string" || !DATE_REGEX.test(date)) {
      return res.status(400).json({
        message: "Valid date (YYYY-MM-DD) is required",
      });
    }

    const routine = await Routine.findOne({
      _id: routineId,
      user: req.user._id,
    });

    if (!routine) {
      return res.status(404).json({
        message: "Routine not found",
      });
    }

    if (!isRoutineScheduledForDate(routine, date)) {
      return res.status(400).json({
        message: "This routine is not scheduled for this date",
      });
    }

    const task = routine.tasks.id(taskId);
    if (!task) {
      return res.status(404).json({
        message: "Task not found",
      });
    }

    const dateIndex = task.completedDates.indexOf(date);
    if (dateIndex === -1) {
      task.completedDates.push(date);
    } else {
      task.completedDates.splice(dateIndex, 1);
    }

    await routine.save();

    res.status(200).json({
      message: "Task completion updated successfully",
      completed: task.completedDates.includes(date),
      task,
    });
  } catch (error) {
    logControllerError("Toggle task error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// ADD TASK
// =========================
const addTask = async (req, res) => {
  try {
    const { routineId } = req.params;
    const { title } = req.body || {};

    if (!isValidObjectId(routineId)) {
      return res.status(400).json({
        message: "Invalid routine ID",
      });
    }

    if (typeof title !== "string" || !title.trim()) {
      return res.status(400).json({
        message: "Task title is required",
      });
    }

    const routine = await Routine.findOne({
      _id: routineId,
      user: req.user._id,
    });

    if (!routine) {
      return res.status(404).json({
        message: "Routine not found",
      });
    }

    routine.tasks.push({
      title: title.trim().slice(0, 200),
      completedDates: [],
    });

    await routine.save();

    const newTask = routine.tasks[routine.tasks.length - 1];

    res.status(201).json({
      message: "Task added successfully",
      task: newTask,
    });
  } catch (error) {
    logControllerError("Add task error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// DELETE TASK
// =========================
const deleteTask = async (req, res) => {
  try {
    const { routineId, taskId } = req.params;

    if (!isValidObjectId(routineId) || !isValidObjectId(taskId)) {
      return res.status(400).json({
        message: "Invalid routine or task ID",
      });
    }

    const routine = await Routine.findOne({
      _id: routineId,
      user: req.user._id,
    });

    if (!routine) {
      return res.status(404).json({
        message: "Routine not found",
      });
    }

    const task = routine.tasks.id(taskId);
    if (!task) {
      return res.status(404).json({
        message: "Task not found",
      });
    }

    task.deleteOne();
    await routine.save();

    res.status(200).json({
      message: "Task deleted successfully",
    });
  } catch (error) {
    logControllerError("Delete task error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// DELETE ROUTINE
// =========================
const deleteRoutine = async (req, res) => {
  try {
    const { routineId } = req.params;

    if (!isValidObjectId(routineId)) {
      return res.status(400).json({
        message: "Invalid routine ID",
      });
    }

    const routine = await Routine.findOneAndDelete({
      _id: routineId,
      user: req.user._id,
    });

    if (!routine) {
      return res.status(404).json({
        message: "Routine not found",
      });
    }

    res.status(200).json({
      message: "Routine deleted successfully",
    });
  } catch (error) {
    logControllerError("Delete routine error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// UPDATE ROUTINE
// =========================
const updateRoutine = async (req, res) => {
  try {
    const { routineId } = req.params;

    if (!isValidObjectId(routineId)) {
      return res.status(400).json({
        message: "Invalid routine ID",
      });
    }

    const routine = await Routine.findOne({
      _id: routineId,
      user: req.user._id,
    });

    if (!routine) {
      return res.status(404).json({
        message: "Routine not found",
      });
    }

    const validation = validateRoutinePayload({
      ...req.body,
      category: req.body?.category || routine.category,
      frequency: req.body?.frequency || routine.frequency,
    });

    if (!validation.valid) {
      return res.status(400).json({
        message: validation.message,
      });
    }

    const {
      title,
      description,
      category,
      frequency,
      weekdays,
      monthDates,
      specificDates,
      tasks,
    } = validation.sanitized;

    routine.title = title;
    routine.description = description;
    routine.category = category;
    routine.frequency = frequency;
    routine.weekdays = weekdays;
    routine.monthDates = monthDates;
    routine.specificDates = specificDates;

    if (Array.isArray(req.body?.tasks)) {
      // Only preserve _id if it is a valid ObjectId belonging to this routine
      const existingTaskIds = new Set(routine.tasks.map((t) => String(t._id)));
      routine.tasks = tasks.map((task) => ({
        ...(task._id && existingTaskIds.has(String(task._id))
          ? { _id: task._id }
          : {}),
        title: task.title,
        completedDates: task.completedDates,
      }));
    }

    await routine.save();

    res.status(200).json({
      message: "Routine updated successfully",
      routine,
    });
  } catch (error) {
    logControllerError("Update routine error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// GET ALL MY ROUTINES
// =========================
const getAllMyRoutines = async (req, res) => {
  try {
    const routines = await Routine.find({
      user: req.user._id,
    }).sort({ createdAt: -1 });

    res.status(200).json({
      count: routines.length,
      routines,
    });
  } catch (error) {
    logControllerError("Get all routines error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// GET CURRENT STREAK
// =========================
const getCurrentStreak = async (req, res) => {
  try {
    const routines = await Routine.find({
      user: req.user._id,
    });

    const todayString = resolveClientToday(req.query);
    const tzOffset = parseTzOffset(req.query);

    const currentStreak = calculateCurrentStreak(routines, todayString, tzOffset);

    res.status(200).json({
      currentStreak,
    });
  } catch (error) {
    logControllerError("Get streak error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// GET ROUTINE BY ID
// =========================
const getRoutineById = async (req, res) => {
  try {
    const { routineId } = req.params;

    if (!isValidObjectId(routineId)) {
      return res.status(400).json({
        message: "Invalid routine ID",
      });
    }

    const routine = await Routine.findOne({
      _id: routineId,
      user: req.user._id,
    });

    if (!routine) {
      return res.status(404).json({
        message: "Routine not found",
      });
    }

    res.status(200).json({
      routine,
    });
  } catch (error) {
    logControllerError("Get routine error", error);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// GET ANALYTICS
// =========================
const getAnalytics = async (req, res) => {
  try {
    const routines = await Routine.find({
      user: req.user._id,
    });

    const todayString = resolveClientToday(req.query);
    const tzOffset = parseTzOffset(req.query);

    // Today's analytics
    const todayEval = evaluateDayCompletion(routines, todayString, tzOffset);
    const todayTotal = todayEval.totalTasks;
    const todayCompleted = todayEval.completedTasks;
    const todayCompletion =
      todayTotal === 0 ? 0 : Math.round((todayCompleted / todayTotal) * 100);

    // Total completed tasks across all history
    const totalCompletedTasks = routines.reduce((total, routine) => {
      return (
        total +
        routine.tasks.reduce((taskTotal, task) => {
          return taskTotal + (task.completedDates || []).length;
        }, 0)
      );
    }, 0);

    // Date range computation
    const computeDataForDays = (daysCount) => {
      const resultData = [];
      for (let i = daysCount - 1; i >= 0; i--) {
        const dateString = shiftDateString(todayString, -i);
        const { totalTasks: total, completedTasks: completed } =
          evaluateDayCompletion(routines, dateString, tzOffset);

        resultData.push({
          date: dateString,
          completed,
          total,
          percentage: total === 0 ? 0 : Math.round((completed / total) * 100),
        });
      }
      return resultData;
    };

    const weeklyData = computeDataForDays(7);
    const monthlyData = computeDataForDays(30);

    // Day-of-week stats (using UTC day index parsed from YYYY-MM-DD)
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const dayTotals = [0, 0, 0, 0, 0, 0, 0];
    const dayCompleted = [0, 0, 0, 0, 0, 0, 0];

    monthlyData.forEach((dayItem) => {
      const [y, m, d] = dayItem.date.split("-").map(Number);
      const dayIdx = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      dayTotals[dayIdx] += dayItem.total;
      dayCompleted[dayIdx] += dayItem.completed;
    });

    const dayOfWeekStats = dayNames.map((name, idx) => {
      const tot = dayTotals[idx];
      const comp = dayCompleted[idx];
      return {
        day: name,
        total: tot,
        completed: comp,
        percentage: tot === 0 ? 0 : Math.round((comp / tot) * 100),
      };
    });

    // Routine performance stats
    const routineStats = routines.map((routine) => {
      let routineScheduledDays = 0;
      let routineTotalTasks = 0;
      let routineCompletedTasks = 0;

      monthlyData.forEach((dayItem) => {
        const createdDate = getLocalDateString(
          new Date(routine.createdAt),
          tzOffset
        );
        if (createdDate > dayItem.date) return;
        if (!isRoutineScheduledForDate(routine, dayItem.date)) return;

        routineScheduledDays++;
        routine.tasks.forEach((task) => {
          routineTotalTasks++;
          if ((task.completedDates || []).includes(dayItem.date)) {
            routineCompletedTasks++;
          }
        });
      });

      const completionRate =
        routineTotalTasks === 0
          ? 0
          : Math.round((routineCompletedTasks / routineTotalTasks) * 100);

      return {
        _id: routine._id,
        title: routine.title,
        category: routine.category || "lifestyle",
        frequency: routine.frequency,
        tasksCount: routine.tasks.length,
        scheduledDaysCount: routineScheduledDays,
        totalTaskInstances: routineTotalTasks,
        completedTaskInstances: routineCompletedTasks,
        completionRate,
      };
    });

    const currentStreak = calculateCurrentStreak(routines, todayString, tzOffset);

    res.status(200).json({
      today: {
        completed: todayCompleted,
        total: todayTotal,
        percentage: todayCompletion,
      },
      currentStreak,
      totalCompletedTasks,
      totalRoutines: routines.length,
      weeklyData,
      monthlyData,
      dayOfWeekStats,
      routineStats,
    });
  } catch (error) {
    logControllerError("Analytics error", error);
    res.status(500).json({
      message: "Failed to load analytics",
    });
  }
};

module.exports = {
  createRoutine,
  getMyRoutines,
  getAllMyRoutines,
  getRoutineById,
  getCurrentStreak,
  getAnalytics,
  toggleTaskCompletion,
  addTask,
  deleteTask,
  deleteRoutine,
  updateRoutine,
};
