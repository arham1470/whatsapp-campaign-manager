# WAManager — WhatsApp Bulk Campaign Manager

A self-hosted WhatsApp bulk messaging and campaign management workspace built with **Node.js**, **Express**, and **whatsapp-web.js**. Create reusable contact lists and message templates, attach images, preview messages in real time, send live test messages, and track delivery/read receipts via Server-Sent Events (SSE).

---

## Table of Contents

- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Configuration](#configuration)
  - [Linking WhatsApp](#linking-whatsapp)
- [Features Guide](#features-guide)
  - [1. Dashboard (`/`)](#1-dashboard-)
  - [2. New Campaign Builder (`/create`)](#2-new-campaign-builder-create)
  - [3. Campaign History (`/history`)](#3-campaign-history-history)
  - [4. Live Message Tracking (`/monitor`)](#4-live-message-tracking-monitor)
  - [5. Saved Templates (`/templates`)](#5-saved-templates-templates)
  - [6. Saved Contact Lists (`/contacts`)](#6-saved-contact-lists-contacts)
  - [7. WhatsApp Session Controls & Built-in Bot Reply](#7-whatsapp-session-controls--built-in-bot-reply)
- [Phone Number Normalization & CSV Rules](#phone-number-normalization--csv-rules)
- [API Reference](#api-reference)
- [Project Structure](#project-structure)
- [Data Persistence & Recovery](#data-persistence--recovery)

---

## Key Features

- **Multi-Page Web Workspace**: Clean, responsive dashboard with a collapsible sidebar, mobile drawer, confirmation modals, and toast notifications.
- **Real-Time Updates (SSE)**: Live WhatsApp connection status, QR code rendering, campaign progress, and recipient ACK state updates streamed over `GET /api/events`.
- **Flexible Contact Importing**: Combine saved contact lists, drag-and-drop `.csv`/`.txt` uploads (up to 16 MB), and pasted phone numbers with automatic validation, normalization, and deduplication.
- **Personalized Templates & Media**: Insert `{{name}}`, `{{phone}}`, or any custom CSV column placeholder (case-insensitive) and attach an image (`JPG`, `PNG`, `WebP`, `GIF` up to 16 MB).
- **Live WhatsApp Preview & Test Sending**: Inspect a realistic WhatsApp message bubble as you type and send a single test message to yourself or another number before launching.
- **Controlled Sending Queue**: Configure randomized `min`–`max` delays between messages, and **Start**, **Pause**, **Resume**, **Stop**, or **Delete** campaigns at any time.
- **Per-Recipient Delivery & Read Tracking**: Tracks `pending`, `sending`, `sent`, `delivered`, `read`, `failed`, and `skipped` states with timestamps and error notes, plus one-click CSV export.
- **Reusable Libraries**: Dedicated management pages for saved message templates and saved contact lists with search, edit, export, and one-click launch into campaign creation.

---

## Tech Stack

| Component | Purpose |
| :--- | :--- |
| **Node.js** | Runtime environment (`app.js`) |
| **Express (`^5.3.0`)** | Web server, static UI hosting, REST API, and SSE stream |
| **whatsapp-web.js (`^1.34.8`)** | WhatsApp Web automation (`LocalAuth`, `MessageMedia`, ACK tracking) |
| **Puppeteer (`24.38.0`)** | Headless browser engine used by `whatsapp-web.js` |
| **Multer (`^2.5.0`)** | Multipart form handling for images and CSV/TXT contact files (16 MB limit) |
| **qrcode (`^1.5.4`) & qrcode-terminal (`^0.12.0`)** | Generates QR codes for both the web UI and terminal |

---

## Getting Started

### Prerequisites

- **Node.js** (compatible with Express 5 and `node:` built-in modules)
- **Google Chrome** or **Microsoft Edge** installed (standard Windows installation paths are auto-detected, or specify a custom path via `PUPPETEER_EXECUTABLE_PATH`)

### Installation

```powershell
npm install
npm start
```

Open the Management UI in your browser:

```text
http://localhost:3000
```

Stop the server anytime with `Ctrl+C`.

### Configuration

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP port for the Express server and UI |
| `PUPPETEER_EXECUTABLE_PATH` | Auto-detected | Path to Chrome or Edge executable if not installed in a standard Windows location |

Auto-detected Windows browser paths checked in order:
1. `process.env.PUPPETEER_EXECUTABLE_PATH`
2. `C:\Program Files\Google\Chrome\Application\chrome.exe`
3. `C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`
4. `C:\Program Files\Microsoft\Edge\Application\msedge.exe`
5. `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`

Example with custom port and browser path:

```powershell
$env:PORT = '4000'
$env:PUPPETEER_EXECUTABLE_PATH = 'C:\path\to\chrome.exe'
npm start
```

### Linking WhatsApp

On first launch, a QR code appears in the **Connect your WhatsApp account** banner in the web UI (and in the terminal):

1. Open **WhatsApp** on your phone.
2. Go to **Settings** (iOS) or the **three-dot menu** (Android).
3. Tap **Linked devices** → **Link a device**.
4. Scan the QR code.

Your session is saved locally in `.wwebjs_auth/` via `LocalAuth`, so subsequent restarts reconnect automatically without requiring another scan.

---

## Features Guide

### 1. Dashboard (`/`, `/dashboard`)

Provides a workspace-wide overview of all campaigns and messaging metrics:

- **Hero Summary**: Displays active broadcast count and overall delivery rate with quick links to `/history` and `/create`.
- **6 KPI Cards**:
  - **Total campaigns** (with currently running count)
  - **Total contacts** across all campaigns
  - **Messages sent** (includes `sent`, `delivered`, and `read`, plus total processed count)
  - **Delivered** (includes `delivered` + `read`, with delivery rate %)
  - **Messages read** (with read rate % of delivered)
  - **Failed** (with failure rate % of processed)
- **Campaign Performance Chart**: Grouped bar chart for the **last 8 campaigns** showing `Sent`, `Delivered`, `Read`, and `Failed` counts.
  - Hover or focus a campaign column for a detailed breakdown tooltip with delivery rate.
  - Click legend buttons to toggle individual series visibility (at least one series remains active) or hover a legend item to highlight that series.
- **Campaign Health Donut**: Interactive SVG donut chart breaking down campaigns by status (`completed`, `running`, `paused`, `draft`, `stopped`), complete with status badge (`Healthy`, `Needs review`, `N active`, `No data`), completion rate, and hover/focus focus states.
- **Recent Campaigns Table**: Shows the 5 most recent campaigns with direct **View details** links to `/monitor?campaign=<id>`.

### 2. New Campaign Builder (`/create`)

A 5-section campaign creation workflow with a sticky live preview sidebar:

1. **Campaign Information**:
   - Enter a campaign name, or leave it blank to auto-generate one (`Campaign <date/time>`).
2. **Import Contacts**:
   - **Saved Contact Lists**: Select any saved list from the dropdown (or open `/create?list=<id>` directly from the Contacts page). Selecting a list auto-fills its default country code if yours is empty.
   - **File Upload**: Drag and drop or browse a `.csv` or `.txt` file (up to 16 MB).
   - **Paste Contacts**: Paste lines like `9876543210, John` or full CSV with headers (`phone,name,offer`).
   - **Combined Import**: If you select a saved list *and* upload/paste extra contacts, all sources are merged and deduplicated automatically.
   - **Check Numbers**: Calls `POST /api/import-preview` to validate numbers without creating a campaign, showing counts for **Imported**, **Valid**, **Invalid**, and **Duplicates**, and updating the live preview with the first valid contact.
   - **Save as List**: Save the uploaded/pasted contacts directly into the Contact Lists library inline.
3. **Message Configuration**:
   - Load a saved template from the dropdown (or via `/create?template=<id>`), or save the current draft text as a new reusable template inline.
   - Click variable chips (`{{name}}`, `{{phone}}`) to insert placeholders at the cursor position, or type any custom CSV column name (e.g. `{{offer}}`).
   - Includes a live character counter.
4. **Media Attachment**:
   - Optionally attach an image (`JPG`, `PNG`, `WebP`, `GIF`, max 16 MB) via drag-and-drop or file picker.
   - Campaigns can be **text-only**, **image-only** (no caption), or **image + caption**.
5. **Sending Configuration**:
   - Set **Minimum delay** (default `5` seconds, minimum `1`) and **Maximum delay** (default `10` seconds, must be `>= minDelaySec`).
   - Each message waits a randomized duration between `minDelaySec` and `maxDelaySec` before sending the next recipient.
- **Live Message Preview & Test Send**:
  - Real-time WhatsApp phone mockup showing the image attachment, rendered template variables (using the first valid imported contact or sample fallback values), and current time.
  - **Send a test message**: Enter a phone number (or click **Use my number** when connected) and send a single live test message (`POST /api/whatsapp/test-message`) with your current text, image, and preview variables.
- **Launch Options**:
  - **Save draft**: Creates the campaign in `draft` status and redirects to `/history`.
  - **Create & start sending**: Creates the campaign, immediately starts sending (requires WhatsApp `ready` status), and redirects to `/monitor?campaign=<id>`.

### 3. Campaign History (`/history`)

- Lists all campaigns sorted newest-first.
- Search campaigns by name and filter by status (`all`, `draft`, `running`, `paused`, `completed`, `stopped`).
- Updates automatically in real time via SSE whenever campaigns are created, updated, or deleted.
- Click **View details** on any row to open `/monitor?campaign=<id>`.

### 4. Live Message Tracking (`/monitor`)

- **Campaign Switcher**: Switch between any campaign via the top-right selector (synced with the `?campaign=<id>` URL query parameter).
- **Campaign Controls**:
  - **Start / Resume**: Starts a `draft` or resumes a `paused` campaign (enabled when WhatsApp is `ready` and at least one `pending` recipient remains).
  - **Pause**: Immediately interrupts any active delay timer and pauses the campaign after the current in-flight message finishes.
  - **Stop**: Stops an active, `draft`, or `paused` campaign (with confirmation modal) and marks all remaining `pending` recipients as `skipped`.
  - **Export CSV**: Downloads `<campaign-name>-tracking.csv` with columns: `Phone, Name, Status, Sent At, Delivered At, Read At, Error`.
  - **Delete**: Permanently deletes a campaign (disabled while the campaign is `running`).
- **Progress & Status Counters**:
  - Animated progress bar (`X of Y processed`, `% complete`, `N remaining`).
  - 6 compact recipient KPIs: `Total`, `Pending`, `Sent`, `Delivered`, `Read`, `Failed`.
- **Template & Media Strip**: Displays the campaign's message template and attached image thumbnail.
- **Recipient Tracking Table**:
  - Search by phone number or contact name, and filter by recipient status (`all`, `pending`, `sending`, `sent`, `delivered`, `read`, `failed`, `skipped`).
  - Tracks timestamps for **Sent time**, **Delivered time**, and **Read time** automatically as WhatsApp emits `message_ack` events:
    - `ack = 1` → `sent`
    - `ack = 2` → `delivered`
    - `ack >= 3` → `read`
    - `ack = -1` → `failed`
  - Verifies whether each number is registered on WhatsApp via `client.getNumberId()` before sending; unregistered numbers are marked `failed` with `"Not registered on WhatsApp"`.

### 5. Saved Templates (`/templates`)

Manage reusable message templates stored in `data/templates.json`:

- Create and edit templates with name, message body, live character count, and `{{name}}` / `{{phone}}` / `{{offer}}` variable insertion chips.
- Automatically extracts all `{{variable}}` tokens used in the message and displays them as tag pills.
- Search saved templates by name or content.
- Click **Use in campaign** to open `/create?template=<id>` with the template preloaded.
- Delete templates with confirmation (does not affect already-created campaigns).

### 6. Saved Contact Lists (`/contacts`)

Manage reusable contact audiences stored in `data/contact-lists.json`:

- Create and edit lists by uploading a `.csv`/`.txt` file (drag-and-drop) or pasting contacts with an optional **Default country code**.
- Automatically parses and stores custom CSV variable columns (`fields`), displays a 5-contact preview and `{{field}}` pills, and supports searching lists by name or field name.
- When editing a list, you can rename/update the country code while keeping existing contacts, or edit/upload new CSV data to replace them.
- **Use in campaign**: Opens `/create?list=<id>` with the list pre-selected.
- **Export CSV**: Downloads `<list-name>-contacts.csv` (`GET /api/contact-lists/:id/export`).

### 7. WhatsApp Session Controls & Built-in Bot Reply

- **Top Bar Controls** (available on every page):
  - **Connection Pill**: Displays `Connecting`, `Scan QR code`, `Authenticating`, `Connected`, `Disconnected`, or `Connection error`.
  - **Account Badge**: Shows the connected WhatsApp `pushname`, avatar initials, and phone number when connected.
  - **Restart Session**: Gracefully pauses any running campaign, destroys the Puppeteer client, and re-initializes WhatsApp.
  - **Log Out**: Prompts for confirmation, pauses any running campaign, logs out, deletes `.wwebjs_auth/`, and generates a fresh QR code.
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

## API Reference

### Web Page Routes

| Method | Path | Page |
| :--- | :--- | :--- |
| `GET` | `/`, `/dashboard` | Dashboard (`public/index.html`) |
| `GET` | `/create` | New campaign builder (`public/create.html`) |
| `GET` | `/history` | Campaign history (`public/history.html`) |
| `GET` | `/monitor` | Live message tracking (`public/monitor.html`) |
| `GET` | `/templates` | Saved message templates (`public/templates.html`) |
| `GET` | `/contacts` | Saved contact lists (`public/contacts.html`) |

### Real-Time & WhatsApp Session Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/events` | SSE stream emitting `status`, `campaign`, and `campaignDeleted` events (with 25s ping) |
| `GET` | `/api/status` | Returns current WhatsApp status, QR data URL, error, account info, and `activeCampaignId` |
| `POST` | `/api/whatsapp/restart` | Pauses any active campaign and restarts the WhatsApp client |
| `POST` | `/api/whatsapp/logout` | Logs out, clears `.wwebjs_auth/`, and initializes a new QR session |
| `POST` | `/api/whatsapp/test-message` | Multipart form (`phone`, `defaultCountryCode`, `template`, `sampleVariables`, optional `photo`) to send a single test message |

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

---

## Project Structure

```text
whatsapp/
├── app.js                    # Express server, routes, SSE stream, Multer upload handling
├── package.json              # Dependencies & start script
├── doc.md                    # Quick-start notes
├── lib/
│   ├── whatsappService.js    # whatsapp-web.js lifecycle, queue runner, ACK tracking, test send
│   ├── campaignStore.js      # Campaign persistence, phone normalization, CSV parser/exporter, template renderer
│   └── libraryStore.js       # Saved templates & contact lists CRUD and CSV serialization
├── public/
│   ├── index.html            # Dashboard page
│   ├── create.html           # New campaign builder page
│   ├── history.html          # Campaign history page
│   ├── monitor.html          # Live message tracking page
│   ├── templates.html        # Saved templates page
│   ├── contacts.html         # Saved contact lists page
│   ├── styles.css            # Workspace stylesheet
│   ├── assets/               # Brand logos
│   └── js/
│       ├── shared.js         # SSE client, session controls, toasts, confirmation modal, sidebar state
│       ├── dashboard.js      # KPI cards, interactive performance chart, health donut
│       ├── create.js         # Contact import preview, inline library save, live phone preview, test send
│       ├── history.js        # Searchable & filterable campaign table
│       ├── monitor.js        # Campaign controls, progress bar, live recipient tracking table
│       ├── templates.js      # Template CRUD UI
│       └── contacts.js       # Contact list CRUD UI
├── data/                     # Local JSON data files (gitignored)
│   ├── campaigns.json
│   ├── templates.json
│   └── contact-lists.json
├── uploads/                  # Uploaded campaign images (gitignored)
├── .wwebjs_auth/             # LocalAuth WhatsApp session data (gitignored)
└── .wwebjs_cache/            # whatsapp-web.js remote web cache (gitignored)
```

---

## Data Persistence & Recovery

- **Atomic File Writes**: `campaigns.json`, `templates.json`, and `contact-lists.json` in `data/` are written atomically using temporary `.tmp` files before renaming.
- **Interrupted Campaign Recovery**: On server startup, `WhatsAppService.resetInterruptedStates()` automatically resets any campaign left in `running` status to `paused`, and any recipient stuck in `sending` status back to `pending`, so campaigns can be safely resumed without duplicate sends.
- **Single Active Campaign Guard**: Only one campaign can be `running` at a time (`activeCampaignId`), preventing concurrent broadcast collisions on a single WhatsApp session.
