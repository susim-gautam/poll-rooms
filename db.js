const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.join(__dirname, 'data', 'polls.db');

// Ensure data directory exists
const fs = require('fs');
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ---------- Schema ----------
db.exec(`
  CREATE TABLE IF NOT EXISTS polls (
    id          TEXT PRIMARY KEY,
    question    TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    closed      INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS options (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id  TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    label    TEXT NOT NULL,
    position INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS votes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id     TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    option_id   INTEGER NOT NULL REFERENCES options(id) ON DELETE CASCADE,
    voter_token TEXT NOT NULL,
    voter_ip    TEXT,
    voted_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(poll_id, voter_token),
    UNIQUE(poll_id, voter_ip)
  );

  CREATE INDEX IF NOT EXISTS idx_votes_poll ON votes(poll_id);
  CREATE INDEX IF NOT EXISTS idx_options_poll ON options(poll_id);
`);

// ---------- Prepared statements ----------
const stmtInsertPoll = db.prepare(
  `INSERT INTO polls (id, question) VALUES (?, ?)`
);
const stmtInsertOption = db.prepare(
  `INSERT INTO options (poll_id, label, position) VALUES (?, ?, ?)`
);
const stmtGetPoll = db.prepare(
  `SELECT * FROM polls WHERE id = ?`
);
const stmtGetOptions = db.prepare(
  `SELECT id, label, position FROM options WHERE poll_id = ? ORDER BY position`
);
const stmtGetVoteCounts = db.prepare(`
  SELECT o.id AS option_id, o.label, o.position, COUNT(v.id) AS count
  FROM options o
  LEFT JOIN votes v ON v.option_id = o.id
  WHERE o.poll_id = ?
  GROUP BY o.id
  ORDER BY o.position
`);
const stmtCheckTokenVoted = db.prepare(
  `SELECT 1 FROM votes WHERE poll_id = ? AND voter_token = ?`
);
const stmtCheckIpVoted = db.prepare(
  `SELECT 1 FROM votes WHERE poll_id = ? AND voter_ip = ?`
);
const stmtCastVote = db.prepare(
  `INSERT INTO votes (poll_id, option_id, voter_token, voter_ip) VALUES (?, ?, ?, ?)`
);
const stmtGetTotalVotes = db.prepare(
  `SELECT COUNT(*) AS total FROM votes WHERE poll_id = ?`
);

// ---------- Public API ----------

/**
 * Create a new poll.
 * @param {string} question
 * @param {string[]} options – array of option labels (min 2)
 * @returns {{ id: string, question: string, options: Array }}
 */
function createPoll(question, options) {
  const id = uuidv4().replace(/-/g, '').slice(0, 12); // short readable id
  const txn = db.transaction(() => {
    stmtInsertPoll.run(id, question);
    options.forEach((label, i) => {
      stmtInsertOption.run(id, label, i);
    });
  });
  txn();
  return getPoll(id);
}

/**
 * Get a poll by ID with current results.
 */
function getPoll(id) {
  const poll = stmtGetPoll.get(id);
  if (!poll) return null;

  const results = stmtGetVoteCounts.all(id);
  const total = stmtGetTotalVotes.get(id).total;

  return {
    id: poll.id,
    question: poll.question,
    createdAt: poll.created_at,
    closed: !!poll.closed,
    totalVotes: total,
    options: results.map(r => ({
      id: r.option_id,
      label: r.label,
      position: r.position,
      votes: r.count,
      percentage: total > 0 ? Math.round((r.count / total) * 1000) / 10 : 0,
    })),
  };
}

/**
 * Cast a vote. Returns { success, message, poll } or throws.
 */
function castVote(pollId, optionId, voterToken, voterIp) {
  const poll = stmtGetPoll.get(pollId);
  if (!poll) return { success: false, message: 'Poll not found.' };
  if (poll.closed) return { success: false, message: 'This poll is closed.' };

  // Anti-abuse #1: voter token uniqueness
  if (stmtCheckTokenVoted.get(pollId, voterToken)) {
    return { success: false, message: 'You have already voted on this poll.' };
  }

  // Anti-abuse #2: IP uniqueness
  if (voterIp && stmtCheckIpVoted.get(pollId, voterIp)) {
    return {
      success: false,
      message: 'A vote has already been cast from your network. Only one vote per network is allowed.',
    };
  }

  // Validate option belongs to poll
  const option = db.prepare(
    `SELECT 1 FROM options WHERE id = ? AND poll_id = ?`
  ).get(optionId, pollId);
  if (!option) return { success: false, message: 'Invalid option.' };

  try {
    stmtCastVote.run(pollId, optionId, voterToken, voterIp);
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return { success: false, message: 'Duplicate vote detected.' };
    }
    throw err;
  }

  return { success: true, message: 'Vote recorded!', poll: getPoll(pollId) };
}

/**
 * Check whether a voter has already voted.
 */
function hasVoted(pollId, voterToken, voterIp) {
  const byToken = !!stmtCheckTokenVoted.get(pollId, voterToken);
  const byIp = voterIp ? !!stmtCheckIpVoted.get(pollId, voterIp) : false;
  return byToken || byIp;
}

module.exports = { createPoll, getPoll, castVote, hasVoted };
