// ============================================================
// poll.js — Poll page: Voting + Real-time results
// ============================================================

(function () {
    'use strict';

    // ---------- DOM refs ----------
    const loadingState = document.getElementById('loadingState');
    const errorState = document.getElementById('errorState');
    const pollContent = document.getElementById('pollContent');
    const pollQuestion = document.getElementById('pollQuestion');
    const pollMeta = document.getElementById('pollMeta');
    const optionsList = document.getElementById('optionsList');
    const submitVoteBtn = document.getElementById('submitVoteBtn');
    const voteActions = document.getElementById('voteActions');
    const votedBadge = document.getElementById('votedBadge');
    const totalVotesEl = document.getElementById('totalVotes');
    const shareUrlInput = document.getElementById('shareUrl');
    const copyBtn = document.getElementById('copyBtn');
    const toastContainer = document.getElementById('toastContainer');

    // ---------- State ----------
    let pollId = null;
    let pollData = null;
    let selectedOptionId = null;
    let hasVoted = false;
    let voterToken = null;

    // ---------- Extract poll ID from URL ----------
    // Supports /poll/:id
    const pathParts = window.location.pathname.split('/');
    const pollIdx = pathParts.indexOf('poll');
    if (pollIdx !== -1 && pathParts[pollIdx + 1]) {
        pollId = pathParts[pollIdx + 1];
    }

    if (!pollId) {
        showError();
        return;
    }

    // ---------- Voter token (anti-abuse #1) ----------
    function getVoterToken() {
        const key = `pollrooms_voter_token`;
        let token = localStorage.getItem(key);
        if (!token) {
            token = generateUUID();
            localStorage.setItem(key, token);
        }
        return token;
    }

    function generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = (Math.random() * 16) | 0;
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
        });
    }

    voterToken = getVoterToken();

    // ---------- Fetch poll ----------
    async function fetchPoll() {
        try {
            const res = await fetch(`/api/polls/${pollId}?voterToken=${encodeURIComponent(voterToken)}`);
            if (!res.ok) {
                showError();
                return;
            }
            const data = await res.json();
            if (!data.success) {
                showError();
                return;
            }
            pollData = data.poll;
            hasVoted = data.voted;
            renderPoll();
            showPoll();
            connectSocket();
        } catch (err) {
            console.error(err);
            showError();
        }
    }

    // ---------- Render poll ----------
    function renderPoll() {
        document.title = `${pollData.question} — Poll Rooms`;
        pollQuestion.textContent = pollData.question;

        const date = new Date(pollData.createdAt + 'Z');
        pollMeta.textContent = `Created ${timeAgo(date)}`;

        // Share URL
        shareUrlInput.value = window.location.origin + '/poll/' + pollData.id;

        renderOptions();
        totalVotesEl.textContent = pollData.totalVotes;
    }

    function renderOptions() {
        // Find max votes for "winner" highlighting
        const maxVotes = Math.max(...pollData.options.map(o => o.votes), 0);
        const showResults = hasVoted || pollData.totalVotes > 0;

        optionsList.innerHTML = '';

        pollData.options.forEach(option => {
            const div = document.createElement('div');
            div.className = 'vote-option';
            div.dataset.optionId = option.id;

            if (hasVoted) {
                div.classList.add('disabled');
                if (option.votes === maxVotes && maxVotes > 0) {
                    div.classList.add('winner');
                }
            }

            if (selectedOptionId === option.id && !hasVoted) {
                div.classList.add('selected');
            }

            const barWidth = showResults ? option.percentage : 0;

            div.innerHTML = `
        <div class="vote-option-bar" style="width: ${barWidth}%"></div>
        <div class="vote-option-content">
          <div class="vote-option-left">
            ${!hasVoted ? '<div class="vote-radio"></div>' : ''}
            <span class="vote-option-label">${escapeHtml(option.label)}</span>
          </div>
          ${showResults ? `
            <div class="vote-option-stats">
              <span class="vote-option-count">${option.votes} vote${option.votes !== 1 ? 's' : ''}</span>
              <span class="vote-option-percent">${option.percentage}%</span>
            </div>
          ` : ''}
        </div>
      `;

            if (!hasVoted) {
                div.addEventListener('click', () => selectOption(option.id));
            }

            optionsList.appendChild(div);
        });

        // Show/hide vote actions
        if (hasVoted) {
            voteActions.style.display = 'none';
            votedBadge.style.display = 'inline-flex';
        } else {
            voteActions.style.display = 'flex';
            votedBadge.style.display = 'none';
        }

        totalVotesEl.textContent = pollData.totalVotes;
    }

    function selectOption(optionId) {
        if (hasVoted) return;
        selectedOptionId = optionId;
        submitVoteBtn.disabled = false;

        // Update visual selection
        document.querySelectorAll('.vote-option').forEach(el => {
            el.classList.toggle('selected', parseInt(el.dataset.optionId) === optionId);
        });
    }

    // ---------- Submit vote ----------
    submitVoteBtn.addEventListener('click', async () => {
        if (!selectedOptionId || hasVoted) return;

        submitVoteBtn.disabled = true;
        submitVoteBtn.innerHTML = '<span class="spinner"></span> Voting...';

        try {
            const res = await fetch(`/api/polls/${pollId}/vote`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    optionId: selectedOptionId,
                    voterToken: voterToken,
                }),
            });

            const data = await res.json();

            if (!data.success) {
                showToast(data.message, 'error');
                // If already voted, mark as voted
                if (res.status === 409) {
                    hasVoted = true;
                    renderOptions();
                }
                return;
            }

            hasVoted = true;
            pollData = data.poll;
            renderOptions();
            showToast('Vote recorded! 🎉', 'success');
        } catch (err) {
            console.error(err);
            showToast('Network error. Please try again.', 'error');
        } finally {
            submitVoteBtn.disabled = false;
            submitVoteBtn.innerHTML = 'Cast Your Vote';
        }
    });

    // ---------- Socket.IO (real-time updates) ----------
    let socket = null;

    function connectSocket() {
        socket = io();

        socket.on('connect', () => {
            socket.emit('poll:join', pollId);
        });

        socket.on('poll:updated', (updatedPoll) => {
            pollData = updatedPoll;
            renderOptions();
        });

        socket.on('disconnect', () => {
            // Auto reconnect is built into Socket.IO
        });

        socket.on('reconnect', () => {
            socket.emit('poll:join', pollId);
            // Re-fetch to ensure we have latest data
            fetchPollSilent();
        });
    }

    async function fetchPollSilent() {
        try {
            const res = await fetch(`/api/polls/${pollId}?voterToken=${encodeURIComponent(voterToken)}`);
            const data = await res.json();
            if (data.success) {
                pollData = data.poll;
                hasVoted = data.voted;
                renderOptions();
            }
        } catch (e) {
            // silent
        }
    }

    // ---------- Copy share URL ----------
    copyBtn.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(shareUrlInput.value);
            copyBtn.textContent = 'Copied!';
            copyBtn.classList.add('copied');
            setTimeout(() => {
                copyBtn.textContent = 'Copy';
                copyBtn.classList.remove('copied');
            }, 2000);
        } catch {
            // Fallback
            shareUrlInput.select();
            document.execCommand('copy');
            copyBtn.textContent = 'Copied!';
            copyBtn.classList.add('copied');
            setTimeout(() => {
                copyBtn.textContent = 'Copy';
                copyBtn.classList.remove('copied');
            }, 2000);
        }
    });

    // ---------- UI helpers ----------
    function showPoll() {
        loadingState.style.display = 'none';
        errorState.style.display = 'none';
        pollContent.style.display = 'block';
    }

    function showError() {
        loadingState.style.display = 'none';
        errorState.style.display = 'block';
        pollContent.style.display = 'none';
    }

    function showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        toastContainer.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(40px)';
            toast.style.transition = '0.3s ease-out';
            setTimeout(() => toast.remove(), 300);
        }, 3500);
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function timeAgo(date) {
        const seconds = Math.floor((new Date() - date) / 1000);
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    }

    // ---------- Init ----------
    fetchPoll();
})();
