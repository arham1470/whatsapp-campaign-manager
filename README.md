# WAManager — WhatsApp Bulk Campaign Manager & AI Ambassador

A self-hosted WhatsApp bulk messaging, campaign management, and AI auto-reply workspace built with **Node.js**, **Express**, and **whatsapp-web.js**. Create reusable contact lists and message templates, attach images, preview messages in real time, send live test messages, track delivery/read receipts via Server-Sent Events (SSE), and run an **AI Campus Marketing Ambassador** with multi-provider failover, a course knowledge base, and CSV/PDF lead reporting.

---

## Table of Contents

- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Environment Configuration (`.env`)](#environment-configuration-env)
  - [Running & Accessing the App](#running--accessing-the-app)
  - [Linking WhatsApp](#linking-whatsapp)
- [Features Guide & Screenshots](#features-guide--screenshots)
  - [Landing Page (`/`) & Authentication (`/login`)](#landing-page--authentication-login)
  - [1. Dashboard (`/dashboard`)](#1-dashboard-dashboard)
  - [2. New Campaign Builder (`/create`)](#2-new-campaign-builder-create)
  - [3. Campaign History (`/history`)](#3-campaign-history-history)
  - [4. Live Message Tracking (`/monitor`)](#4-live-message-tracking-monitor)
  - [5. Saved Templates (`/templates`)](#5-saved-templates-templates)
  - [6. Saved Contact Lists (`/contacts`)](#6-saved-contact-lists-contacts)
  - [7. AI Campus Marketing Ambassador (`/ai`)](#7-ai-campus-marketing-ambassador-ai)
  - [8. Built-in Docs (`/docs`), Session Controls & `!ping`](#8-built-in-docs-docs-session-controls--ping)
- [Phone Number Normalization & CSV Rules](#phone-number-normalization--csv-rules)
- [Security Architecture](#security-architecture)
- [API Reference](#api-reference)
- [Project Structure](#project-structure)
- [Data Persistence & Recovery](#data-persistence--recovery)

---

## Key Features

- **Public Landing & Authenticated Workspace**: Includes a public product landing page (`/`) and an HMAC-signed cookie authentication gate (`/login`) protecting all workspace pages and APIs.
- **Multi-Page Web Workspace**: Clean, responsive UI with a collapsible sidebar, mobile drawer, confirmation modals, toast notifications, and an integrated `/docs` guide.
- **Real-Time Updates (SSE)**: Live WhatsApp connection status, QR code rendering, campaign progress, recipient ACK updates, and AI conversation/config changes streamed over `GET /api/events`.
- **Flexible Contact Importing**: Combine saved contact lists, drag-and-drop `.csv`/`.txt` uploads (up to 16 MB), and pasted phone numbers with automatic validation, normalization, and deduplication.
- **Personalized Templates & Media**: Insert `{{name}}`, `{{phone}}`, or any custom CSV column placeholder (case-insensitive) and attach an image (`JPG`, `PNG`, `WebP`, `GIF` up to 16 MB, verified by magic bytes).
- **Live WhatsApp Preview & Test Sending**: Inspect a realistic WhatsApp message bubble as you type and send a single test message to yourself or another number before launching.
- **Controlled Sending Queue**: Configure randomized `min`–`max` delays between messages, and **Start**, **Pause**, **Resume**, **Stop**, or **Delete** campaigns at any time.
- **Per-Recipient Delivery & Read Tracking**: Tracks `pending`, `sending`, `sent`, `delivered`, `read`, `failed`, and `skipped` states with timestamps and error notes, plus one-click CSV export.
- **Reusable Libraries**: Dedicated management pages for saved message templates and saved contact lists with search, edit, CSV export, and one-click launch into campaign creation.
- **AI Campus Marketing Ambassador (`/ai`)**:
  - Multi-provider AI auto-reply (**Google Gemini**, **OpenAI**, **Groq**, **OpenRouter**, **Cerebras**, **Mistral**, **GitHub Models**, **Ollama / OpenAI-compatible**) with ordered failover, per-provider health tracking, and automatic cooldowns.
  - Editable master system prompt (`prompt/prompt.md`), campus profile, and **Course Knowledge Base** (`open`, `upcoming`, `closed`) with optional PDF/image brochures.
  - Conversation inbox with lead stage classification (`new`, `inquiring`, `interested`, `ready_to_register`, `needs_human`, `dismissed`), human-handoff alerts, per-chat AI pause/resume, manual reply, live chat simulator, and **CSV** / **A4 PDF** lead report exports.

---

## Tech Stack

| Component | Purpose |
| :--- | :--- |
| **Node.js** | Runtime environment (`app.js`, native `process.loadEnvFile` for `.env`, `node:crypto`) |
| **Express (`^5.3.0`)** | Web server, static UI hosting, REST API, and SSE stream |
| **whatsapp-web.js (`^1.34.8`)** | WhatsApp Web automation (`LocalAuth`, `MessageMedia`, ACK tracking, incoming message listener) |
| **Puppeteer (`24.38.0`)** | Headless browser engine used by `whatsapp-web.js` and A4 PDF lead report generation |
| **Multer (`^2.5.0`)** | Multipart form handling for images, brochures (PDF/images), and CSV/TXT contact files (16 MB limit) |
| **qrcode (`^1.5.4`) & qrcode-terminal (`^0.12.0`)** | Generates QR codes for both the web UI and terminal |

---

## Getting Started

### Prerequisites

- **Node.js** (v20.12+ or v22+ recommended for Express 5 and built-in `process.loadEnvFile`)
- **Google Chrome** or **Microsoft Edge** installed (standard Windows installation paths are auto-detected, or specify a custom path via `PUPPETEER_EXECUTABLE_PATH`)

### Installation

```powershell
git clone <your-repo-url>
cd whatsapp
npm install
```

Create your `.env` file from `.env.example`:

```powershell
Copy-Item .env.example .env
```

### Environment Configuration (`.env`)

`app.js` automatically loads `.env` at startup via `process.loadEnvFile`.

#### 1. Generate Admin Password Hash & Session Secret

In production (`NODE_ENV=production`), authentication is **required**. Generate a salted `scrypt` password hash and a random session secret:

```powershell
# Generate ADMIN_PASSWORD_HASH
node -e "console.log(require('./lib/auth').hashPassword('your-strong-password'))"

# Generate a 64-char hex SESSION_SECRET
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

> **Note:** In non-production mode (`NODE_ENV=development`), if neither `ADMIN_PASSWORD` nor `ADMIN_PASSWORD_HASH` is set, the server generates a temporary random password and prints it in the terminal on startup.

#### 2. Environment Variables Reference

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP port for the Express server and UI |
| `NODE_ENV` | `production` (in `.env.example`) | Set to `production` for strict auth & sanitized error messages, or `development` for local debugging |
| `TRUST_PROXY` | `0` | Set to `1` when running behind a reverse proxy (Nginx, Caddy, Cloudflare) |
| `ADMIN_USERNAME` | `admin` | Username for `/login` |
| `ADMIN_PASSWORD_HASH` | *(empty)* | Salted `scrypt:<salt>:<hash>` password hash (recommended over plaintext) |
| `ADMIN_PASSWORD` | *(empty)* | Plaintext fallback password (avoid in production) |
| `SESSION_SECRET` | *(ephemeral random)* | Secret (16+ chars) used to HMAC-SHA256 sign `wa_session` cookies |
| `ALLOW_LOCAL_AI_ENDPOINTS` | `false` | Keep `false` in production to block localhost/private-network SSRF; set `true` if using local Ollama |
| `GEMINI_API_KEY` | *(empty)* | Optional env-level API key for Google Gemini (alternative to saving keys in the UI) |
| `OPENAI_API_KEY` | *(empty)* | Optional env-level API key for OpenAI |
| `GROQ_API_KEY` | *(empty)* | Optional env-level API key for Groq |
| `OPENROUTER_API_KEY` | *(empty)* | Optional env-level API key for OpenRouter |
| `MISTRAL_API_KEY` | *(empty)* | Optional env-level API key for Mistral |
| `CEREBRAS_API_KEY` | *(empty)* | Optional env-level API key for Cerebras |
| `AI_API_KEY` | *(empty)* | Generic fallback API key for OpenAI / OpenAI-compatible providers |
| `PUPPETEER_EXECUTABLE_PATH` | Auto-detected | Path to Chrome or Edge executable if not installed in a standard Windows location |

Auto-detected Windows browser paths checked in order:
1. `process.env.PUPPETEER_EXECUTABLE_PATH`
2. `C:\Program Files\Google\Chrome\Application\chrome.exe`
3. `C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`
4. `C:\Program Files\Microsoft\Edge\Application\msedge.exe`
5. `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`

### Running & Accessing the App

```powershell
npm start
```

Open the application in your browser:

- **Landing Page**: `http://localhost:3000/`
- **Sign In**: `http://localhost:3000/login`
- **Dashboard** (after sign-in): `http://localhost:3000/dashboard`

Stop the server anytime with `Ctrl+C`.

### Linking WhatsApp

On first launch, a QR code appears in the **Connect your WhatsApp account** banner inside the workspace (and in the terminal):

1. Open **WhatsApp** on your phone.
2. Go to **Settings** (iOS) or the **three-dot menu** (Android).
3. Tap **Linked devices** → **Link a device**.
4. Scan the QR code.

Your session is saved locally in `.wwebjs_auth/` via `LocalAuth`, so subsequent restarts reconnect automatically without requiring another scan.

---

## Features Guide & Screenshots

### Landing Page (`/`) & Authentication (`/login`)

- **Landing Page (`/`)**: Public overview showcasing WAManager's campaign workflow, delivery tracking, and AI ambassador capabilities with direct sign-in navigation.
- **Login (`/login`)**: Protected sign-in form backed by `scrypt` password verification, rate limiting (8 attempts per 15 minutes), and `HttpOnly` HMAC-SHA256 signed session cookies (`wa_session`, 12-hour TTL).

![Landing Page](screenshots/landing-page.png)

![Login & Authentication Page](screenshots/login-authentication-page.png)

---

### 1. Dashboard (`/dashboard`)

Provides a workspace-wide overview of all campaigns and messaging metrics:

- **Hero Summary**: Displays active broadcast count and overall delivery rate with quick links to `/history` and `/create`.
- **6 KPI Cards**:
  - **Total campaigns** (with currently running count)
  - **Total contacts** across all campaigns
  - **Messages sent** (includes `sent`, `delivered`, and `read`, plus total processed count)
  - **Delivered** (includes `delivered` + `read`, with delivery rate %)
  - **Messages read** (with read rate % of delivered)
  - **Failed** (with failure rate % of processed)
- **Campaign Performance Chart**: Interactive grouped bar chart for the **last 8 campaigns** showing `Sent`, `Delivered`, `Read`, and `Failed` counts, with hover/focus tooltips and toggleable legend series.
- **Campaign Health Donut**: Interactive SVG donut chart breaking down campaigns by status (`completed`, `running`, `paused`, `draft`, `stopped`) with completion rate.
- **Recent Campaigns Table**: Shows the 5 most recent campaigns with direct **View details** links to `/monitor?campaign=<id>`.

![Dashboard Overview](screenshots/dashboard-home-page-1.png)

---

### 2. New Campaign Builder (`/create`)

A 5-section campaign creation workflow with a sticky live preview sidebar:

1. **Campaign Information**: Enter a campaign name, or leave it blank to auto-generate one (`Campaign <date/time>`).
2. **Import Contacts**:
   - **Saved Contact Lists**: Select any saved list from the dropdown (or open `/create?list=<id>` directly from the Contacts page). Selecting a list auto-fills its default country code if yours is empty.
   - **File Upload**: Drag and drop or browse a `.csv` or `.txt` file (up to 16 MB).
   - **Paste Contacts**: Paste lines like `9876543210, John` or full CSV with headers (`phone,name,offer`).
   - **Combined Import**: If you select a saved list *and* upload/paste extra contacts, all sources are merged and deduplicated automatically.
   - **Check Numbers**: Calls `POST /api/import-preview` to validate numbers without creating a campaign, showing counts for **Valid**, **Invalid**, and **Duplicates**, and updating the live preview with the first valid contact.
   - **Save as List**: Save uploaded/pasted contacts directly into the Contact Lists library inline.
3. **Message Configuration**:
   - Load a saved template from the dropdown (or via `/create?template=<id>`), or save the current draft text as a new reusable template inline.
   - Click variable chips (`{{name}}`, `{{phone}}`) to insert placeholders at the cursor position, or type any custom CSV column name (e.g. `{{offer}}`).
4. **Media Attachment**:
   - Optionally attach an image (`JPG`, `PNG`, `WebP`, `GIF`, max 16 MB) via drag-and-drop or file picker.
   - Campaigns can be **text-only**, **image-only** (no caption), or **image + caption**.
5. **Sending Configuration**:
   - Set **Minimum delay** (default `5` seconds, minimum `1`) and **Maximum delay** (default `10` seconds, must be `>= minDelaySec`).
- **Live Message Preview & Test Send**:
  - Real-time WhatsApp phone mockup showing the image attachment, rendered template variables, and current time.
  - **Send a test message**: Enter a phone number (or click **Use my number** when connected) and send a single live test message (`POST /api/whatsapp/test-message`).
- **Launch Options**: **Save draft** (redirects to `/history`) or **Create & start sending** (immediately starts sending and redirects to `/monitor?campaign=<id>`).

![Create Campaign Page](screenshots/create-campign-page-2.png)

---

### 3. Campaign History (`/history`)

- Lists all campaigns sorted newest-first.
- Search campaigns by name and filter by status (`all`, `draft`, `running`, `paused`, `completed`, `stopped`).
- Updates automatically in real time via SSE whenever campaigns are created, updated, or deleted.
- Click **View details** on any row to open `/monitor?campaign=<id>`.

![Campaign History Page](screenshots/campign-history-page-3.png)

---

### 4. Live Message Tracking (`/monitor`)

- **Campaign Switcher**: Switch between any campaign via the top-right selector (synced with `?campaign=<id>`).
- **Campaign Controls**: **Start / Resume**, **Pause** (interrupts active delay timer after current in-flight message), **Stop** (marks remaining `pending` recipients as `skipped`), **Export CSV** (`<campaign-name>-tracking.csv`), and **Delete** (disabled while `running`).
- **Progress & Status Counters**: Animated progress bar (`X of Y processed`, `% complete`, `N remaining`) and 6 recipient KPIs (`Total`, `Pending`, `Sent`, `Delivered`, `Read`, `Failed`).
- **Recipient Tracking Table**:
  - Search by phone number or contact name, and filter by recipient status.
  - Tracks timestamps for **Sent time**, **Delivered time**, and **Read time** via WhatsApp `message_ack` events (`1` = `sent`, `2` = `delivered`, `>= 3` = `read`, `-1` = `failed`).
  - Verifies registration on WhatsApp via `client.getNumberId()` before sending; unregistered numbers are marked `failed` with `"Not registered on WhatsApp"`.

![Campaign Monitoring Page](screenshots/campign-monitoring-page-4.png)

---

### 5. Saved Templates (`/templates`)

Manage reusable message templates stored in `data/templates.json`:

- Create and edit templates with name, message body, live character count, and `{{name}}` / `{{phone}}` / `{{offer}}` variable insertion chips.
- Automatically extracts all `{{variable}}` tokens used in the message and displays them as tag pills.
- Search saved templates by name or content, launch directly via **Use in campaign** (`/create?template=<id>`), or delete with confirmation.

![Message Templates Page](screenshots/message-template-page-5.png)

---

### 6. Saved Contact Lists (`/contacts`)

Manage reusable contact audiences stored in `data/contact-lists.json`:

- Create and edit lists by uploading a `.csv`/`.txt` file (drag-and-drop) or pasting contacts with an optional **Default country code**.
- Automatically parses and stores custom CSV variable columns (`fields`), displays a contact preview and `{{field}}` pills, and supports searching lists by name or field name.
- **Use in campaign** opens `/create?list=<id>` with the list pre-selected; **Export CSV** downloads `<list-name>-contacts.csv`.

![Saved Contact Lists Page](screenshots/save-contact-page-6.png)

---

### 7. AI Campus Marketing Ambassador (`/ai`)

An intelligent WhatsApp auto-reply and lead-qualification assistant designed for campus/admissions inquiries:

- **Multi-Provider Failover & Health Monitoring**:
  - Configure one or more AI providers in priority order: **Google Gemini**, **OpenAI**, **Groq**, **OpenRouter**, **Cerebras**, **Mistral**, **GitHub Models**, **Ollama (Local)**, or any **OpenAI-compatible** endpoint.
  - Test providers individually (`POST /api/ai/providers/test`), monitor live health/latency/cooldown status, and reset cooldowns on demand.
- **Behavior & Safety Controls**:
  - Toggle auto-reply on/off, set message debounce window (`debounceSec`), human-takeover pause duration (`humanPauseHours`), typing indicator (`sendTyping`), group chat ignore (`ignoreGroups`), and optional number whitelist (`whitelistOnly` / `whitelistNumbers`).
  - Edit the campus profile (`campusName`, `campusInfo`) and the master system prompt (`prompt/prompt.md`).
- **Course Knowledge Base**:
  - Add, edit, and delete courses with `open`, `upcoming`, or `closed` status, plain-text details, and optional brochure attachments (`JPG`, `PNG`, `WebP`, `GIF`, or `PDF` up to 16 MB).
- **Conversations, Human Handoff & Lead Exports**:
  - View live WhatsApp student conversations with automatic lead stage tagging (`new`, `inquiring`, `interested`, `ready_to_register`, `needs_human`, `dismissed`), interested course detection, and human-handoff alerts.
  - Pause/resume AI per chat, resolve `needs_human` flags, or send a manual reply directly from the UI.
  - Test prompts safely using the built-in **AI Simulator** (`POST /api/ai/simulate`).
  - Export filtered leads as **CSV** (`ai-leads-summary.csv`) or a formatted **A4 PDF Report** (`ai-leads-summary-a4.pdf`) rendered via Puppeteer.

![AI Ambassador Page](screenshots/ai-bot-page-7.png)

---

### 8. Built-in Docs (`/docs`), Session Controls & `!ping`

- **Built-in Documentation (`/docs`)**: In-app setup, template variable, and delivery guide accessible from the sidebar.
- **Top Bar Session Controls** (available on every workspace page):
  - **Connection Pill**: Displays `Connecting`, `Scan QR code`, `Authenticating`, `Connected`, `Disconnected`, or `Connection error`.
  - **Account Badge**: Shows the connected WhatsApp `pushname`, avatar initials, and phone number.
  - **Restart Session**: Gracefully pauses any running campaign, destroys the Puppeteer client, and re-initializes WhatsApp.
  - **Log Out**: Prompts for confirmation, pauses any running campaign, logs out, deletes `.wwebjs_auth/`, and generates a fresh QR code.
  - **Sign Out**: Clears the `wa_session` cookie and redirects to `/login`.
- **Ping Health Check**: Any incoming WhatsApp message whose trimmed lowercase body equals `!ping` receives an automatic `pong` reply.

---

## Phone Number Normalization & CSV Rules

Implemented in `lib/campaignStore.js`:

1. **Normalization (`normalizePhone`)**:
   - Strips spaces, dashes, parentheses, `+`, and non-digit characters.
   - Strips leading `00` international dialing prefix.
   - If the original input did **not** start with `+` and a `Default Country Code` is set:
     - A leading `0` is replaced with the country code (e.g. `09876543210` with `91` → `919876543210`).
     - A 10-digit number not already starting with the country code has the country code prepended (e.g. `9876543210` with `91` → `919876543210`).
   - Numbers shorter than 7 digits or longer than 15 digits are rejected as invalid.
   - Duplicate normalized numbers within the same import are skipped and counted.

2. **CSV / Text Parsing (`parseRecipientsInput`)**:
   - Supports quoted CSV fields and escaped double quotes (`""`).
   - Auto-detects a header row if any column matches `phone`, `number`, `mobile`, `whatsapp`, `tel`, `contact`, or `name` (case-insensitive).
   - Without a header row, treats column 1 as `phone` and column 2 as `name`.
   - Any additional CSV columns become recipient `variables` usable in templates as `{{column_name}}` (case-insensitive matching).

---

## Security Architecture

- **Authentication (`lib/auth.js`)**: Salted `scrypt` password hashing, timing-safe credential comparison, and HMAC-SHA256 signed `HttpOnly` `SameSite=Lax` session cookies (`wa_session`, 12-hour TTL). Direct requests to protected `*.html` files and `/api/*` routes are gated.
- **Same-Origin & Headers (`app.js`)**: `requireSameOrigin` middleware on `/api`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Content-Security-Policy`, and `Strict-Transport-Security` (when HTTPS).
- **Rate Limiting (`lib/rateLimit.js`)**:
  - General `/api`: 120 req/min
  - `/api/auth/login`: 8 req/15 min
  - `/api/ai/simulate` & `/api/ai/providers/test`: 15 req/min
  - `/api/whatsapp/test-message`: 10 req/min
  - `/api/ai/conversations/export-pdf`: 5 req/min
  - SSE connections (`/api/events`): max 25 global, 5 per IP
- **Upload Magic-Byte Validation (`lib/uploadUtils.js`)**: Validates uploaded images (`JPG`, `PNG`, `WebP`, `GIF`) and course brochures (`+ PDF`) by inspecting file magic bytes rather than trusting client MIME types.
- **SSRF Protection (`lib/ssrfGuard.js`)**: Validates AI provider URLs and DNS resolutions against loopback, private, link-local, and cloud metadata IP ranges unless `ALLOW_LOCAL_AI_ENDPOINTS=true`.

---

## API Reference

### Web Page Routes

| Method | Path | Access | Page |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | Public | Landing page (`public/index.html`) |
| `GET` | `/login` | Public | Sign-in page (`public/login.html`) |
| `GET` | `/dashboard` | Auth | Dashboard (`public/dashboard.html`) |
| `GET` | `/create` | Auth | New campaign builder (`public/create.html`) |
| `GET` | `/history` | Auth | Campaign history (`public/history.html`) |
| `GET` | `/monitor` | Auth | Live message tracking (`public/monitor.html`) |
| `GET` | `/templates` | Auth | Saved message templates (`public/templates.html`) |
| `GET` | `/contacts` | Auth | Saved contact lists (`public/contacts.html`) |
| `GET` | `/ai` | Auth | AI Campus Marketing Ambassador (`public/ai-assistant.html`) |
| `GET` | `/docs` | Auth | Built-in documentation (`public/docs.html`) |

### Authentication Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/auth/me` | Returns `{ authenticated, username }` for the current session |
| `POST` | `/api/auth/login` | Verifies `{ username, password }` and sets the `wa_session` cookie |
| `POST` | `/api/auth/logout` | Clears the `wa_session` cookie |

### Real-Time & WhatsApp Session Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/events` | SSE stream emitting `status`, `campaign`, `campaignDeleted`, `aiConversation`, and `aiConfig` events (with 25s ping) |
| `GET` | `/api/status` | Returns current WhatsApp status, QR data URL, error, account info, and `activeCampaignId` |
| `POST` | `/api/whatsapp/restart` | Pauses any active campaign and restarts the WhatsApp client |
| `POST` | `/api/whatsapp/logout` | Logs out, clears `.wwebjs_auth/`, and initializes a new QR session |
| `POST` | `/api/whatsapp/test-message` | Multipart form (`phone`, `defaultCountryCode`, `template`, `sampleVariables`, optional `photo`) to send a single test message |
| `GET` | `/uploads/:filename` | Authenticated download/inline serving of uploaded campaign photos and course brochures |

### Campaign Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/import-preview` | Multipart form (`contactListId`, `contactsFile`, `numbersText`, `defaultCountryCode`) returning `totalValid`, `invalidCount`, `duplicateCount`, and first 10 `sample` recipients |
| `GET` | `/api/campaigns` | Lists all campaign summaries sorted newest first |
| `GET` | `/api/campaigns/:id` | Returns campaign summary and full `recipients` array |
| `POST` | `/api/campaigns` | Multipart form (`name`, `template`, `defaultCountryCode`, `minDelaySec`, `maxDelaySec`, `contactListId`, `contactsFile`, `numbersText`, `photo`) to create a draft campaign |
| `POST` | `/api/campaigns/:id/start` | Starts or resumes sending a campaign |
| `POST` | `/api/campaigns/:id/pause` | Signals the active campaign to pause |
| `POST` | `/api/campaigns/:id/stop` | Stops the campaign and marks remaining `pending` recipients as `skipped` |
| `DELETE` | `/api/campaigns/:id` | Deletes a non-running campaign |
| `GET` | `/api/campaigns/:id/stats` | Returns recipient status counts for a campaign |
| `GET` | `/api/campaigns/:id/export` | Downloads recipient tracking records as CSV |

### Templates & Contact Lists Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/templates` | List all saved templates |
| `GET` | `/api/templates/:id` | Get a single template |
| `POST` | `/api/templates` | Create a template (`{ name, content }`) |
| `PUT` | `/api/templates/:id` | Update a template (`{ name, content }`) |
| `DELETE` | `/api/templates/:id` | Delete a template |
| `GET` | `/api/contact-lists` | List all saved contact lists (summaries) |
| `GET` | `/api/contact-lists/:id` | Get a contact list including all contacts |
| `GET` | `/api/contact-lists/:id/export` | Download a contact list as CSV |
| `POST` | `/api/contact-lists` | Create a contact list (multipart: `name`, `defaultCountryCode`, `numbersText`, optional `contactsFile`) |
| `PUT` | `/api/contact-lists/:id` | Update a contact list (multipart; omits contact replacement if `numbersText` and `contactsFile` are empty) |
| `DELETE` | `/api/contact-lists/:id` | Delete a contact list |

### AI Ambassador & Knowledge Base Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/ai/config` | Returns sanitized AI configuration and live `providerStatuses` |
| `PUT` | `/api/ai/config` | Updates AI settings and provider list; clears provider cooldowns when providers are updated |
| `POST` | `/api/ai/providers/test` | Tests a provider configuration and returns latency/status |
| `POST` | `/api/ai/providers/:id/reset-cooldown` | Clears an active cooldown for a provider |
| `GET` | `/api/ai/prompt` | Reads the master system prompt (`prompt/prompt.md`) |
| `PUT` | `/api/ai/prompt` | Updates `prompt/prompt.md` |
| `GET` | `/api/ai/courses` | Lists all courses in the knowledge base |
| `GET` | `/api/ai/courses/:id` | Gets a single course |
| `POST` | `/api/ai/courses` | Creates a course (multipart: `title`, `status`, `details`, optional `brochure` image/PDF) |
| `PUT` | `/api/ai/courses/:id` | Updates a course (multipart; supports `removeBrochure`) |
| `DELETE` | `/api/ai/courses/:id` | Deletes a course |
| `GET` | `/api/ai/conversations` | Lists tracked AI WhatsApp conversations and lead metadata |
| `GET` | `/api/ai/conversations/export` | Downloads `ai-leads-summary.csv` |
| `GET` | `/api/ai/conversations/export-pdf` | Generates and downloads `ai-leads-summary-a4.pdf` (supports `?q=` and `?condition=` filters) |
| `POST` | `/api/ai/conversations/:chatId/pause` | Pauses AI auto-replies for a specific chat |
| `POST` | `/api/ai/conversations/:chatId/resume` | Resumes AI auto-replies for a specific chat |
| `POST` | `/api/ai/conversations/:chatId/resolve` | Clears the `needsHuman` flag on a chat |
| `POST` | `/api/ai/conversations/:chatId/reply` | Sends a manual WhatsApp reply (`{ text }`) from the UI |
| `DELETE` | `/api/ai/conversations/:chatId` | Deletes a conversation record |
| `POST` | `/api/ai/simulate` | Runs a simulated AI ambassador turn (`{ messages, campaignContext, studentName }`) |

---

## Project Structure

```text
whatsapp/
├── app.js                    # Express server, security middleware, routes, SSE stream, Multer uploads
├── package.json              # Dependencies & start script
├── .env.example              # Environment variable template
├── doc.md                    # Quick-start notes
├── prompt/
│   └── prompt.md             # Master system prompt for the AI Campus Marketing Ambassador
├── screenshots/              # UI screenshots used in documentation
├── lib/
│   ├── whatsappService.js    # whatsapp-web.js lifecycle, queue runner, ACK tracking, AI auto-reply hook
│   ├── campaignStore.js      # Campaign persistence, phone normalization, CSV parser/exporter, template renderer
│   ├── libraryStore.js       # Saved templates & contact lists CRUD and CSV serialization
│   ├── aiStore.js            # AI config, provider key resolution, courses & conversations persistence
│   ├── aiResponder.js        # Multi-provider AI client, failover/cooldowns, prompt builder, lead parsing
│   ├── pdfReport.js          # Puppeteer A4 PDF generator for AI leads summary
│   ├── auth.js               # scrypt password hashing & HMAC-SHA256 cookie session middleware
│   ├── rateLimit.js          # In-memory fixed-window rate limiter middleware
│   ├── ssrfGuard.js          # Outbound URL & DNS validation against private/reserved IPs
│   ├── uploadUtils.js        # Magic-byte validation for uploaded images and PDFs
│   └── csvUtils.js           # CSV escaping & serialization helpers
├── public/
│   ├── index.html            # Public landing page
│   ├── login.html            # Sign-in page
│   ├── dashboard.html        # Dashboard page
│   ├── create.html           # New campaign builder page
│   ├── history.html          # Campaign history page
│   ├── monitor.html          # Live message tracking page
│   ├── templates.html        # Saved templates page
│   ├── contacts.html         # Saved contact lists page
│   ├── ai-assistant.html     # AI Campus Marketing Ambassador page
│   ├── docs.html             # Built-in documentation page
│   ├── styles.css            # Workspace stylesheet
│   ├── landing.css           # Landing page stylesheet
│   ├── docs.css              # Documentation page stylesheet
│   ├── assets/               # Brand logos & static assets
│   └── js/
│       ├── shared.js         # SSE client, session controls, toasts, confirmation modal, sidebar state
│       ├── landing.js        # Landing page interactions
│       ├── login.js          # Login form submission
│       ├── dashboard.js      # KPI cards, interactive performance chart, health donut
│       ├── create.js         # Contact import preview, inline library save, live phone preview, test send
│       ├── history.js        # Searchable & filterable campaign table
│       ├── monitor.js        # Campaign controls, progress bar, live recipient tracking table
│       ├── templates.js      # Template CRUD UI
│       ├── contacts.js       # Contact list CRUD UI
│       ├── ai-assistant.js   # AI providers, prompt editor, course KB, conversations & simulator UI
│       └── docs.js           # In-app documentation interactions
├── data/                     # Local JSON data files (gitignored)
│   ├── campaigns.json
│   ├── templates.json
│   ├── contact-lists.json
│   ├── ai-config.json
│   ├── courses.json
│   └── ai-conversations.json
├── uploads/                  # Uploaded campaign images & course brochures (gitignored)
├── .wwebjs_auth/             # LocalAuth WhatsApp session data (gitignored)
└── .wwebjs_cache/            # whatsapp-web.js remote web cache (gitignored)
```

---

## Data Persistence & Recovery

- **Atomic File Writes**: `campaigns.json`, `templates.json`, `contact-lists.json`, `ai-config.json`, `courses.json`, and `ai-conversations.json` in `data/` are written atomically using temporary `.tmp` files before renaming.
- **Interrupted Campaign Recovery**: On server startup, `WhatsAppService.resetInterruptedStates()` automatically resets any campaign left in `running` status to `paused`, and any recipient stuck in `sending` status back to `pending`, so campaigns can be safely resumed without duplicate sends.
- **Single Active Campaign Guard**: Only one campaign can be `running` at a time (`activeCampaignId`), preventing concurrent broadcast collisions on a single WhatsApp session.
