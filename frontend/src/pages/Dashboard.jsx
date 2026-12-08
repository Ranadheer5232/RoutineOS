import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./Dashboard.css";
import Sidebar from "../components/Sidebar";
import ConfirmModal from "../components/ConfirmModal";
import { useToast } from "../context/useToast";
import { useAuth } from "../context/useAuth";
import { triggerFullCelebration } from "../utils/confetti";
import { ROUTINE_CATEGORIES, getCategoryMeta } from "../utils/categoryMeta";
import { apiFetch, getLocalTodayParams, getLocalDateString } from "../utils/apiClient";

function Dashboard() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const [routines, setRoutines] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [currentStreak, setCurrentStreak] = useState(0);
  const [deleteTargetId, setDeleteTargetId] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [quickTaskInputs, setQuickTaskInputs] = useState({});
  const [addingTaskRoutineId, setAddingTaskRoutineId] = useState(null);
  const [deleteTaskTarget, setDeleteTaskTarget] = useState(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const analyticsSeqRef = useRef(0);

  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    return (
      "Notification" in window &&
      Notification.permission === "granted" &&
      localStorage.getItem("routineOS_notifications") === "true"
    );
  });
  const [notificationMsg, setNotificationMsg] = useState("");

  const [analytics, setAnalytics] = useState({
    today: {
      completed: 0,
      total: 0,
      percentage: 0,
    },
    totalCompletedTasks: 0,
    totalRoutines: 0,
    weeklyData: [],
  });

  // =========================
  // NOTIFICATION HANDLERS
  // =========================
  const toggleNotifications = async () => {
    if (!("Notification" in window)) {
      toast.warning("Browser notifications are not supported in this browser.");
      return;
    }

    if (Notification.permission === "granted") {
      const newState = !notificationsEnabled;
      setNotificationsEnabled(newState);
      localStorage.setItem("routineOS_notifications", newState);
      if (newState) {
        new Notification("RoutineOS Reminders Active 🔔", {
          body: "You'll receive reminders for scheduled routine tasks.",
          icon: "/favicon.svg",
        });
        toast.info("Browser reminders enabled.");
      } else {
        toast.info("Browser reminders paused.");
      }
      return;
    }

    if (Notification.permission !== "denied") {
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        setNotificationsEnabled(true);
        localStorage.setItem("routineOS_notifications", "true");
        new Notification("RoutineOS Reminders Active 🔔", {
          body: "Notifications enabled! We'll help you keep your daily streak.",
          icon: "/favicon.svg",
        });
        toast.success("Notifications enabled!");
      }
    } else {
      toast.warning(
        "Notifications are blocked in browser settings. Please allow notifications for this site."
      );
    }
  };

  const triggerManualReminder = () => {
    const remaining =
      (analytics.today?.total || 0) - (analytics.today?.completed || 0);

    if (remaining <= 0) {
      setNotificationMsg("🎉 All tasks for today are completed! Great job!");
      setTimeout(() => setNotificationMsg(""), 4000);
      return;
    }

    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("RoutineOS Due Task Reminder ⏰", {
        body: `You have ${remaining} routine task${
          remaining > 1 ? "s" : ""
        } remaining for today. Keep your streak alive!`,
        icon: "/favicon.svg",
      });
    }

    setNotificationMsg(
      `🔔 Reminder: You have ${remaining} task${
        remaining > 1 ? "s" : ""
      } remaining today!`
    );
    setTimeout(() => setNotificationMsg(""), 4000);
  };

  // =========================
  // FETCH ROUTINES
  // =========================

  const fetchRoutines = async () => {
    try {
      const response = await apiFetch(`/api/routines?${getLocalTodayParams()}`, {
        method: "GET",
      });

      const data = await response.json();

      if (!response.ok) {
        setErrorMsg(data.message || "Failed to fetch routines");
        return;
      }

      setErrorMsg("");
      setRoutines(data.routines || []);
      if (typeof data.currentStreak === "number") {
        setCurrentStreak(data.currentStreak);
      }
    } catch (error) {
      console.error("Error fetching routines:", error);
      setErrorMsg("Unable to load routines. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // =========================
  // FETCH ANALYTICS (INCLUDES STREAK)
  // =========================

  const fetchAnalytics = async () => {
    const seq = ++analyticsSeqRef.current;
    try {
      const response = await apiFetch(`/api/routines/analytics?${getLocalTodayParams()}`);

      const data = await response.json();

      if (!response.ok) {
        console.error(data.message || "Failed to fetch analytics");
        return;
      }

      if (seq !== analyticsSeqRef.current) return;
      setAnalytics(data);
      if (typeof data.currentStreak === "number") {
        setCurrentStreak(data.currentStreak);
      }
    } catch (error) {
      console.error("Error fetching analytics:", error);
    }
  };

  // =========================
  // TOGGLE TASK
  // =========================

  const toggleTask = async (routineId, taskId) => {
    try {
      const todayDate = getLocalDateString(new Date());

      const response = await apiFetch(
        `/api/routines/${routineId}/tasks/${taskId}/toggle`,
        {
          method: "PATCH",
          body: JSON.stringify({
            date: todayDate,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        toast.error(data.message || "Failed to update task");
        return;
      }

      let allCompleted = false;
      setRoutines((previousRoutines) => {
        const updated = previousRoutines.map((routine) => {
          if (routine._id !== routineId) return routine;

          return {
            ...routine,

            tasks: routine.tasks.map((task) => {
              if (task._id !== taskId) return task;

              return {
                ...task,
                completed: !task.completed,
              };
            }),
          };
        });

        // Check if 100% completed
        const total = updated.reduce((sum, r) => sum + (r.tasks?.length || 0), 0);
        const completed = updated.reduce(
          (sum, r) => sum + (r.tasks || []).filter((t) => t.completed).length,
          0
        );

        if (total > 0 && completed === total) {
          allCompleted = true;
        }

        return updated;
      });

      if (allCompleted) {
        triggerFullCelebration();
        toast.success("AMAZING! You completed 100% of your routines today!");
      }

      fetchAnalytics();
    } catch (error) {
      console.error("Error updating task:", error);
      toast.error("Something went wrong while updating the task.");
    }
  };

  // =========================
  // DELETE ROUTINE
  // =========================

  const confirmDeleteRoutine = async () => {
    if (!deleteTargetId || deleting) return;

    try {
      setDeleting(true);
      const response = await apiFetch(`/api/routines/${deleteTargetId}`, {
        method: "DELETE",
      });

      const data = await response.json();

      if (!response.ok) {
        toast.error(data.message || "Failed to delete routine");
        return;
      }

      toast.success("Routine deleted successfully");
      setDeleteTargetId(null);

      await Promise.all([fetchRoutines(), fetchAnalytics()]);
    } catch (error) {
      console.error("Error deleting routine:", error);
      toast.error("Something went wrong while deleting the routine.");
    } finally {
      setDeleting(false);
    }
  };

  // =========================
  // QUICK-TASK HANDLERS
  // =========================

  const handleQuickAddTask = async (e, routineId) => {
    e.preventDefault();
    if (addingTaskRoutineId === routineId) return;

    const rawTitle = quickTaskInputs[routineId] || "";
    const trimmed = rawTitle.trim();
    if (!trimmed) {
      toast.warning("Please enter a task title");
      return;
    }

    try {
      setAddingTaskRoutineId(routineId);
      const response = await apiFetch(`/api/routines/${routineId}/tasks`, {
        method: "POST",
        body: JSON.stringify({ title: trimmed }),
      });

      const data = await response.json();

      if (!response.ok) {
        toast.error(data.message || "Failed to add task");
        return;
      }

      setRoutines((prev) =>
        prev.map((routine) => {
          if (routine._id !== routineId) return routine;
          return {
            ...routine,
            tasks: [
              ...(routine.tasks || []),
              {
                _id: data.task._id,
                title: data.task.title,
                completedDates: data.task.completedDates || [],
                completed: false,
              },
            ],
          };
        })
      );

      setQuickTaskInputs((prev) => ({ ...prev, [routineId]: "" }));
      toast.success("Task added");
      fetchAnalytics();
    } catch (error) {
      console.error("Error adding quick task:", error);
      toast.error("Something went wrong while adding the task.");
    } finally {
      setAddingTaskRoutineId(null);
    }
  };

  const confirmDeleteTask = async () => {
    if (!deleteTaskTarget || deletingTask) return;
    const { routineId, taskId } = deleteTaskTarget;

    try {
      setDeletingTask(true);
      const response = await apiFetch(`/api/routines/${routineId}/tasks/${taskId}`, {
        method: "DELETE",
      });

      const data = await response.json();

      if (!response.ok) {
        toast.error(data.message || "Failed to delete task");
        return;
      }

      setRoutines((prev) =>
        prev.map((routine) => {
          if (routine._id !== routineId) return routine;
          return {
            ...routine,
            tasks: (routine.tasks || []).filter((t) => t._id !== taskId),
          };
        })
      );

      toast.success("Task deleted");
      setDeleteTaskTarget(null);
      fetchAnalytics();
    } catch (error) {
      console.error("Error deleting task:", error);
      toast.error("Something went wrong while deleting the task.");
    } finally {
      setDeletingTask(false);
    }
  };

  // =========================
  // LOAD DATA
  // =========================

  useEffect(() => {
    let active = true;
    const loadDashboard = async () => {
      await Promise.all([fetchRoutines(), fetchAnalytics()]);
      if (!active) return;
    };
    loadDashboard();
    return () => {
      active = false;
    };
  }, []);

  // =========================
  // DATE
  // =========================

  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  // =========================
  // ANALYTICS VALUES
  // =========================

  const completedTasks = analytics.today?.completed || 0;

  const totalTasks = analytics.today?.total || 0;

  const progressPercentage = analytics.today?.percentage || 0;

  // =========================
  // MOTIVATIONAL MESSAGE
  // =========================

  let motivationalMessage;

  if (totalTasks === 0) {
    motivationalMessage =
      "Start building better habits by creating your first routine!";
  } else if (progressPercentage === 0) {
    motivationalMessage =
      "Your journey starts now. Complete your first task! 💪";
  } else if (progressPercentage < 50) {
    motivationalMessage =
      "Great start! Keep going — consistency builds success. 🔥";
  } else if (progressPercentage < 100) {
    motivationalMessage =
      "You're doing amazing! You're more than halfway there! 🚀";
  } else {
    motivationalMessage =
      "Amazing! You've completed all your tasks for today! 🎉";
  }

  // =========================
  // WEEKLY BAR COLOR
  // =========================

  const getWeeklyBarColor = (percentage) => {
    if (percentage === 0) return "#d1d5db";

    if (percentage < 50) return "#f59e0b";

    if (percentage < 100) return "#2563eb";

    return "#16a34a";
  };

  return (
    <div className="dashboard">

      {/* ================= SIDEBAR ================= */}

      <Sidebar />

      {/* ================= MAIN ================= */}

      <main className="dashboard-main">

        {/* ================= HEADER ================= */}

        <header className="dashboard-header">

          <div>
            <p className="date-text">{today}</p>

            <h1>
              Good to see you, {user?.name || "User"} 👋
            </h1>

            <p className="welcome-text">
              {motivationalMessage}
            </p>
          </div>

          <div className="header-actions">
            <button
              className={`notification-toggle-btn ${
                notificationsEnabled ? "active" : ""
              }`}
              onClick={toggleNotifications}
              title="Toggle Browser Reminders"
            >
              {notificationsEnabled ? "🔔 Reminders On" : "🔕 Enable Reminders"}
            </button>

            <button
              className="add-routine-button"
              onClick={() => navigate("/add-routine")}
            >
              + Add Routine
            </button>
          </div>

        </header>

        {/* ERROR FEEDBACK BANNER */}
        {errorMsg && (
          <div className="dashboard-toast-banner" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>
            {errorMsg}
          </div>
        )}

        {/* NOTIFICATION FEEDBACK TOAST */}
        {notificationMsg && (
          <div className="dashboard-toast-banner">
            {notificationMsg}
          </div>
        )}

        {/* SMART DUE-TASKS REMINDER BANNER */}
        {totalTasks > 0 && totalTasks > completedTasks && (
          <section className="reminder-alert-card">
            <div className="reminder-alert-left">
              <span className="reminder-bell-icon">🔔</span>
              <div>
                <h4>
                  {totalTasks - completedTasks} task
                  {totalTasks - completedTasks !== 1 ? "s" : ""} remaining today
                </h4>
                <p>Stay focused and keep your consistency streak going strong!</p>
              </div>
            </div>

            <button
              className="reminder-action-btn"
              onClick={triggerManualReminder}
            >
              ⏰ Remind Me
            </button>
          </section>
        )}

        {/* ================= STATISTICS ================= */}

        <section className="stats-container">

          <div className="stat-card">

            <span className="stat-icon">📋</span>

            <div>
              <p>Total Routines</p>

              <h2>{analytics.totalRoutines}</h2>
            </div>

          </div>

          <div className="stat-card">

            <span className="stat-icon">📝</span>

            <div>
              <p>Today's Tasks</p>

              <h2>{totalTasks}</h2>
            </div>

          </div>

          <div className="stat-card">

            <span className="stat-icon">✅</span>

            <div>
              <p>Completed Today</p>

              <h2>
                {completedTasks}/{totalTasks}
              </h2>
            </div>

          </div>

          <div className="stat-card">

            <span className="stat-icon">🔥</span>

            <div>
              <p>Current Streak</p>

              <h2>
                {currentStreak}{" "}
                {currentStreak === 1 ? "Day" : "Days"}
              </h2>
            </div>

          </div>

        </section>

        {/* ================= DAILY PROGRESS ================= */}

        {totalTasks > 0 && (

          <section className="daily-progress-card">

            <div className="daily-progress-header">

              <div>

                <h2>Today's Progress</h2>

                <p>{motivationalMessage}</p>

              </div>

              <div className="progress-percentage">
                {progressPercentage}%
              </div>

            </div>

            <div className="dashboard-progress-bar">

              <div
                className="dashboard-progress-fill"
                style={{
                  width: `${progressPercentage}%`,
                }}
              />

            </div>

            <div className="progress-details">

              <span>
                {completedTasks} completed
              </span>

              <span>
                {totalTasks - completedTasks} remaining
              </span>

            </div>

          </section>

        )}

        {/* ================= WEEKLY ANALYTICS ================= */}

        <section className="weekly-analytics">

          <div className="weekly-analytics-header">

            <h2>📊 Weekly Progress</h2>

            <p>
              Your completion progress over the last 7 days.
            </p>

          </div>

          <div className="weekly-chart">

            {analytics.weeklyData?.map((day) => {

              const date = new Date(
                `${day.date}T00:00:00`
              );

              const dayName =
                date.toLocaleDateString("en-US", {
                  weekday: "short",
                });

              const barColor = getWeeklyBarColor(
                day.percentage
              );

              return (

                <div
                  className="weekly-day"
                  key={day.date}
                >

                  <div className="weekly-percentage">
                    {day.percentage}%
                  </div>

                  <div className="weekly-bar-container">

                    <div
                      className="weekly-bar"
                      style={{
                        height:
                          day.percentage === 0
                            ? "4px"
                            : `${day.percentage}%`,

                        backgroundColor: barColor,
                      }}
                    />

                  </div>

                  <div className="weekly-day-label">
                    {dayName}
                  </div>

                  <div className="weekly-task-count">
                    {day.completed}/{day.total}
                  </div>

                </div>

              );
            })}

          </div>

        </section>

        {/* ================= TODAY'S ROUTINES ================= */}

        <section className="routines-section">

          <div className="section-header">

            <div>

              <h2>Today's Routines</h2>

              <p>
                Stay consistent and complete your scheduled goals.
              </p>

            </div>

          </div>

          {/* CATEGORY FILTER PILLS */}
          <div className="dashboard-category-filters">
            <button
              type="button"
              className={`cat-filter-pill ${selectedCategory === "all" ? "active" : ""}`}
              onClick={() => setSelectedCategory("all")}
            >
              🌟 All ({routines.length})
            </button>
            {ROUTINE_CATEGORIES.map((cat) => {
              const count = routines.filter((r) => (r.category || "lifestyle") === cat.id).length;
              if (count === 0 && selectedCategory !== cat.id) return null;
              return (
                <button
                  type="button"
                  key={cat.id}
                  className={`cat-filter-pill ${selectedCategory === cat.id ? "active" : ""}`}
                  onClick={() => setSelectedCategory(cat.id)}
                >
                  {cat.icon} {cat.name} ({count})
                </button>
              );
            })}
          </div>

          {/* ================= LOADING ================= */}

          {loading ? (

            <div className="empty-routines">

              <p>Loading routines...</p>

            </div>

          ) : routines.length === 0 ? (

            /* ================= EMPTY ================= */

            <div className="empty-routines">

              <div className="empty-icon">
                📅
              </div>

              <h3>
                No routines scheduled today
              </h3>

              <p>
                You don't have any routines scheduled for today.
              </p>

              <button
                className="empty-add-button"
                onClick={() => navigate("/add-routine")}
              >
                + Create Routine
              </button>

            </div>

          ) : routines.filter((r) => selectedCategory === "all" || (r.category || "lifestyle") === selectedCategory).length === 0 ? (
            <div className="empty-routines">
              <div className="empty-icon">🔍</div>
              <h3>No routines in this category</h3>
              <p>You don't have any routines matching the selected category today.</p>
              <button
                className="empty-add-button"
                onClick={() => setSelectedCategory("all")}
              >
                Show All Routines
              </button>
            </div>
          ) : (

            /* ================= ROUTINES ================= */

            <div className="routine-list">

              {routines
                .filter((r) => selectedCategory === "all" || (r.category || "lifestyle") === selectedCategory)
                .map((routine) => {
                  const catMeta = getCategoryMeta(routine.category);
                  return (

                <div
                  className="routine-card"
                  key={routine._id}
                >

                  <div className="routine-card-header">

                    <div className="routine-title-box">
                      <h3>{routine.title}</h3>
                      <span className="routine-category-badge">
                        {catMeta.icon} {catMeta.name}
                      </span>
                    </div>

                    <div className="routine-actions">

                      <button
                        className="edit-routine-button"
                        onClick={() =>
                          navigate(
                            `/edit-routine/${routine._id}`
                          )
                        }
                      >
                        ✏️ Edit
                      </button>

                      <button
                        className="delete-routine-button"
                        onClick={() =>
                          setDeleteTargetId(routine._id)
                        }
                      >
                        🗑️ Delete
                      </button>

                    </div>

                  </div>

                  {routine.description && (

                    <p>
                      {routine.description}
                    </p>

                  )}

                  <div className="routine-frequency">
                    🔄 {routine.frequency}
                  </div>

                  <div className="routine-tasks">

                    <h4>Tasks</h4>

                    {(routine.tasks || []).map((task) => (

                      <div
                        className={`task-item ${
                          task.completed
                            ? "completed-task"
                            : ""
                        }`}
                        key={task._id}
                      >

                        <input
                          type="checkbox"
                          checked={task.completed}
                          onChange={() =>
                            toggleTask(
                              routine._id,
                              task._id
                            )
                          }
                        />

                        <span className="task-item-title">
                          {task.title}
                        </span>

                        <button
                          type="button"
                          className="quick-task-delete-btn"
                          aria-label={`Delete task ${task.title}`}
                          title="Delete task"
                          onClick={() =>
                            setDeleteTaskTarget({
                              routineId: routine._id,
                              taskId: task._id,
                              title: task.title,
                            })
                          }
                        >
                          ✕
                        </button>

                      </div>

                    ))}

                    <form
                      className="quick-task-form"
                      onSubmit={(e) => handleQuickAddTask(e, routine._id)}
                    >
                      <input
                        type="text"
                        className="quick-task-input"
                        placeholder="Add a quick task..."
                        value={quickTaskInputs[routine._id] || ""}
                        onChange={(e) =>
                          setQuickTaskInputs((prev) => ({
                            ...prev,
                            [routine._id]: e.target.value,
                          }))
                        }
                        disabled={addingTaskRoutineId === routine._id}
                      />
                      <button
                        type="submit"
                        className="quick-task-add-btn"
                        disabled={addingTaskRoutineId === routine._id}
                      >
                        {addingTaskRoutineId === routine._id ? "Adding..." : "+ Add"}
                      </button>
                    </form>

                  </div>

                </div>
                  );
                })}

            </div>

          )}

        </section>

      </main>

      <ConfirmModal
        isOpen={Boolean(deleteTargetId)}
        title="Delete Routine"
        description="Are you sure you want to delete this entire routine? This action cannot be undone."
        confirmLabel="Delete Routine"
        cancelLabel="Cancel"
        variant="danger"
        loading={deleting}
        onConfirm={confirmDeleteRoutine}
        onCancel={() => setDeleteTargetId(null)}
      />

      <ConfirmModal
        isOpen={Boolean(deleteTaskTarget)}
        title="Delete Task"
        description={`Are you sure you want to delete "${deleteTaskTarget?.title || "this task"}"?`}
        confirmLabel="Delete Task"
        cancelLabel="Cancel"
        variant="danger"
        loading={deletingTask}
        onConfirm={confirmDeleteTask}
        onCancel={() => setDeleteTaskTarget(null)}
      />
    </div>
  );
}

export default Dashboard;