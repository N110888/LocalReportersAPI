# LocalReporters Backend (`v0.9.0`)

Shared production REST API and MongoDB layer serving the Website, Admin Panel, and Mobile App.

## Tech Stack
- **Runtime**: Node.js (>= 20) + Express.js + TypeScript
- **Database**: MongoDB + Mongoose
- **Validation & Security**: Zod, Helmet, CORS allowlist, HPP, express-rate-limit, NoSQL key sanitization, Pino redaction
- **OTP Provider**: MSG91 via `OPT_SENDER_AUTH_KEY` (no Twilio)

## Setup

```bash
cp .env.example .env
npm install
npm run seed:all
npm run dev
```

## Endpoints (`v0.9.0`)
- **Health**: `GET /api/health`
- **Auth**: `POST /api/auth/send-otp`, `POST /api/auth/verify-otp`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`, `PUT /api/auth/me/preferences`
- **Locations**: `GET /api/locations/states`, `/districts`, `/constituencies`, `/mandals`, `/villages`, `/search`, `/:id`
- **Reference**: `GET /api/categories`, `GET /api/organizations`, `GET /api/public/stats`
- **Journalists**: `POST /api/journalists/register`, `GET /api/journalists/me`, `PUT /api/journalists/profile`, `POST /api/journalists/verification-request`, `GET /api/journalists`, `GET /api/journalists/:id`
- **Uploads (AWS S3)**: `POST /api/uploads/presign`, `POST /api/uploads/:id/confirm`, `GET /api/uploads/:id/download-url`
- **Submissions**: `POST /api/submissions`, `GET /api/submissions/my`, `GET /api/submissions/:id`, `PUT /api/submissions/:id/status`, `PATCH /api/submissions/:id/save`, `PATCH /api/submissions/:id/contact-permission`
- **Notifications (FCM)**: `GET /api/notifications`, `POST /api/notifications/read-all`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/device-token`, `DELETE /api/notifications/device-token`
- **Messaging (Socket.IO + REST)**: `POST /api/messages`, `GET /api/messages/thread/:submissionId`, `GET /api/messages/thread/:submissionId/:journalistProfileId`
- **Safety (Reports & Blocks)**: `POST /api/reports`, `GET /api/reports/my`, `GET /api/blocks`, `POST /api/blocks`, `DELETE /api/blocks/:blockedUserId`
- **Org Admin (`org_admin` role)**: `GET /api/org-admin/profile`, `GET /api/org-admin/journalists`, `PATCH /api/org-admin/journalists/:id`, `DELETE /api/org-admin/journalists/:id/affiliation`
- **AI Triage (`journalist`/`admin`/`org_admin`)**: `POST /api/ai/triage-lead`
- **Admin (`admin` role)**: `GET /api/admin/stats`, `GET /api/admin/analytics`, `GET /api/admin/journalists`, `GET /api/admin/journalists/:id`, `PATCH /api/admin/journalists/:id/status`, `PATCH /api/admin/journalists/:id/verification`, `PATCH /api/admin/journalists/:id/affiliation`, `GET /api/admin/organizations`, `POST /api/admin/organizations`, `PATCH /api/admin/organizations/:id`, `POST /api/admin/org-admins`, `GET /api/admin/locations`, `POST /api/admin/locations`, `POST /api/admin/locations/import`, `PATCH /api/admin/locations/:id`, `GET /api/admin/reports`, `PATCH /api/admin/reports/:id`, `GET /api/admin/audit-logs`

## Scripts
- `npm run build` — Type-check & compile to `dist/`
- `npm test` — Run Vitest + Supertest integration suite against an isolated `mongod`
- `npm run seed:locations` — Idempotent seed of Andhra Pradesh & Telangana location hierarchy
- `npm run seed:organizations` — Idempotent seed of starter regional & national media organizations
- `ADMIN_MOBILE_NUMBER=9876543210 npm run seed:admin` — Bootstrap an administrator account for OTP sign-in
