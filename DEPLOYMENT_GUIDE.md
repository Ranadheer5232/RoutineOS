# 🚀 RoutineOS - Production Deployment Guide

Deploy **RoutineOS** completely **FREE** using:
- **Backend (Node.js/Express + MongoDB Atlas)**: on [Render](https://render.com) (or Railway)
- **Frontend (React + Vite PWA)**: on [Vercel](https://vercel.com) (or Netlify)

---

## 📋 Prerequisites Checklist

1. [x] **MongoDB Atlas**: Cloud Database cluster is created and running.
2. [ ] **GitHub Repository**: Push your RoutineOS project to GitHub.
3. [ ] **Render Account**: [https://render.com](https://render.com) (Free tier)
4. [ ] **Vercel Account**: [https://vercel.com](https://vercel.com) (Free tier)

---

## 🗄️ Step 1: Ensure MongoDB Atlas Network Access

Before deploying, ensure Render's servers can connect to your MongoDB Atlas cluster:
1. Open [MongoDB Atlas](https://cloud.mongodb.com/).
2. In the left sidebar, navigate to **Security** ➔ **Network Access**.
3. Check if `0.0.0.0/0` (Allow Access from Anywhere) is listed.
4. If not, click **+ Add IP Address** ➔ Select **Allow Access From Anywhere (`0.0.0.0/0`)** ➔ Click **Confirm**.

---

## ⚙️ Step 2: Deploy Backend to Render

1. Log in to [Render](https://dashboard.render.com/).
2. Click **New +** ➔ Select **Web Service**.
3. Connect your GitHub repository.
4. Configure the service settings:
   - **Name**: `routineos-backend` (or any custom name)
   - **Region**: Choose closest to you (e.g., Singapore, Oregon, Frankfurt)
   - **Root Directory**: `RoutineOS/backend` *(or `backend` if repo root)*
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: `Free`
5. Scroll down to **Environment Variables** and add:
   | Key | Value |
   |---|---|
   | `PORT` | `5000` |
   | `MONGO_URI` | `Your MongoDB Connection String from backend/.env` |
   | `JWT_SECRET` | `Your JWT Secret Key` |
   | `CLIENT_URL` | `*` (or your Vercel URL once created in Step 3) |
6. Click **Create Web Service**.
7. Wait 1-2 minutes for the build to finish. Once live, copy your backend URL:
   > 📌 Example: `https://routineos-backend.onrender.com`

---

## 🌐 Step 3: Deploy Frontend to Vercel

1. Log in to [Vercel](https://vercel.com/).
2. Click **Add New...** ➔ **Project**.
3. Import your GitHub repository.
4. Configure the Project:
   - **Framework Preset**: `Vite`
   - **Root Directory**: Click **Edit** and select `RoutineOS/frontend` *(or `frontend`)*
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
5. Expand **Environment Variables** and add:
   | Key | Value |
   |---|---|
   | `VITE_API_URL` | `https://routineos-backend.onrender.com` *(Your Render backend URL from Step 2)* |
6. Click **Deploy**.
7. Vercel will build and deploy your app in ~30 seconds!
8. Click the generated live URL to open your production **RoutineOS** app! 🎉

---

## 🔄 Step 4: Final Link (Optional Best Practice)

Once you have your live Vercel URL (e.g., `https://routine-os.vercel.app`):
1. Go back to your Render backend dashboard ➔ **Environment**.
2. Update `CLIENT_URL` to `https://routine-os.vercel.app`.
3. Save changes (Render will automatically re-deploy in seconds).

---

## 🛠️ Alternative Deployment (Netlify)

If you prefer **Netlify** instead of Vercel:
1. In Netlify, click **Add new site** ➔ **Import an existing project**.
2. Select your repository.
3. Base directory: `RoutineOS/frontend`
4. Build command: `npm run build`
5. Publish directory: `dist`
6. Environment variable: `VITE_API_URL` = `https://your-backend-url.onrender.com`
7. Click **Deploy**. *(The included `_redirects` file handles client-side routing automatically)*.

---

## 🔒 Same-Site Proxy Architecture (Recommended for HttpOnly Cookies)

Because modern browsers (Safari ITP, Chrome) restrict third-party cookies across separate `*.vercel.app` and `*.onrender.com` domains, RoutineOS includes a **Same-Site Reverse Proxy** configuration:

### Production (Vercel Rewrites)
1. Edit `RoutineOS/frontend/vercel.json` and replace `https://your-backend-service.onrender.com` with your actual Render backend URL.
2. In Vercel **Environment Variables**, leave `VITE_API_URL` unset (or empty) so frontend requests use relative `/api/*` paths on the Vercel origin.
3. In Render **Environment Variables**, set:
   - `NODE_ENV=production`
   - `CLIENT_URL=https://<your-vercel-domain>.vercel.app`
   - `SAME_SITE_PROXY=true` (sets `SameSite=Lax; Secure; HttpOnly` first-party cookies)

### Local Development (Vite Proxy)
- `RoutineOS/frontend/vite.config.js` proxies `/api/*` to `http://localhost:5000`.
- Leave `VITE_API_URL` empty in `frontend/.env` (or set `http://localhost:5000` if needed).

### Rollback Instructions (Direct Cross-Site Mode)
If you need to revert to direct cross-origin requests without Vercel Rewrites:
1. Set `VITE_API_URL=https://<your-render-backend>.onrender.com` in Vercel.
2. Set `SAME_SITE_PROXY=false` (or `COOKIE_SAME_SITE=none`) and `CLIENT_URL=https://<your-vercel-domain>.vercel.app` in Render.
3. Remove the `/api/:path*` rewrite rule from `RoutineOS/frontend/vercel.json` and redeploy.

---

## 🔔 Background Web Push Notifications & Scheduler Setup

RoutineOS supports background Web Push notifications via the browser Push API, Service Worker (`public/sw.js`), VAPID authentication (`web-push`), and a protected server-side scheduler endpoint (`POST /api/notifications/dispatch`).

### 1. Generate VAPID Keys (Run Locally)
```bash
npx web-push generate-vapid-keys
```
Copy the generated `Public Key` and `Private Key` into your Render backend environment variables (**never** commit them to Git).

### 2. Required Backend Environment Variables
| Key | Description |
|---|---|
| `VAPID_PUBLIC_KEY` | Public VAPID key shared with browsers during subscription |
| `VAPID_PRIVATE_KEY` | Secret VAPID key used by `web-push` to sign push payloads |
| `VAPID_SUBJECT` | Contact URI (e.g., `mailto:you@example.com`) |
| `SCHEDULER_SECRET` | High-entropy shared secret sent via `X-Scheduler-Secret` header |

### 3. Production Scheduler Configuration
Because Render's free web service tier sleeps after 15 minutes of inactivity, **do not rely on an in-memory `setInterval`**. Instead, configure a persistent external cron trigger (e.g., **Render Cron Job** on a paid plan, **cron-job.org**, or a **GitHub Actions scheduled workflow**) to send an HTTP `POST` every 10–15 minutes:
- **URL:** `https://<your-backend-url>/api/notifications/dispatch`
- **Method:** `POST`
- **Header:** `X-Scheduler-Secret: <your SCHEDULER_SECRET>`

The endpoint includes a 2-hour catch-up window and a MongoDB `PushDeliveryLog` unique index (`user + date + reminderTime`) so delayed cron runs still deliver once without sending duplicates.

### 4. Browser, OS & Device Limitations
- Push delivery cannot be guaranteed when a device is offline, battery-saver / Do Not Disturb mode suppresses notifications, or the user has blocked site notifications.
- On iOS/iPadOS Safari, Web Push requires iOS 16.4+ and the user must install RoutineOS to the Home Screen ("Add to Home Screen") as a PWA.
- On Windows/macOS/Android desktop/mobile browsers, closing the RoutineOS tab still allows background push delivery as long as the OS/browser push service is running.

### 5. Local Testing & Troubleshooting
- Visit `/profile` → **Background Push Notifications** → click **Enable Push Notifications**.
- Trigger a local dispatch manually (with `VAPID_*` and `SCHEDULER_SECRET` set in `backend/.env`):
  `curl -X POST http://localhost:5000/api/notifications/dispatch -H "X-Scheduler-Secret: <secret>"`
- If delivery fails with `410 Gone` or `404`, RoutineOS automatically removes the expired subscription.
