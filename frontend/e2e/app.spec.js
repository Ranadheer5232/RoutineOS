import { test, expect } from "@playwright/test";

test.describe("RoutineOS End-to-End Journeys", () => {
  test("A. Authentication: register, login (HttpOnly cookie, no localStorage token), refresh, logout, and protected route guard", async ({
    page,
    context,
  }) => {
    // 1. Unauthenticated access to protected route redirects to Login
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/");

    // 2. Register a new user and verify CSRF initialization, cookie storage, and X-CSRF-Token header
    let csrfInitCalled = false;
    let registerHeaderToken = null;
    page.on("request", (req) => {
      if (req.url().includes("/api/auth/csrf-token")) {
        csrfInitCalled = true;
      }
      if (req.url().includes("/api/auth/register") && req.method() === "POST") {
        registerHeaderToken = req.headers()["x-csrf-token"] || null;
      }
    });

    await page.goto("/register");
    await page.getByPlaceholder("Enter your name").fill("E2E User");
    await page.getByPlaceholder("Enter your email").fill("e2e@example.com");
    await page.getByPlaceholder("Create a password").fill("password123");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page.locator(".toast-message", { hasText: "Account created successfully!" })).toBeVisible();
    expect(csrfInitCalled).toBe(true);
    expect(registerHeaderToken).toBeTruthy();

    const preLoginCookies = await context.cookies();
    const csrfCookie = preLoginCookies.find((c) => c.name === "routineos_csrf");
    expect(csrfCookie).toBeTruthy();
    expect(csrfCookie.value).toBe(registerHeaderToken);

    await expect(page).toHaveURL("/", { timeout: 5000 });

    // 3. Login
    await page.getByPlaceholder("Enter your email").fill("e2e@example.com");
    await page.getByPlaceholder("Enter your password").fill("password123");
    await page.getByRole("button", { name: "Login" }).click();

    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByText("Good to see you, E2E User")).toBeVisible();

    // 4. Verify no JWT token in localStorage and HttpOnly cookie is set
    const localToken = await page.evaluate(() => localStorage.getItem("token"));
    expect(localToken).toBeNull();

    const cookies = await context.cookies();
    const authCookie = cookies.find((c) => c.name === "routineos_token");
    expect(authCookie).toBeTruthy();
    expect(authCookie.httpOnly).toBe(true);

    // 5. Page refresh keeps user authenticated
    await page.reload();
    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByText("Good to see you, E2E User")).toBeVisible();

    // 6. Logout clears session and redirects to Login
    await page.getByRole("button", { name: /Logout/i }).click();
    await expect(page).toHaveURL("/");

    // 7. Accessing protected route after logout redirects to Login
    await page.goto("/my-routines");
    await expect(page).toHaveURL("/");
  });

  test("B & C & D. Routine CRUD, categories, task completion, toast, ConfirmModal (cancel + Escape + delete), and navigation", async ({
    page,
  }) => {
    // Login with registered user (or register if fresh)
    await page.goto("/register");
    await page.getByPlaceholder("Enter your name").fill("Routine Tester");
    await page.getByPlaceholder("Enter your email").fill("tester@example.com");
    await page.getByPlaceholder("Create a password").fill("password123");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });

    await page.getByPlaceholder("Enter your email").fill("tester@example.com");
    await page.getByPlaceholder("Enter your password").fill("password123");
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL("/dashboard");

    // 1. Create a routine with Fitness category
    await page.getByRole("button", { name: "+ Add Routine" }).first().click();
    await expect(page).toHaveURL("/add-routine");

    await page.getByPlaceholder("Example: Morning Workout").fill("Morning Cardio");
    await page.getByRole("button", { name: /Fitness & Health/i }).click();
    await page.getByPlaceholder("Task 1").fill("20m Jog");
    await page.getByRole("button", { name: "Create Routine" }).click();

    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByText("Morning Cardio")).toBeVisible();
    // Category badge on Dashboard (verifying Phase 1 category fix!)
    await expect(page.locator(".routine-category-badge", { hasText: "Fitness & Health" })).toBeVisible();

    // 2. Complete and uncomplete task
    const checkbox = page.locator(".task-item input[type='checkbox']").first();
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect(page.getByText("1/1").first()).toBeVisible();

    await checkbox.click();
    await expect(checkbox).not.toBeChecked();

    // 3. Edit routine
    await page.getByRole("button", { name: /My Routines/i }).click();
    await expect(page).toHaveURL("/my-routines");
    await page.getByRole("button", { name: /Edit/i }).first().click();
    await expect(page).toHaveURL(/\/edit-routine\//);

    const titleInput = page.getByPlaceholder("Routine title");
    await titleInput.fill("Morning Cardio Updated");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page).toHaveURL("/my-routines");
    await expect(page.getByText("Morning Cardio Updated")).toBeVisible();

    // 4. ConfirmModal: open, cancel via Escape, then delete
    await page.getByRole("button", { name: /Delete/i }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Morning Cardio Updated")).toBeVisible();

    await page.getByRole("button", { name: /Delete/i }).first().click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Delete Routine" }).click();
    await expect(page.getByText("Routine deleted successfully")).toBeVisible();
    await expect(page.getByText("Morning Cardio Updated")).toBeHidden();

    // 5. Navigate through Analytics, History, Achievements, Dark mode
    await page.getByRole("button", { name: /Analytics/i }).click();
    await expect(page).toHaveURL("/analytics");
    await expect(page.getByText("Analytics & Insights")).toBeVisible();

    await page.getByRole("button", { name: /History/i }).click();
    await expect(page).toHaveURL("/history");
    await expect(page.getByText("Completion History & Calendar")).toBeVisible();

    await page.getByRole("button", { name: /Achievements/i }).click();
    await expect(page).toHaveURL("/achievements");
    await expect(page.getByText("Your Achievements")).toBeVisible();

    // Dark mode toggle
    await page.locator(".theme-toggle").click();
    await expect(page.locator("body")).toHaveClass(/dark-mode/);
  });

  test("A6. Expired/invalid session triggers graceful 401 logout", async ({
    page,
    context,
  }) => {
    await page.goto("/register");
    await page.getByPlaceholder("Enter your name").fill("Session User");
    await page.getByPlaceholder("Enter your email").fill("session@example.com");
    await page.getByPlaceholder("Create a password").fill("password123");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });

    await page.getByPlaceholder("Enter your email").fill("session@example.com");
    await page.getByPlaceholder("Enter your password").fill("password123");
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL("/dashboard");

    // Clear cookies to simulate expired/invalid session on next API call
    await context.clearCookies();
    await page.reload();
    await expect(page).toHaveURL("/");
  });

  test("E. Profile, Password Change, and Dashboard Quick-Task Add/Delete", async ({
    page,
  }) => {
    await page.goto("/register");
    await page.getByPlaceholder("Enter your name").fill("Profile User");
    await page.getByPlaceholder("Enter your email").fill("profile@example.com");
    await page.getByPlaceholder("Create a password").fill("initialpass1");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });

    await page.getByPlaceholder("Enter your email").fill("profile@example.com");
    await page.getByPlaceholder("Enter your password").fill("initialpass1");
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL("/dashboard");

    // 1. Create a routine and test inline Quick-Task add & delete on Dashboard
    await page.getByRole("button", { name: "+ Add Routine" }).first().click();
    await page.getByPlaceholder("Example: Morning Workout").fill("Quick Task Routine");
    await page.getByPlaceholder("Task 1").fill("Base Task");
    await page.getByRole("button", { name: "Create Routine" }).click();
    await expect(page).toHaveURL("/dashboard");

    await page.getByPlaceholder("Add a quick task...").first().fill("Inline Quick Task");
    await page.getByRole("button", { name: "+ Add", exact: true }).first().click();
    await expect(page.locator(".task-item-title", { hasText: "Inline Quick Task" })).toBeVisible();
    await expect(page.locator(".toast-message", { hasText: "Task added" })).toBeVisible();

    await page.getByRole("button", { name: "Delete task Inline Quick Task" }).click();
    const taskDialog = page.getByRole("dialog");
    await expect(taskDialog).toBeVisible();
    await taskDialog.getByRole("button", { name: "Delete Task" }).click();
    await expect(page.locator(".task-item-title", { hasText: "Inline Quick Task" })).toBeHidden();
    await expect(page.locator(".toast-message", { hasText: "Task deleted" })).toBeVisible();

    // 2. Open Profile page and verify details & Notification Settings UI
    await page.getByRole("button", { name: /Profile/i }).click();
    await expect(page).toHaveURL("/profile");
    await expect(page.getByText("Profile User")).toBeVisible();
    await expect(page.getByText("profile@example.com")).toBeVisible();
    await expect(page.getByText("Background Push Notifications")).toBeVisible();

    // Update reminder schedule and verify toast
    await page.getByLabel("Daily Reminder Time").fill("08:15");
    await page.getByLabel("Timezone").selectOption("Asia/Kolkata");
    await page.getByRole("button", { name: "Save Reminder Schedule" }).click();
    await expect(
      page.locator(".toast-message", { hasText: "Reminder schedule saved!" })
    ).toBeVisible();

    // 3. Change password and log back in with new password
    await page.getByLabel("Current Password").fill("initialpass1");
    await page.getByLabel("New Password", { exact: true }).fill("updatedpass2");
    await page.getByLabel("Confirm New Password").fill("updatedpass2");
    await page.getByRole("button", { name: "Update Password" }).click();
    await expect(
      page.locator(".toast-message", { hasText: "Password updated successfully!" })
    ).toBeVisible();

    await page.getByRole("button", { name: /Logout/i }).click();
    await expect(page).toHaveURL("/");

    await page.getByPlaceholder("Enter your email").fill("profile@example.com");
    await page.getByPlaceholder("Enter your password").fill("updatedpass2");
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByText("Good to see you, Profile User")).toBeVisible();
  });
});
