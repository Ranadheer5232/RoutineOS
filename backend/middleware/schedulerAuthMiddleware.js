const crypto = require("crypto");

const timingSafeMatch = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Protects machine-to-machine scheduler endpoints using X-Scheduler-Secret.
 */
const requireSchedulerSecret = (req, res, next) => {
  const configuredSecret = process.env.SCHEDULER_SECRET;
  if (!configuredSecret) {
    return res.status(503).json({
      message: "Scheduler secret is not configured on this server",
    });
  }

  const provided = req.get("X-Scheduler-Secret");
  if (!timingSafeMatch(provided, configuredSecret)) {
    return res.status(401).json({
      message: "Unauthorized scheduler request",
    });
  }

  return next();
};

module.exports = requireSchedulerSecret;
