import { useEffect, useState } from "react";
import Sidebar from "../components/Sidebar";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";
import { apiFetch, setCsrfToken } from "../utils/apiClient";
import {
  isPushSupported,
  getCurrentBrowserSubscription,
  subscribeBrowserToPush,
  unsubscribeBrowserFromPush,
} from "../utils/pushClient";
import "./Profile.css";

const COMMON_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function Profile() {
  const { user: authUser } = useAuth();
  const toast = useToast();

  const [profile, setProfile] = useState(authUser);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  // Notification Settings state
  const detectedTimezone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      : "UTC";
  const pushSupported = isPushSupported();
  const [permissionStatus, setPermissionStatus] = useState(() =>
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported"
  );
  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [reminderTime, setReminderTime] = useState("09:00");
  const [timezone, setTimezone] = useState(detectedTimezone);
  const [updatingPush, setUpdatingPush] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [profileRes, statusRes] = await Promise.all([
          apiFetch("/api/auth/profile"),
          apiFetch("/api/notifications/status"),
        ]);

        const profileData = await profileRes.json();
        const statusData = statusRes.ok ? await statusRes.json() : null;
        if (!active) return;

        if (!profileRes.ok) {
          setErrorMsg(profileData.message || "Failed to load profile");
          return;
        }

        setErrorMsg("");
        setProfile(profileData.user || authUser);

        if (statusData) {
          setVapidConfigured(Boolean(statusData.vapidConfigured));
          setReminderEnabled(Boolean(statusData.preferences?.enabled));
          setReminderTime(statusData.preferences?.reminderTime || "09:00");
          setTimezone(statusData.preferences?.timezone || detectedTimezone);
          setIsSubscribed((statusData.subscriptionCount || 0) > 0);
        }

        if (pushSupported) {
          try {
            const sub = await getCurrentBrowserSubscription();
            if (active && sub) setIsSubscribed(true);
          } catch {
            // Ignore SW readiness errors on unsupported/headless contexts
          }
        }
      } catch (error) {
        console.error("Error loading profile:", error);
        if (active) setErrorMsg("Unable to load profile details.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [authUser, detectedTimezone, pushSupported]);

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (savingPassword) return;

    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.warning("Please fill in all password fields.");
      return;
    }

    if (newPassword.length < 6) {
      toast.warning("New password must be at least 6 characters long.");
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.warning("New password and confirmation do not match.");
      return;
    }

    if (newPassword === currentPassword) {
      toast.warning("New password must be different from your current password.");
      return;
    }

    try {
      setSavingPassword(true);
      const response = await apiFetch("/api/auth/password", {
        method: "PUT",
        skipUnauthorizedEvent: true,
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        toast.error(data.message || "Failed to update password");
        return;
      }

      if (data.csrfToken) {
        setCsrfToken(data.csrfToken);
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password updated successfully! Other sessions have been signed out.");
    } catch (error) {
      console.error("Password update error:", error);
      toast.error("Unable to update password. Please try again.");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleEnablePush = async () => {
    if (updatingPush) return;

    if (!pushSupported) {
      toast.warning("Background Push API is not supported in this browser.");
      return;
    }

    try {
      setUpdatingPush(true);

      const permission = await Notification.requestPermission();
      setPermissionStatus(permission);

      if (permission !== "granted") {
        toast.warning(
          "Notification permission was denied. Enable notifications in browser settings."
        );
        return;
      }

      const keyRes = await apiFetch("/api/notifications/vapid-public-key");
      const keyData = await keyRes.json();

      if (!keyRes.ok || !keyData.configured || !keyData.publicKey) {
        toast.error("Push notifications are not configured on the server (missing VAPID keys).");
        return;
      }

      const subscription = await subscribeBrowserToPush(keyData.publicKey);

      const subRes = await apiFetch("/api/notifications/subscribe", {
        method: "POST",
        body: JSON.stringify({
          subscription,
          reminderTime,
          timezone,
        }),
      });

      const subData = await subRes.json();
      if (!subRes.ok) {
        toast.error(subData.message || "Failed to save push subscription.");
        return;
      }

      setIsSubscribed(true);
      setReminderEnabled(true);
      toast.success("Background push notifications enabled!");
    } catch (error) {
      console.error("Enable push error:", error);
      toast.error(error.message || "Could not enable push notifications.");
    } finally {
      setUpdatingPush(false);
    }
  };

  const handleDisablePush = async () => {
    if (updatingPush) return;

    try {
      setUpdatingPush(true);
      const endpoint = await unsubscribeBrowserFromPush();

      const res = await apiFetch("/api/notifications/subscribe", {
        method: "DELETE",
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      });

      if (!res.ok) {
        const data = await res.json();
        toast.error(data.message || "Failed to disable push notifications.");
        return;
      }

      setIsSubscribed(false);
      setReminderEnabled(false);
      toast.info("Background push notifications disabled.");
    } catch (error) {
      console.error("Disable push error:", error);
      toast.error("Unable to disable push notifications.");
    } finally {
      setUpdatingPush(false);
    }
  };

  const handleSavePreferences = async (e) => {
    e.preventDefault();
    if (savingPrefs) return;

    try {
      setSavingPrefs(true);
      const res = await apiFetch("/api/notifications/preferences", {
        method: "PUT",
        body: JSON.stringify({
          enabled: reminderEnabled,
          reminderTime,
          timezone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || "Failed to save reminder preferences.");
        return;
      }

      toast.success("Reminder schedule saved!");
    } catch (error) {
      console.error("Save preferences error:", error);
      toast.error("Unable to save reminder preferences.");
    } finally {
      setSavingPrefs(false);
    }
  };

  const formattedCreatedAt = profile?.createdAt
    ? new Date(profile.createdAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

  const timezoneOptions = COMMON_TIMEZONES.includes(detectedTimezone)
    ? COMMON_TIMEZONES
    : [detectedTimezone, ...COMMON_TIMEZONES];

  return (
    <div className="profile-page">
      <Sidebar />

      <main className="profile-main">
        <div className="profile-header">
          <h1>👤 Profile & Account Settings</h1>
          <p>View your account details, manage security, and configure background reminders.</p>
        </div>

        {errorMsg && (
          <div className="profile-error-banner" role="alert">
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="profile-loading">Loading your profile...</div>
        ) : (
          <div className="profile-grid">
            {/* ACCOUNT DETAILS CARD */}
            <section className="profile-card">
              <h2>Account Details</h2>
              <p className="profile-card-subtitle">
                Your authenticated RoutineOS profile information.
              </p>

              <div className="profile-info-list">
                <div className="profile-info-row">
                  <span className="profile-info-label">Name</span>
                  <strong className="profile-info-value">
                    {profile?.name || "—"}
                  </strong>
                </div>

                <div className="profile-info-row">
                  <span className="profile-info-label">Email</span>
                  <strong className="profile-info-value">
                    {profile?.email || "—"}
                  </strong>
                </div>

                {formattedCreatedAt && (
                  <div className="profile-info-row">
                    <span className="profile-info-label">Member Since</span>
                    <strong className="profile-info-value">
                      {formattedCreatedAt}
                    </strong>
                  </div>
                )}
              </div>
            </section>

            {/* ACCOUNT SETTINGS: CHANGE PASSWORD */}
            <section className="profile-card">
              <h2>Change Password</h2>
              <p className="profile-card-subtitle">
                Updating your password signs out older sessions on other devices.
              </p>

              <form className="profile-password-form" onSubmit={handlePasswordChange}>
                <div className="profile-form-group">
                  <label htmlFor="current-password">Current Password</label>
                  <input
                    id="current-password"
                    type="password"
                    placeholder="Enter current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </div>

                <div className="profile-form-group">
                  <label htmlFor="new-password">New Password</label>
                  <input
                    id="new-password"
                    type="password"
                    placeholder="At least 6 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </div>

                <div className="profile-form-group">
                  <label htmlFor="confirm-password">Confirm New Password</label>
                  <input
                    id="confirm-password"
                    type="password"
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </div>

                <button
                  type="submit"
                  className="profile-save-btn"
                  disabled={savingPassword}
                >
                  {savingPassword ? "Updating Password..." : "Update Password"}
                </button>
              </form>
            </section>

            {/* NOTIFICATION SETTINGS CARD */}
            <section className="profile-card profile-card-wide">
              <h2>🔔 Background Push Notifications</h2>
              <p className="profile-card-subtitle">
                Receive daily routine reminders even when RoutineOS is closed (requires browser permission and server push configuration).
              </p>

              <div className="profile-info-list" style={{ marginBottom: "18px" }}>
                <div className="profile-info-row">
                  <span className="profile-info-label">Browser Support</span>
                  <strong className="profile-info-value">
                    {pushSupported ? "Supported" : "Not Supported"}
                  </strong>
                </div>

                <div className="profile-info-row">
                  <span className="profile-info-label">Permission Status</span>
                  <strong className="profile-info-value" style={{ textTransform: "capitalize" }}>
                    {permissionStatus}
                  </strong>
                </div>

                <div className="profile-info-row">
                  <span className="profile-info-label">Push Subscription</span>
                  <strong className="profile-info-value">
                    {isSubscribed
                      ? "Active on this device"
                      : vapidConfigured
                        ? "Not subscribed"
                        : "Server VAPID not configured"}
                  </strong>
                </div>
              </div>

              <div className="push-toggle-actions">
                {!isSubscribed ? (
                  <button
                    type="button"
                    className="profile-save-btn"
                    onClick={handleEnablePush}
                    disabled={updatingPush || !pushSupported || permissionStatus === "denied"}
                  >
                    {updatingPush ? "Enabling..." : "Enable Push Notifications"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="profile-danger-btn"
                    onClick={handleDisablePush}
                    disabled={updatingPush}
                  >
                    {updatingPush ? "Disabling..." : "Disable Push Notifications"}
                  </button>
                )}
              </div>

              {permissionStatus === "denied" && (
                <p className="push-hint-warning">
                  Notifications are blocked by your browser. Please allow notifications in site settings to enable background reminders.
                </p>
              )}

              <form className="profile-password-form" onSubmit={handleSavePreferences} style={{ marginTop: "18px" }}>
                <div className="profile-form-row">
                  <div className="profile-form-group">
                    <label htmlFor="reminder-time">Daily Reminder Time</label>
                    <input
                      id="reminder-time"
                      type="time"
                      value={reminderTime}
                      onChange={(e) => setReminderTime(e.target.value)}
                      required
                    />
                  </div>

                  <div className="profile-form-group">
                    <label htmlFor="reminder-timezone">Timezone</label>
                    <select
                      id="reminder-timezone"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                    >
                      {timezoneOptions.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  className="profile-save-btn"
                  disabled={savingPrefs}
                >
                  {savingPrefs ? "Saving Schedule..." : "Save Reminder Schedule"}
                </button>
              </form>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

export default Profile;
