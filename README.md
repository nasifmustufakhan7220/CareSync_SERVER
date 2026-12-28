# CareSync Server

REST API for **CareSync**, a healthcare appointment platform where patients find verified doctors, book and pay for consultation slots, and doctors and admins manage their work from role-based dashboards.

This repository is the backend only. The frontend lives in a separate repository: [CareSync_CLIENT](https://github.com/nasifmustufakhan7220/CareSync_CLIENT).

## Live deployment

| | URL |
| --- | --- |
| Live site (client) | https://care-sync-client-xi.vercel.app |
| Live API (this server) | https://care-sync-server-two.vercel.app |

## Test credentials

Use these accounts on the live site.

| Role | Email | Password |
| --- | --- | --- |
| Admin | _to be added_ | _to be added_ |
| Doctor / Operator | _to be added_ | _to be added_ |
| Patient | _to be added_ | _to be added_ |

Payments run in the SSLCommerz **sandbox**, so no real money is charged. On the sandbox payment page choose any method and press **Success**, **Failed** or **Cancel** to test each result.

## Tech stack

- Node.js, Express 5, TypeScript
- MongoDB with the official native driver (no Mongoose); license files in GridFS
- Better Auth (email/password and Google sign-in) with JWT (`jose`) for API authorization
- Zod request validation, Helmet, CORS allowlist, rate limiting
- SSLCommerz (payments), Google Gemini (AI Health Assistant)
- Vitest and Supertest

## Key features

- **Authentication and roles:** Patient, Doctor/Operator and Admin. Every protected route checks the JWT, the role and the current account status on each request.
- **Doctor search:** public list with department, location and fee filters, sorting and pagination. Only admin-approved doctors are shown.
- **Slots:** doctors create, edit and remove their own consultation slots (Asia/Dhaka time, no overlaps, no past slots).
- **Booking and payment:** a patient books a slot and pays through SSLCommerz. The fee is always calculated on the server. A verified payment confirms the appointment; failed, cancelled or unpaid bookings free the slot again.
- **Consultation:** doctors see their patient queue with the patient's symptoms and medical history, update progress, and write digital prescriptions and consultation notes.
- **Ratings:** patients rate a completed appointment once; doctor averages update automatically.
- **Admin:** doctor verification (with private license documents), account activation, role changes, department management, platform analytics, payment audit and support tickets.
- **Analytics:** MongoDB aggregation pipelines for doctor earnings and platform-wide statistics.
- **AI Health Assistant:** a patient-only chat that suggests a department and matching doctors.
- **Support tickets:** signed-in users send messages from the Contact page; admins resolve them.

## API overview

All routes are under `/api/v1` (authentication is under `/api/auth`). Protected routes need `Authorization: Bearer <token>`; a token is issued by `POST /api/v1/auth/token` for the signed-in session.

| Area | Base path | Access |
| --- | --- | --- |
| Doctors, open slots, departments | `/doctors`, `/all-doctors`, `/slots`, `/departments` | Public |
| Profile and license document | `/profile` | Signed-in user (own data) |
| Booking, appointments, payments, prescriptions, reviews | `/booking`, `/patient/*` | Patient |
| SSLCommerz callbacks | `/payments/sslcommerz` | Called by SSLCommerz; verified on the server |
| AI Health Assistant | `/ai-assistant` | Patient |
| Slots, queue, prescriptions, analytics | `/operator/*`, `/analytics/operator` | Doctor/Operator |
| Users, departments, payments, tickets, analytics | `/admin/*`, `/analytics/admin` | Admin |
| Support tickets | `/support-tickets` | Signed-in user |

Unauthenticated requests get `401`, a wrong role gets `403`, and invalid input gets `422`.

## Local setup

**Requirements:** Node.js 20 or newer, a MongoDB Atlas database, and (optionally) Google OAuth, SSLCommerz sandbox and Gemini credentials.

1. Clone and install:

   ```bash
   git clone https://github.com/nasifmustufakhan7220/CareSync_SERVER.git
   cd CareSync_SERVER
   npm install
   ```

2. Create a `.env` file in the project root with these variables (never commit this file):

   | Variable | Required | Purpose |
   | --- | --- | --- |
   | `DB_USER` | Yes | MongoDB database user |
   | `DB_PASSWORD` | Yes | MongoDB database password |
   | `BETTER_AUTH_URL` | Yes | Public URL of the site that serves `/api/auth` (locally `http://localhost:3000`) |
   | `BETTER_AUTH_SECRET` | Yes | Long random string used to sign sessions and JWTs |
   | `CLIENT_URL` | Yes | URL of the client, used for CORS and redirects (locally `http://localhost:3000`) |
   | `GOOGLE_CLIENT_ID` | Yes | Google OAuth client ID |
   | `GOOGLE_CLIENT_SECRET` | Yes | Google OAuth client secret |
   | `SSLCOMMERZ_STORE_ID` | No | SSLCommerz store ID. Without it, booking works but online payment is unavailable |
   | `SSLCOMMERZ_STORE_PASSWORD` | No | SSLCommerz store password |
   | `SSLCOMMERZ_LIVE` | No | Set to `true` only for a live (non-sandbox) store |
   | `GEMENIE_API_KEY` | No | Google Gemini API key. Without it, the AI assistant is unavailable |
   | `GEMENIE_AI_MODEL` | No | Gemini model name |

   The MongoDB cluster host and database name are set in `src/config/db.ts`. Change them there if you use your own cluster.

3. Start the server:

   ```bash
   npm run dev
   ```

   The API runs on `http://localhost:5000`.

4. Create the first admin. Admin accounts cannot be registered: register a normal account through the client, then set `role` to `"ADMIN"` on that document in the `user` collection. After that, admins can change roles from the dashboard.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the server with auto-reload |
| `npm test` | Run the test suite |
| `npm run typecheck` | Check TypeScript types |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled server |
