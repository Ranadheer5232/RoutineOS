const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();

const {
  getCsrfToken,
  registerUser,
  loginUser,
  logoutUser,
  getUserProfile,
  changePassword,
} = require("../controllers/authController");

const protect = require("../middleware/authMiddleware");

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  message: {
    message: "Too many authentication attempts, please try again later.",
  },
});

router.get("/csrf-token", getCsrfToken);
router.post("/register", authLimiter, registerUser);
router.post("/login", authLimiter, loginUser);
router.post("/logout", logoutUser);

// Protected routes
router.get("/profile", protect, getUserProfile);
router.put("/password", protect, authLimiter, changePassword);

module.exports = router;
