const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' },
});

const PORT = process.env.PORT || 3000;

// ---------- Middleware ----------
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Trust proxy for accurate IP behind reverse proxies (Render, Railway, etc.)
app.set('trust proxy', true);

// Simple in-memory rate limiter (per IP, for vote endpoint)
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 2000; // 2 seconds between votes from same IP

function rateLimit(req, res, next) {
    const ip = req.ip;
    const now = Date.now();
    const last = rateLimitMap.get(ip);
    if (last && now - last < RATE_LIMIT_WINDOW) {
        return res.status(429).json({
            success: false,
            message: 'Too many requests. Please wait a moment.',
        });
    }
    rateLimitMap.set(ip, now);
    next();
}

// Clean up rate limit map periodically
setInterval(() => {
    const cutoff = Date.now() - RATE_LIMIT_WINDOW * 5;
    for (const [ip, time] of rateLimitMap) {
        if (time < cutoff) rateLimitMap.delete(ip);
    }
}, 30000);

// ---------- API Routes ----------

// Create a poll
app.post('/api/polls', (req, res) => {
    try {
        const { question, options } = req.body;

        // Validation
        if (!question || typeof question !== 'string' || !question.trim()) {
            return res.status(400).json({ success: false, message: 'Question is required.' });
        }
        if (question.trim().length > 500) {
            return res.status(400).json({ success: false, message: 'Question must be 500 characters or less.' });
        }
        if (!Array.isArray(options) || options.length < 2) {
            return res.status(400).json({ success: false, message: 'At least 2 options are required.' });
        }
        if (options.length > 10) {
            return res.status(400).json({ success: false, message: 'Maximum 10 options allowed.' });
        }

        const cleanOptions = options
            .map(o => (typeof o === 'string' ? o.trim() : ''))
            .filter(o => o.length > 0);

        if (cleanOptions.length < 2) {
            return res.status(400).json({ success: false, message: 'At least 2 non-empty options are required.' });
        }

        const tooLong = cleanOptions.find(o => o.length > 200);
        if (tooLong) {
            return res.status(400).json({ success: false, message: 'Each option must be 200 characters or less.' });
        }

        // Check for duplicate options
        const unique = new Set(cleanOptions.map(o => o.toLowerCase()));
        if (unique.size !== cleanOptions.length) {
            return res.status(400).json({ success: false, message: 'Options must be unique.' });
        }

        const poll = db.createPoll(question.trim(), cleanOptions);
        res.status(201).json({ success: true, poll });
    } catch (err) {
        console.error('Error creating poll:', err);
        res.status(500).json({ success: false, message: 'Server error.' });
    }
});

// Get a poll
app.get('/api/polls/:id', (req, res) => {
    try {
        const poll = db.getPoll(req.params.id);
        if (!poll) {
            return res.status(404).json({ success: false, message: 'Poll not found.' });
        }

        // Check if requester has voted
        const voterToken = req.query.voterToken || '';
        const voterIp = req.ip;
        const voted = voterToken
            ? db.hasVoted(poll.id, voterToken, voterIp)
            : false;

        res.json({ success: true, poll, voted });
    } catch (err) {
        console.error('Error getting poll:', err);
        res.status(500).json({ success: false, message: 'Server error.' });
    }
});

// Cast a vote
app.post('/api/polls/:id/vote', rateLimit, (req, res) => {
    try {
        const { optionId, voterToken } = req.body;
        const pollId = req.params.id;
        const voterIp = req.ip;

        if (!voterToken || typeof voterToken !== 'string') {
            return res.status(400).json({ success: false, message: 'Voter token is required.' });
        }
        if (optionId === undefined || optionId === null) {
            return res.status(400).json({ success: false, message: 'Option selection is required.' });
        }

        const result = db.castVote(pollId, optionId, voterToken, voterIp);

        if (!result.success) {
            return res.status(409).json(result);
        }

        // Broadcast updated results to all clients viewing this poll
        io.to(`poll:${pollId}`).emit('poll:updated', result.poll);

        res.json(result);
    } catch (err) {
        console.error('Error casting vote:', err);
        res.status(500).json({ success: false, message: 'Server error.' });
    }
});

// ---------- Catch-all: serve poll.html for /poll/:id routes ----------
app.get('/poll/:id', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'poll.html'));
});

// ---------- Socket.IO ----------
io.on('connection', (socket) => {
    socket.on('poll:join', (pollId) => {
        socket.join(`poll:${pollId}`);
    });

    socket.on('poll:leave', (pollId) => {
        socket.leave(`poll:${pollId}`);
    });
});

// ---------- Start ----------
server.listen(PORT, () => {
    console.log(`🗳️  Poll Rooms running at http://localhost:${PORT}`);
});
