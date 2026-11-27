# 💬 Chatter — Real-Time Multi-Channel Chat Application

<p align="center">
  <img src="./public/favicon/apple-touch-icon.png" alt="Chatter Logo" width="100" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white"/>
  <img src="https://img.shields.io/badge/Bun-1.3+-000000?style=for-the-badge&logo=bun&logoColor=white"/>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white"/>
  <img src="https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white"/>
  <img src="https://img.shields.io/badge/WebSocket-Real_Time-3B82F6?style=for-the-badge"/>
  <img src="https://img.shields.io/badge/License-MIT-brightgreen?style=for-the-badge"/>
</p>

<p align="center">
  <strong>Chatter</strong> is a fast, security-hardened real-time chat platform built with <strong>TypeScript</strong>, <strong>WebSockets</strong>, <strong>SQLite</strong>, and <strong>Tailwind CSS</strong>. It runs natively on both <strong>Node.js 24+</strong> (using built-in <code>node:sqlite</code> and RFC 6455 WebSockets) and <strong>Bun</strong>, featuring multi-channel rooms, live message search, interactive chat bots, Markdown &amp; image sharing, presence tracking, and dark/light themes.
</p>

---

## 🏗️ Architecture

```mermaid
graph LR
    subgraph Client
        A[User Interaction] --> B(UI & Channel Manager)
        B --> C{Event Handlers}
        C --> D[Fetch REST API]
        C --> E[WebSocket Client]
    end

    subgraph Server
        F((Node.js 24 / Bun Server)) --> G{Route Handler}
        G --> H{Auth & Rate Limiter}
        H -- Encrypted Session --> I[Session Store]
        H --> J{Request Type}

        J -- HTTP API --> K{Routes & Search}
        K --> L[Shared SQLite WAL DB]
        K --> M[Media Manager]

        J -- WebSocket Upgrade --> N[WebSocket Engine]
        N --> O[Room Message & Typing]
        O --> L
        O --> P[Bot Engine]
        P --> N
        N -- Presence Updates --> L

        subgraph Bots
            Q[EchoBot / TimeBot / GreetBot]
            R[ChatterBot: !help, !roll, !flip, !stats]
            P --> Q
            P --> R
        end
    end

    subgraph Database
        L --> T(users)
        L --> U(rooms)
        L --> V(messages)
        L --> W(sessions & user_status)
    end

    D --> G
    E --> N
```

---

## ✨ Key Features

- **Dual Runtime Support (Node.js 24+ & Bun):** Runs out of the box on Node.js 24+ (via `node:sqlite` and a zero-dependency RFC 6455 WebSocket bridge) as well as Bun (`bun:sqlite` and `Bun.serve`).
- **Multi-Channel Rooms (`#general`, `#random`, `#tech`, + Custom):** Switch channels in real time or create new rooms dynamically from the sidebar, with room-scoped history and typing indicators.
- **Live Message Search:** Filter messages in the active channel by keyword or username via `GET /search`.
- **Interactive Chat Bots (`!help`, `!hello`, `!time`, `!echo`, `!roll`, `!flip`, `!stats`):** Built-in command bots with one-click quick command chips above the composer.
- **Security Hardening:**
  - Strict `path.resolve` guards on `/public/*` and `/media/*` preventing path traversal.
  - Stored-XSS protection with HTML escaping and safe protocol filtering (`http:`, `https:`, `/media/`) in Markdown rendering.
  - AES-256-CBC `scrypt`-derived session encryption (`HttpOnly`, `SameSite=Lax`), sliding-window auth rate limiting, password hashing (`bcryptjs` / `crypto.scrypt`), and SSRF protection on link previews.
- **Presence, Typing Indicators & Media Uploads:** Live online/offline user roster with online counts, per-room typing notifications, sound/desktop alerts, dark/light themes, and clipboard/file image uploads.

---

## 📁 Project Structure

```text
Chatter/
├── index.ts                              # Dual Node.js 24 / Bun HTTP + WebSocket entrypoint
├── package.json
├── tsconfig.json
├── .env.example
├── src/
│   ├── constants.ts                      # Input, username, password, and room validators
│   ├── media.ts                          # Magic-byte validated image upload & sharp optimizer
│   ├── db/
│   │   ├── sqlite.ts                     # Cross-runtime SQLite adapter (bun:sqlite / node:sqlite)
│   │   ├── database.ts                   # Shared WAL DB, auto-migrations, users, rooms & messages
│   │   ├── reset-db.ts                   # Interactive database reset CLI
│   │   └── schema.sql                    # SQLite schema (users, rooms, messages, sessions, status)
│   ├── server/
│   │   ├── bots.ts                       # Room-aware bot engine (!help, !roll, !flip, !stats, etc.)
│   │   ├── linkPreview.ts                # SSRF-guarded OpenGraph link preview fetcher
│   │   ├── node-ws.ts                    # Zero-dependency RFC 6455 WebSocket bridge for Node.js
│   │   ├── routes.ts                     # Auth, rooms, messages, search, media & security headers
│   │   ├── search-api.ts                 # Channel & keyword message search API
│   │   ├── session.ts                    # AES-256-CBC encrypted session store
│   │   ├── status.ts                     # Online/offline user presence tracker
│   │   └── websocket.ts                  # WebSocket lifecycle, room broadcasts & typing state
│   └── views/
│       ├── index.html                    # Main multi-channel chat workspace
│       ├── login.html                    # Sign-in page
│       └── signup.html                   # Registration page with inline validation
├── public/
│   ├── css/                              # Prebuilt Tailwind CSS + custom channel/badge styles
│   └── pages/index/modules/              # Modular ES frontend (chat, ui, websocket, upload, etc.)
└── tests/
    └── chatter.test.ts                   # End-to-end HTTP, WebSocket, DB, security & bot tests
```

---

## 💻 Getting Started (Developers)

### Prerequisites

- **Node.js `>= 24.0`** *(works with zero extra runtime tools)* **OR** **[Bun](https://bun.sh) `>= 1.1.36`**

### Step 1 — Clone the Repository

```bash
git clone https://github.com/adityasingh300/Chatter.git
cd Chatter
```

### Step 2 — Configure Environment *(Optional)*

```bash
cp .env.example .env
```

### Step 3 — Run Tests

```bash
npm test
```

### Step 4 — Start the Server

```bash
# Using Node.js 24+
npm start

# Or with auto-reload during development
npm run dev

# Or using Bun
bun install && bun run bun:dev
```

Open `http://localhost:5177` in your browser, create an account, and start chatting!

---

## ⚙️ Environment Variables

| Variable | Description | Default |
| :--- | :--- | :--- |
| `PORT` | HTTP & WebSocket server port | `5177` |
| `DB_PATH` | SQLite database file path (or `:memory:`) | `./chat.db` |
| `SCHEMA_PATH` | Path to SQLite schema file | `./src/db/schema.sql` |
| `ENCRYPTION_KEY` | Secret used to derive the AES-256 session encryption key | Random per-boot secret |

---

## 👨‍💻 Author

**Aditya Kumar**  
*Full-Stack & AI Software Developer — Building scalable web applications, cross-platform mobile apps, real-time systems, and applied AI tools.*

- **Core Stack:** TypeScript / JavaScript, Python, Flutter & Dart, Laravel / PHP, React, Node.js, SQLite / MySQL, WebSockets, and LLM/RAG Architectures
- **Notable Projects:**
  - **Chatter** — Real-time multi-channel WebSocket & SQLite chat platform
  - **DocChatAI** — Multi-format Hybrid RAG document intelligence workspace
  - **FormCraft AI** — Full-stack AI-powered form builder with Laravel, React & Gemini
  - **MailFlow** — Cross-platform automated email scheduler in Flutter
- 💼 **LinkedIn:** [linkedin.com/in/aditya-kumar6](https://www.linkedin.com/in/aditya-kumar6/)
- 🐙 **GitHub:** [@adityasingh300](https://github.com/adityasingh300)

---

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

<p align="center">Made with ❤️ by Aditya Kumar</p>
