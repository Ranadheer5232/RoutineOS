const Routine = require("../models/Routine");
const {
  resolveClientToday,
  parseTzOffset,
  calculateCurrentStreak,
  hasAnyPerfectDay,
} = require("../utils/routineUtils");

// =========================
// GET USER ACHIEVEMENTS
// =========================
const getAchievements = async (req, res) => {
  try {
    const routines = await Routine.find({
      user: req.user._id,
    });

    const todayString = resolveClientToday(req.query);
    const tzOffset = parseTzOffset(req.query);

    // Total completed tasks
    let totalCompletedTasks = 0;
    routines.forEach((routine) => {
      routine.tasks.forEach((task) => {
        totalCompletedTasks += (task.completedDates || []).length;
      });
    });

    // Check perfect day & streak using shared business rules
    const hasPerfectDay = hasAnyPerfectDay(routines, todayString, tzOffset);
    const currentStreak = calculateCurrentStreak(routines, todayString, tzOffset);

    const achievements = [
      {
        id: "first-step",
        title: "First Step",
        description: "Complete your first task.",
        icon: "⭐",
        unlocked: totalCompletedTasks >= 1,
        progress: Math.min(totalCompletedTasks, 1),
        target: 1,
      },
      {
        id: "perfect-day",
        title: "Perfect Day",
        description: "Complete all scheduled tasks in a single day.",
        icon: "💯",
        unlocked: hasPerfectDay,
        progress: hasPerfectDay ? 1 : 0,
        target: 1,
      },
      {
        id: "7-day-streak",
        title: "7 Day Streak",
        description: "Maintain a streak for 7 consecutive perfect days.",
        icon: "🔥",
        unlocked: currentStreak >= 7,
        progress: Math.min(currentStreak, 7),
        target: 7,
      },
      {
        id: "30-day-streak",
        title: "Consistency Master",
        description: "Maintain a streak for 30 consecutive perfect days.",
        icon: "🏆",
        unlocked: currentStreak >= 30,
        progress: Math.min(currentStreak, 30),
        target: 30,
      },
      {
        id: "task-crusher",
        title: "Task Crusher",
        description: "Complete 100 tasks.",
        icon: "🎯",
        unlocked: totalCompletedTasks >= 100,
        progress: Math.min(totalCompletedTasks, 100),
        target: 100,
      },
    ];

    res.status(200).json({
      achievements,
      stats: {
        totalCompletedTasks,
        currentStreak,
        hasPerfectDay,
      },
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Achievement error:", error.message);
    }

    res.status(500).json({
      message: "Failed to load achievements",
    });
  }
};

module.exports = {
  getAchievements,
};
