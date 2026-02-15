// ============================================================
// app.js — Home page: Poll Creation
// ============================================================

(function () {
    'use strict';

    const optionsContainer = document.getElementById('optionsContainer');
    const addOptionBtn = document.getElementById('addOptionBtn');
    const createBtn = document.getElementById('createBtn');
    const questionInput = document.getElementById('question');

    const MAX_OPTIONS = 10;

    // ---------- Add option ----------
    addOptionBtn.addEventListener('click', () => {
        const rows = optionsContainer.querySelectorAll('.option-row');
        if (rows.length >= MAX_OPTIONS) {
            showToast('Maximum 10 options allowed.', 'error');
            return;
        }
        const idx = rows.length + 1;
        const row = document.createElement('div');
        row.className = 'option-row';
        row.innerHTML = `
      <input type="text" class="option-input" placeholder="Option ${idx}" maxlength="200" />
      <button class="btn-remove-option" type="button" title="Remove option">&times;</button>
    `;
        optionsContainer.appendChild(row);

        // Focus new input
        row.querySelector('input').focus();

        // Remove handler
        row.querySelector('.btn-remove-option').addEventListener('click', () => {
            row.remove();
            renumberPlaceholders();
        });
    });

    // ---------- Create poll ----------
    createBtn.addEventListener('click', async () => {
        const question = questionInput.value.trim();
        if (!question) {
            showToast('Please enter a question.', 'error');
            questionInput.focus();
            return;
        }

        const inputs = optionsContainer.querySelectorAll('.option-input');
        const options = Array.from(inputs)
            .map(i => i.value.trim())
            .filter(v => v.length > 0);

        if (options.length < 2) {
            showToast('Please enter at least 2 options.', 'error');
            return;
        }

        // Check for duplicates
        const unique = new Set(options.map(o => o.toLowerCase()));
        if (unique.size !== options.length) {
            showToast('Options must be unique.', 'error');
            return;
        }

        createBtn.disabled = true;
        createBtn.innerHTML = '<span class="spinner"></span> Creating...';

        try {
            const res = await fetch('/api/polls', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ question, options }),
            });
            const data = await res.json();

            if (!data.success) {
                showToast(data.message || 'Failed to create poll.', 'error');
                return;
            }

            // Redirect to poll page
            window.location.href = `/poll/${data.poll.id}`;
        } catch (err) {
            console.error(err);
            showToast('Network error. Please try again.', 'error');
        } finally {
            createBtn.disabled = false;
            createBtn.innerHTML = 'Create Poll';
        }
    });

    // ---------- Enter key support ----------
    questionInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            const firstOption = optionsContainer.querySelector('.option-input');
            if (firstOption) firstOption.focus();
        }
    });

    optionsContainer.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.classList.contains('option-input')) {
            const inputs = Array.from(optionsContainer.querySelectorAll('.option-input'));
            const idx = inputs.indexOf(e.target);
            if (idx === inputs.length - 1) {
                // Last option — either add new or create
                if (inputs.length < MAX_OPTIONS) {
                    addOptionBtn.click();
                } else {
                    createBtn.click();
                }
            } else {
                inputs[idx + 1].focus();
            }
        }
    });

    // ---------- Helpers ----------
    function renumberPlaceholders() {
        const inputs = optionsContainer.querySelectorAll('.option-input');
        inputs.forEach((input, i) => {
            input.placeholder = `Option ${i + 1}`;
        });
    }

    window.showToast = function showToast(message, type = 'info') {
        const container = document.getElementById('toastContainer');
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(40px)';
            toast.style.transition = '0.3s ease-out';
            setTimeout(() => toast.remove(), 300);
        }, 3500);
    };
})();
