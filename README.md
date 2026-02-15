# Poll Rooms — Real-Time Poll Web App

🗳️ Create polls, share links, and see votes update in real time.

## Features

- **Poll Creation** — Create polls with a question and 2–10 options
- **Shareable Links** — Each poll gets a unique URL that works forever
- **Real-Time Results** — Votes appear instantly for all viewers via WebSockets (Socket.IO)
- **Anti-Abuse / Fairness** — Two independent mechanisms prevent repeat voting
- **Persistent Storage** — SQLite database; polls and votes survive server restarts

---

## Anti-Abuse / Fairness Mechanisms

### 1. Browser Fingerprint Token (localStorage)

**What it prevents:** The same browser casting multiple votes on a single poll.

**How it works:** On first visit, the client generates a UUID stored in `localStorage`. This token is sent with every vote. The server enforces a `UNIQUE(poll_id, voter_token)` constraint — if the token has already voted on that poll, the vote is rejected.

**Known limitations:** Clearing browser storage or using incognito mode generates a new token, bypassing this check. That's why it's paired with the IP mechanism below.

### 2. IP Address Uniqueness per Poll

**What it prevents:** Multiple votes from the same network/device, even if they clear cookies or use incognito mode.

**How it works:** The server records the voter's IP address with each vote and enforces a `UNIQUE(poll_id, voter_ip)` constraint. If a vote has already been cast from that IP for a given poll, subsequent votes are rejected.

**Known limitations:** Users behind the same NAT/corporate network share one public IP, so only one of them can vote per poll. VPN users can rotate IPs to bypass this. This is a reasonable trade-off for a lightweight app without requiring user accounts.

### Additional layer: Rate limiting

A lightweight in-memory rate limiter prevents rapid-fire vote requests from the same IP (2-second cooldown), adding a third defensive layer against automated abuse.

---

## Edge Cases Handled

| Edge Case | Handling |
|---|---|
| Poll with fewer than 2 options | Server-side and client-side validation with clear error message |
| Empty question or option text | Rejected at both client and server level |
| Duplicate option labels | Rejected (case-insensitive check) |
| Very long question/option text | Capped at 500 / 200 characters respectively |
| More than 10 options | Rejected with clear message |
| Invalid/non-existent poll ID | Returns 404 with friendly "Poll Not Found" UI |
| Double-clicking vote button | Button disabled during request; server-side uniqueness constraints prevent duplicates |
| Network disconnection during vote | Error toast shown; Socket.IO auto-reconnects and re-syncs |
| Concurrent votes from many users | SQLite WAL mode + atomic transactions handle concurrency |
| XSS in question/option text | All user input is escaped before rendering (`textContent` / `escapeHtml`) |

---

## Known Limitations / Future Improvements

- **Shared IP restriction:** Users behind the same NAT router can only cast one vote per poll collectively. A future improvement would be cookie-based fingerprinting or optional account-based authentication.
- **No poll closing/expiry:** Polls stay open indefinitely. Adding a time-based expiry or manual close feature would be a useful addition.
- **No admin controls:** Poll creators cannot delete polls or reset votes. Adding creator authentication via a secret token would enable this.
- **No poll listing:** There is no public directory of polls; you need the direct link. This is intentional for privacy but a "my polls" feature could be added with sessions.
- **SQLite scaling:** SQLite works well for moderate traffic but wouldn't scale to thousands of concurrent writers. For production scale, migrating to PostgreSQL would be appropriate.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js |
| Server | Express |
| Real-time | Socket.IO (WebSocket) |
| Database | SQLite via better-sqlite3 |
| Frontend | Vanilla HTML/CSS/JS |

---

## Setup & Running Locally

```bash
# Clone the repository
git clone <your-repo-url>
cd poll-rooms

# Install dependencies
npm install

# Start the server
npm start

# Open in browser
# → http://localhost:3000
```

The SQLite database is auto-created in the `data/` directory on first run.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Server port |

---

## Deployment

The app is a single Node.js process and can be deployed to any platform that supports Node.js:

- **Render** — Add as a Web Service, set build command: `npm install`, start command: `npm start`
- **Railway** — Connect the GitHub repo, it auto-detects Node.js
- **Fly.io** — Use `flyctl launch` with a volume for the SQLite database

> Note: Since SQLite uses a local file, ensure the platform provides persistent storage (a volume) so the database survives redeployments.

---

## Project Structure

```
poll-rooms/
├── server.js          # Express + Socket.IO server
├── db.js              # SQLite database layer
├── package.json
├── README.md
├── data/              # SQLite database (auto-created)
│   └── polls.db
└── public/            # Static frontend
    ├── index.html     # Home — create poll
    ├── poll.html      # Poll — vote + live results
    ├── style.css      # Premium dark theme
    ├── app.js         # Home page logic
    └── poll.js        # Poll page + Socket.IO client
```
