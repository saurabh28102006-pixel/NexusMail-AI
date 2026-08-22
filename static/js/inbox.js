/**
 * Gmail Inbox & Thread Viewer Controller with One-Click Instant AI Actions.
 */

let selectedMessageId = null;

document.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('inbox-messages-list')) {
    loadInboxMessages('label:INBOX');
  }

  const searchInput = document.getElementById('inbox-search-input');
  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        loadInboxMessages(searchInput.value.trim() || 'label:INBOX');
      }
    });
  }
});

async function loadInboxMessages(query = 'label:INBOX') {
  const listEl = document.getElementById('inbox-messages-list');
  if (!listEl) return;

  listEl.innerHTML = '<div style="text-align:center; padding:30px; color:var(--text-muted);"><div style="margin-bottom:8px; font-size:24px;">⏳</div>Fetching Gmail messages...</div>';

  try {
    const res = await apiFetch(`/gmail/api/messages?q=${encodeURIComponent(query)}&max_results=15`);
    const data = await res.json();

    if (!data.success) {
      const errLower = (data.error || '').toLowerCase();
      if (errLower.includes('not connected') || errLower.includes('not authorized')) {
        listEl.innerHTML = `
          <div style="padding:30px 20px; text-align:center; color:var(--text-muted);">
            <div style="font-size:32px; margin-bottom:10px;">✉️</div>
            <p style="font-weight:600; color:var(--text-main); margin-bottom:6px;">Gmail Not Connected</p>
            <p style="font-size:12px; margin-bottom:14px;">Connect your Gmail account via Google OAuth in Settings to view and manage emails.</p>
            <a href="/settings" class="btn btn-sm btn-primary">Connect Gmail in Settings</a>
          </div>
        `;
      } else {
        listEl.innerHTML = `
          <div style="padding:24px 16px; color:var(--danger); text-align:center;">
            <p style="margin-bottom:10px; font-size:0.875rem;">${escapeHtml(data.error || 'Failed to load inbox')}</p>
            <button class="btn btn-sm btn-outline" onclick="loadInboxMessages('${query}')">🔄 Retry</button>
          </div>
        `;
      }
      return;
    }

    const messages = data.messages || [];
    if (messages.length === 0) {
      listEl.innerHTML = '<div style="padding:40px 20px; text-align:center; color:var(--text-muted);"><div style="font-size:28px; margin-bottom:8px;">📭</div>No emails found matching query.</div>';
      return;
    }

    listEl.innerHTML = '';
    messages.forEach((m, idx) => {
      const fromRaw = m.from || 'Unknown Sender';
      const senderName = fromRaw.split('<')[0].replace(/["']/g, '').trim() || fromRaw;
      const dateStr = (m.date || '').split(' ').slice(0, 4).join(' ');
      const subjectStr = m.subject || '(No Subject)';
      const snippetStr = m.snippet || '';

      const row = document.createElement('div');
      row.className = `email-row-item ${m.is_unread ? 'unread' : ''} ${selectedMessageId === m.id || (!selectedMessageId && idx === 0) ? 'active' : ''}`;
      row.onclick = () => selectMessage(m.id);
      
      row.innerHTML = `
        <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
          <span class="email-sender" style="font-size:0.875rem; color:var(--text-main); font-weight:600;">${escapeHtml(senderName)}</span>
          <span style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(dateStr)}</span>
        </div>
        <div class="email-subject" style="font-size:0.875rem; margin-bottom:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text-main);">
          ${escapeHtml(subjectStr)}
        </div>
        <div style="font-size:0.8125rem; color:var(--text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
          ${escapeHtml(snippetStr)}
        </div>
      `;
      listEl.appendChild(row);
    });

    if (!selectedMessageId && messages.length > 0) {
      selectMessage(messages[0].id);
    }
  } catch (err) {
    console.error("Inbox load exception:", err);
    listEl.innerHTML = `
      <div style="padding:24px 16px; color:var(--danger); text-align:center;">
        <p style="margin-bottom:10px; font-size:0.875rem;">Network or connection error.</p>
        <button class="btn btn-sm btn-outline" onclick="loadInboxMessages('${query}')">🔄 Retry</button>
      </div>
    `;
  }
}

async function selectMessage(messageId) {
  selectedMessageId = messageId;
  document.querySelectorAll('.email-row-item').forEach(el => el.classList.remove('active'));

  const reader = document.getElementById('inbox-reader-pane');
  if (!reader) return;

  reader.innerHTML = '<div style="padding:40px; text-align:center; color:var(--text-muted);"><span class="pulse-dot pulse-purple"></span><div style="margin-top:10px;">Loading conversation...</div></div>';

  try {
    const res = await apiFetch(`/gmail/api/messages/${messageId}`);
    const data = await res.json();

    if (!data.success) {
      reader.innerHTML = `<div style="padding:40px; color:var(--danger);">${escapeHtml(data.error || 'Failed to load email')}</div>`;
      return;
    }

    const m = data.message || {};
    const bodyContent = m.body_html || `<pre style="font-family:inherit; white-space:pre-wrap;">${escapeHtml(m.body_text || '')}</pre>`;
    const fromRaw = m.from || 'Unknown Sender';
    const initial = (fromRaw.replace(/["']/g, '').trim()[0] || 'U').toUpperCase();
    const subjectStr = m.subject || '(No Subject)';
    const dateStr = m.date || '';
    const toStr = m.to || '';

    reader.innerHTML = `
      <div class="reader-toolbar">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-sm btn-gemini" onclick="generateMultiToneReply('${m.id}', 'professional')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L14.4 8.6L21 11L14.4 13.4L12 20L9.6 13.4L3 11L9.6 8.6L12 2Z"/></svg>
            ✨ AI Smart Reply
          </button>
          <button class="btn btn-sm btn-outline" onclick="loadEmailAiInsights('${m.id}')">
            📊 AI Insights
          </button>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-sm btn-outline" onclick="archiveEmail('${m.id}')" title="Archive">📦 Archive</button>
          <button class="btn btn-sm btn-outline" style="color:var(--danger);" onclick="trashEmail('${m.id}')" title="Move to Trash">🗑️ Trash</button>
        </div>
      </div>

      <div class="reader-content">
        <!-- AI Insights & Triage Panel -->
        <div id="ai-insights-box" style="display:none; margin-bottom:24px; padding:18px 20px; background:linear-gradient(135deg, rgba(66, 133, 244, 0.06) 0%, rgba(155, 114, 203, 0.06) 100%); border:1px solid rgba(155, 114, 203, 0.3); border-radius:var(--radius-xl);"></div>

        <!-- Subject Header -->
        <h2 style="font-size:1.35rem; font-weight:700; margin-bottom:16px; color:var(--text-main); letter-spacing:-0.2px;">${escapeHtml(subjectStr)}</h2>

        <!-- Sender Info -->
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:24px; padding-bottom:16px; border-bottom:1px solid var(--border-color); flex-wrap:wrap; gap:12px;">
          <div style="display:flex; align-items:center; gap:12px;">
            <div class="user-avatar" style="width:38px; height:38px; background:var(--google-blue); font-size:0.9rem;">
              ${escapeHtml(initial)}
            </div>
            <div>
              <div style="font-weight:600; font-size:0.9375rem; color:var(--text-main);">${escapeHtml(fromRaw)}</div>
              <div style="font-size:0.8125rem; color:var(--text-muted);">To: ${escapeHtml(toStr)}</div>
            </div>
          </div>
          <div style="font-size:0.8125rem; color:var(--text-muted); font-weight:500;">${escapeHtml(dateStr)}</div>
        </div>

        <!-- Body Rendered -->
        <div class="email-body-rendered" style="line-height:1.7; font-size:0.9375rem; color:var(--text-main); margin-bottom:32px;">
          ${bodyContent}
        </div>

        <!-- Gemini Smart Reply Composer Box -->
        <div id="gemini-reply-composer" style="background:var(--bg-surface-secondary); border:1px solid var(--border-color); border-radius:var(--radius-xl); padding:20px; box-shadow:var(--shadow-sm);">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:14px; flex-wrap:wrap; gap:10px;">
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="pulse-dot pulse-purple"></span>
              <span style="font-weight:600; font-size:0.875rem; color:var(--text-main);">NexusMail Smart Reply</span>
            </div>
            <!-- Tone Pills -->
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="chip" style="cursor:pointer;" onclick="generateMultiToneReply('${m.id}', 'professional')">👔 Professional</button>
              <button class="chip" style="cursor:pointer;" onclick="generateMultiToneReply('${m.id}', 'friendly')">😊 Friendly</button>
              <button class="chip" style="cursor:pointer;" onclick="generateMultiToneReply('${m.id}', 'concise')">⚡ Concise</button>
              <button class="chip" style="cursor:pointer;" onclick="generateMultiToneReply('${m.id}', 'meeting')">📅 Meeting</button>
              <button class="chip" style="cursor:pointer;" onclick="generateMultiToneReply('${m.id}', 'decline')">🛑 Decline</button>
            </div>
          </div>

          <textarea id="reply-editor-textarea" class="form-control" rows="5" placeholder="Click any tone above or type your reply instructions..." style="border-radius:var(--radius-md); font-family:inherit; font-size:0.875rem; line-height:1.6; margin-bottom:14px; background:var(--bg-surface);"></textarea>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div style="font-size:0.75rem; color:var(--text-muted);">
              Recipient: <strong>${escapeHtml(fromRaw.split('<')[0])}</strong>
            </div>
            <div style="display:flex; gap:10px;">
              <button class="btn btn-sm btn-outline" onclick="saveCurrentReplyAsDraft('${m.id}', '${escapeHtml(fromRaw)}')">
                💾 Save as Gmail Draft
              </button>
              <button class="btn btn-sm btn-primary" onclick="sendCurrentReplyDirectly('${m.id}', '${escapeHtml(fromRaw)}')">
                🚀 Send Directly
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  } catch (err) {
    console.error("Select message exception:", err);
    reader.innerHTML = '<div style="padding:40px; color:var(--danger); text-align:center;">Error loading message details.</div>';
  }
}

async function loadEmailAiInsights(messageId) {
  const box = document.getElementById('ai-insights-box');
  if (!box) return;
  box.style.display = 'block';
  box.innerHTML = '<div style="display:flex; align-items:center; gap:8px;"><span class="pulse-dot pulse-purple"></span><em style="font-size:0.875rem;">Analyzing email triage, sentiment, and action items...</em></div>';

  try {
    const res = await apiFetch('/gmail/api/ai-insights', {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId })
    });
    const data = await res.json();
    if (data.success && data.insights) {
      const ins = data.insights;
      const priorityColors = {
        'Urgent': 'chip-danger',
        'High': 'chip-warning',
        'Medium': 'chip-primary',
        'Low': 'chip-secondary'
      };
      const pColor = priorityColors[ins.priority] || 'chip-primary';

      let actionsList = '';
      (ins.action_items || []).forEach(item => {
        actionsList += `<li style="margin-bottom:4px;">${escapeHtml(item)}</li>`;
      });

      box.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" style="color:var(--accent);"><path d="M12 2L14.4 8.6L21 11L14.4 13.4L12 20L9.6 13.4L3 11L9.6 8.6L12 2Z"/></svg>
            <strong style="font-size:0.9375rem; color:var(--text-main);">Email Intelligence & Triage</strong>
          </div>
          <div style="display:flex; gap:8px;">
            <span class="chip ${pColor}" style="font-weight:700;">Priority: ${escapeHtml(ins.priority)}</span>
            <span class="chip chip-secondary" style="font-weight:600;">Sentiment: ${escapeHtml(ins.sentiment)}</span>
          </div>
        </div>
        <p style="font-size:0.875rem; color:var(--text-main); margin-bottom:10px; line-height:1.5;">${escapeHtml(ins.summary)}</p>
        ${actionsList ? `<div style="font-size:0.8125rem; color:var(--text-muted);"><strong style="color:var(--text-main);">Action Items Checklist:</strong><ul style="margin:6px 0 0 18px;">${actionsList}</ul></div>` : ''}
      `;
    } else {
      box.innerHTML = `<span style="color:var(--danger);">Failed to extract insights: ${escapeHtml(data.error)}</span>`;
    }
  } catch (err) {
    box.innerHTML = '<span style="color:var(--danger);">Error analyzing email insights.</span>';
  }
}

async function generateMultiToneReply(messageId, tone) {
  const textarea = document.getElementById('reply-editor-textarea');
  if (!textarea) return;
  textarea.value = `Gemini is composing a ${tone} reply...`;
  showToast(`Generating ${tone} response...`, "info");

  try {
    const res = await apiFetch('/gmail/api/ai-draft-reply', {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId, tone: tone, save_as_draft: false })
    });
    const data = await res.json();
    if (data.success) {
      textarea.value = data.reply_text;
      showToast(`✨ ${tone.toUpperCase()} reply generated!`, "success");
    } else {
      textarea.value = '';
      showToast(data.error || "Failed to generate reply", "danger");
    }
  } catch (err) {
    textarea.value = '';
    showToast("Error generating AI reply", "danger");
  }
}

async function saveCurrentReplyAsDraft(messageId, to) {
  const textarea = document.getElementById('reply-editor-textarea');
  const text = textarea ? textarea.value.trim() : '';
  if (!text) {
    showToast("Please enter or generate reply text first.", "warning");
    return;
  }

  showToast("Saving draft to Gmail...", "info");
  try {
    const res = await apiFetch('/gmail/api/drafts', {
      method: 'POST',
      body: JSON.stringify({ to: to, subject: `Re: Conversation`, body_text: text, thread_id: messageId })
    });
    const data = await res.json();
    if (data.success) {
      showToast("Draft saved successfully in Gmail!", "success");
    } else {
      showToast(data.error || "Failed to save draft", "danger");
    }
  } catch (err) {
    showToast("Error saving draft", "danger");
  }
}

async function sendCurrentReplyDirectly(messageId, to) {
  const textarea = document.getElementById('reply-editor-textarea');
  const text = textarea ? textarea.value.trim() : '';
  if (!text) {
    showToast("Please enter or generate reply text first.", "warning");
    return;
  }

  if (!confirm(`Are you sure you want to send this email to ${to}?`)) return;

  showToast("Sending email via Gmail API...", "info");
  try {
    const res = await apiFetch('/gmail/api/send', {
      method: 'POST',
      body: JSON.stringify({ to: to, subject: `Re: Response`, body_text: text, thread_id: messageId })
    });
    const data = await res.json();
    if (data.success) {
      showToast("Email sent successfully!", "success");
      textarea.value = '';
    } else {
      showToast(data.error || "Failed to send email", "danger");
    }
  } catch (err) {
    showToast("Error sending email", "danger");
  }
}

async function archiveEmail(messageId) {
  try {
    const res = await apiFetch('/gmail/api/actions/modify-labels', {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId, remove_labels: ['INBOX'] })
    });
    const data = await res.json();
    if (data.success) {
      showToast("Email archived", "success");
      loadInboxMessages();
    }
  } catch (err) {
    showToast("Failed to archive email", "danger");
  }
}

async function trashEmail(messageId) {
  if (!confirm("Are you sure you want to move this email to Gmail Trash?")) return;
  try {
    const res = await apiFetch('/gmail/api/actions/trash', {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId })
    });
    const data = await res.json();
    if (data.success) {
      showToast("Email moved to Trash", "info");
      loadInboxMessages();
    }
  } catch (err) {
    showToast("Failed to trash email", "danger");
  }
}

function escapeHtml(unsafe) {
  if (unsafe === null || unsafe === undefined) return '';
  return String(unsafe)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


