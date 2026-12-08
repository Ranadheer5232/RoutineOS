const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { AUTH_COOKIE_NAME } = require("../utils/cookieConfig");

const protect = async (req, res, next) => {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME];

    if (!token) {
      return res.status(401).json({
        message: "Not authorized, no session cookie provided",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.userId).select("-password");

    if (!user) {
      return res.status(401).json({
        message: "User not found",
      });
    }

    // Invalidate tokens issued prior to the user's most recent password change
    if (user.passwordChangedAt && typeof decoded.iat === "number") {
      const changedTimestamp = Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);
      if (decoded.iat < changedTimestamp) {
        return res.status(401).json({
          message: "Session expired due to password change. Please log in again.",
        });
      }
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({
      message: "Not authorized, session expired or invalid",
    });
  }
};

module.exports = protect;
