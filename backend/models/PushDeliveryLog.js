const mongoose = require("mongoose");

const pushDeliveryLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    date: {
      type: String,
      required: true,
    },
    reminderTime: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ["in_progress", "sent", "partial", "failed"],
      required: true,
    },
    lockedAt: {
      type: Date,
      default: Date.now,
    },
    lockToken: {
      type: String,
      default: null,
    },
    deliveredEndpoints: {
      type: [String],
      default: [],
    },
    attempts: {
      type: Number,
      default: 1,
    },
    sentCount: {
      type: Number,
      default: 0,
    },
    lastError: {
      type: String,
      default: "",
    },
    sentAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

pushDeliveryLogSchema.index(
  { user: 1, date: 1, reminderTime: 1 },
  { unique: true }
);

const PushDeliveryLog = mongoose.model("PushDeliveryLog", pushDeliveryLogSchema);

module.exports = PushDeliveryLog;
