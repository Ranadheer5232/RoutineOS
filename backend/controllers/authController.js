const crypto = require("crypto");
const User = require("../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const {
  AUTH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  getAuthCookieOptions,
  getAuthClearCookieOptions,
  getCsrfCookieOptions,
  getCsrfClearCookieOptions,
} = require("../utils/cookieConfig");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const generateCsrfToken = () => crypto.randomBytes(32).toString("hex");

// =========================
// GET CSRF TOKEN
// =========================
const getCsrfToken = (req, res) => {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  const csrfToken =
    typeof existing === "string" && existing.length >= 32
      ? existing
      : generateCsrfToken();

  res.set("Cache-Control", "no-store");
  res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());
  res.status(200).json({ csrfToken });
};

// =========================
// REGISTER USER
// =========================
const registerUser = async (req, res) => {
  try {
    const { name, email, password } = req.body || {};

    if (typeof name !== "string" || typeof email !== "string" || typeof password !== "string") {
      return res.status(400).json({
        message: "Please provide name, email, and password",
      });
    }

    const trimmedName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();

    if (!trimmedName || !normalizedEmail || !password) {
      return res.status(400).json({
        message: "Please provide name, email, and password",
      });
    }

    if (trimmedName.length > 100) {
      return res.status(400).json({
        message: "Name must be 100 characters or less",
      });
    }

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({
        message: "Please provide a valid email address",
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        message: "Password must be at least 6 characters long",
      });
    }

    const existingUser = await User.findOne({ email: normalizedEmail });

    if (existingUser) {
      return res.status(400).json({
        message: "User already exists",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      name: trimmedName,
      email: normalizedEmail,
      password: hashedPassword,
    });

    res.status(201).json({
      message: "User registered successfully",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
      },
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(400).json({
        message: "User already exists",
      });
    }

    if (process.env.NODE_ENV !== "production") {
      console.error("Register error:", error.message);
    }

    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// LOGIN USER (HTTPONLY COOKIE)
// =========================
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== "string" || typeof password !== "string") {
      return res.status(400).json({
        message: "Please provide email and password",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password) {
      return res.status(400).json({
        message: "Please provide email and password",
      });
    }

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    // Set HttpOnly auth cookie & rotate CSRF cookie
    const csrfToken = generateCsrfToken();
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());
    res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());

    res.status(200).json({
      message: "Login successful",
      csrfToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
      },
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Login error:", error.message);
    }

    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// LOGOUT USER
// =========================
const logoutUser = (req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, getAuthClearCookieOptions());
  res.clearCookie(CSRF_COOKIE_NAME, getCsrfClearCookieOptions());
  res.status(200).json({
    message: "Logged out successfully",
  });
};

// =========================
// GET USER PROFILE
// =========================
const getUserProfile = async (req, res) => {
  try {
    res.status(200).json({
      user: req.user,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Profile error:", error.message);
    }

    res.status(500).json({
      message: "Server error",
    });
  }
};

// =========================
// CHANGE PASSWORD
// =========================
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (typeof currentPassword !== "string" || typeof newPassword !== "string") {
      return res.status(400).json({
        message: "Please provide current password and new password",
      });
    }

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        message: "Please provide current password and new password",
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        message: "New password must be at least 6 characters long",
      });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({
        message: "New password must be different from your current password",
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(401).json({
        message: "Current password is incorrect",
      });
    }

    const now = new Date();
    user.password = await bcrypt.hash(newPassword, 10);
    user.passwordChangedAt = now;
    await user.save();

    // Issue fresh session token issued at/after passwordChangedAt, invalidating older sessions
    const freshToken = jwt.sign(
      { userId: user._id, iat: Math.floor(now.getTime() / 1000) + 1 },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );
    const csrfToken = generateCsrfToken();
    res.cookie(AUTH_COOKIE_NAME, freshToken, getAuthCookieOptions());
    res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());

    res.status(200).json({
      message: "Password updated successfully",
      csrfToken,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Change password error:", error.message);
    }

    res.status(500).json({
      message: "Server error",
    });
  }
};

module.exports = {
  getCsrfToken,
  registerUser,
  loginUser,
  logoutUser,
  getUserProfile,
  changePassword,
};
