const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
require("dotenv").config();

// Fail fast if JWT_SECRET is missing (outside test environments where tests may set it before import)
if (!process.env.JWT_SECRET && process.env.NODE_ENV !== "test") {
  console.error("FATAL: JWT_SECRET environment variable is not set.");
  process.exit(1);
}

const { getAllowedOrigins } = require("./utils/cookieConfig");
const csrfProtection = require("./middleware/csrfMiddleware");
const routineRoutes = require("./routes/routineRoutes");
const authRoutes = require("./routes/authRoutes");
const achievementRoutes = require("./routes/achievementRoutes");
const notificationRoutes = require("./routes/notificationRoutes");

const connectDB = require("./config/db");

const app = express();

// Trust first proxy (required for Secure cookies behind Render/Vercel/Nginx)
app.set("trust proxy", 1);

// =========================
// SECURITY & MIDDLEWARE
// =========================
app.use(helmet());
app.use(cookieParser());

const buildCorsOptions = () => {
  return {
    origin: (origin, callback) => {
      // Allow non-browser requests (e.g., curl, health checks, Node test fetch) with no Origin header
      if (!origin) return callback(null, true);
      const allowedOrigins = getAllowedOrigins();
      const normalizedOrigin = origin.replace(/\/+$/, "");
      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
  };
};

app.use(cors(buildCorsOptions()));

app.use((req, res, next) => {
  // Normalize consecutive slashes in request URLs (e.g., //api/auth -> /api/auth)
  req.url = req.url.replace(/\/{2,}/g, "/");
  next();
});

app.use(express.json({ limit: "100kb" }));
app.use(csrfProtection);

// =========================
// ROUTES
// =========================
app.use("/api/auth", authRoutes);
app.use("/api/routines", routineRoutes);
app.use("/api/achievements", achievementRoutes);
app.use("/api/notifications", notificationRoutes);

// =========================
// HEALTH / TEST ROUTE
// =========================
app.get("/", (req, res) => {
  res.json({
    message: "RoutineOS Backend is Running 🚀",
  });
});

// =========================
// GLOBAL ERROR HANDLER
// =========================
app.use((err, req, res, next) => {
  if (err && err.message === "Not allowed by CORS") {
    return res.status(403).json({ message: "CORS origin not allowed" });
  }

  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON payload" });
  }

  if (process.env.NODE_ENV !== "production") {
    console.error("Unhandled error:", err);
  }

  res.status(err?.status || 500).json({
    message: "Server error",
  });
});

// =========================
// SERVER STARTUP
// =========================
if (require.main === module) {
  connectDB();

  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

module.exports = app;
