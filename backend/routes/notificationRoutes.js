const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();

const protect = require("../middleware/authMiddleware");
const requireSchedulerSecret = require("../middleware/schedulerAuthMiddleware");
const {
  getVapidPublicKey,
  getNotificationStatus,
  subscribePush,
  unsubscribePush,
  updatePreferences,
  dispatchReminders,
} = require("../controllers/notificationController");

const pushLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  message: {
    message: "Too many notification requests, please try again later.",
  },
});

router.get("/vapid-public-key", protect, getVapidPublicKey);
router.get("/status", protect, getNotificationStatus);
router.post("/subscribe", protect, pushLimiter, subscribePush);
router.delete("/subscribe", protect, pushLimiter, unsubscribePush);
router.put("/preferences", protect, pushLimiter, updatePreferences);

// Protected machine-to-machine scheduler endpoint
router.post("/dispatch", requireSchedulerSecret, dispatchReminders);

module.exports = router;
