"""
Gmail Blueprint: OAuth Connect/Callback, Email Operations & Instant AI Inbox Actions.
"""
from flask import Blueprint, request, redirect, url_for, flash, jsonify, session
from auth.middleware import login_required, permission_required, get_current_user
from gmail.auth import create_oauth_flow, save_gmail_credentials, disconnect_gmail_account
from gmail import messages as gmail_msg, threads as gmail_thr, actions as gmail_act
from ai.prompts import build_system_prompt
from ai.router import route_ai_request
from database.database import query_db, log_activity

gmail_bp = Blueprint('gmail', __name__, url_prefix='/gmail')

@gmail_bp.route('/connect')
@login_required
@permission_required('manage_settings')
def connect():
    """Initiate Google OAuth 2.0 Flow."""
    try:
        redirect_uri = url_for('gmail.oauth2callback', _external=True)
        flow = create_oauth_flow(redirect_uri=redirect_uri)
        auth_url, state = flow.authorization_url(
            access_type='offline',
            include_granted_scopes='true',
            prompt='consent'
        )
        session['oauth_state'] = state
        session['oauth_redirect_uri'] = redirect_uri
        if hasattr(flow, 'code_verifier') and flow.code_verifier:
            session['code_verifier'] = flow.code_verifier
        return redirect(auth_url)
    except Exception as e:
        flash(f"OAuth initialization error: {str(e)}. Please verify your Google Client ID and Secret in Settings.", "danger")
        return redirect(url_for('settings.index'))

@gmail_bp.route('/oauth2callback')
def oauth2callback():
    """Handle OAuth 2.0 Authorization Callback from Google."""
    code = request.args.get('code')
    state = request.args.get('state')

    if not code:
        flash("Authorization failed or was cancelled by user.", "danger")
        return redirect(url_for('settings.index'))

    try:
        stored_state = session.get('oauth_state')
        stored_redirect_uri = session.get('oauth_redirect_uri') or url_for('gmail.oauth2callback', _external=True)
        flow = create_oauth_flow(redirect_uri=stored_redirect_uri, state=state or stored_state)
        
        # Restore PKCE code verifier if present
        code_verifier = session.pop('code_verifier', None)
        if code_verifier:
            flow.code_verifier = code_verifier

        flow.fetch_token(code=code)
        credentials = flow.credentials

        # Get connected user profile email
        from googleapiclient.discovery import build
        userinfo_service = build('oauth2', 'v2', credentials=credentials)
        user_info = userinfo_service.userinfo().get().execute()

        save_gmail_credentials(credentials, user_info)
        flash(f"Successfully connected Gmail account: {user_info.get('email')}!", "success")
        return redirect(url_for('settings.index'))
    except Exception as e:
        flash(f"Failed to complete OAuth token exchange: {str(e)}", "danger")
        return redirect(url_for('settings.index'))

@gmail_bp.route('/disconnect/<int:account_id>', methods=['POST'])
@login_required
@permission_required('manage_settings')
def disconnect(account_id: int):
    """Disconnect Gmail Account."""
    disconnect_gmail_account(account_id)
    flash("Gmail account has been disconnected.", "info")
    return redirect(url_for('settings.index'))

# ==================== Gmail REST APIs ====================

@gmail_bp.route('/api/messages', methods=['GET'])
@login_required
@permission_required('view_emails')
def api_list_messages():
    """Search and retrieve Gmail messages."""
    query = request.args.get('q', 'label:INBOX')
    max_results = int(request.args.get('max_results', 20))
    res = gmail_msg.search_messages(query=query, max_results=max_results)
    return jsonify(res)

@gmail_bp.route('/api/messages/<message_id>', methods=['GET'])
@login_required
@permission_required('view_emails')
def api_get_message(message_id: str):
    """Retrieve full message details."""
    res = gmail_msg.get_message(message_id)
    return jsonify(res)

@gmail_bp.route('/api/threads/<thread_id>', methods=['GET'])
@login_required
@permission_required('view_emails')
def api_get_thread(thread_id: str):
    """Retrieve full thread conversation."""
    res = gmail_thr.get_thread(thread_id)
    return jsonify(res)

@gmail_bp.route('/api/send', methods=['POST'])
@login_required
@permission_required('send_emails')
def api_send_email():
    """Send an email."""
    data = request.get_json() or {}
    to = data.get('to')
    subject = data.get('subject')
    body_text = data.get('body_text', '')
    body_html = data.get('body_html', '')
    thread_id = data.get('thread_id')

    if not to or not subject:
        return jsonify({'error': 'Recipient and subject are required'}), 400

    res = gmail_msg.send_message(to=to, subject=subject, body_text=body_text, body_html=body_html, thread_id=thread_id)
    return jsonify(res)

@gmail_bp.route('/api/drafts', methods=['GET', 'POST'])
@login_required
@permission_required('manage_drafts')
def api_drafts():
    """List or create drafts."""
    if request.method == 'GET':
        return jsonify(gmail_msg.list_drafts())
    elif request.method == 'POST':
        data = request.get_json() or {}
        res = gmail_msg.create_draft(
            to=data.get('to', ''),
            subject=data.get('subject', ''),
            body_text=data.get('body_text', ''),
            body_html=data.get('body_html', ''),
            thread_id=data.get('thread_id')
        )
        return jsonify(res)

@gmail_bp.route('/api/actions/modify-labels', methods=['POST'])
@login_required
@permission_required('modify_labels')
def api_modify_labels():
    """Add or remove labels."""
    data = request.get_json() or {}
    msg_id = data.get('message_id')
    add_labels = data.get('add_labels')
    remove_labels = data.get('remove_labels')
    res = gmail_act.modify_labels(msg_id, add_labels=add_labels, remove_labels=remove_labels)
    return jsonify(res)

@gmail_bp.route('/api/actions/trash', methods=['POST'])
@login_required
@permission_required('modify_labels')
def api_trash():
    """Trash a message."""
    data = request.get_json() or {}
    msg_id = data.get('message_id')
    res = gmail_act.trash_message(msg_id)
    return jsonify(res)

# ==================== Instant Inbox AI Actions ====================

@gmail_bp.route('/api/ai-summarize', methods=['POST'])
@login_required
@permission_required('use_ai_chat')
def api_ai_summarize():
    """Instantly summarize an email or thread."""
    data = request.get_json() or {}
    msg_id = data.get('message_id')
    msg = gmail_msg.get_message(msg_id)
    if not msg.get('success'):
        return jsonify(msg), 400

    email_info = msg['message']
    prompt = f"""Analyze and summarize this email:
From: {email_info.get('from')}
Subject: {email_info.get('subject')}
Content:
{email_info.get('body_text')}

Format the output clearly:
• 📌 Executive Summary (1-2 sentences)
• 🎯 Key Requests & Action Items (bullet points)
• ⏱️ Deadlines / Dates (if any)"""

    res = route_ai_request([{"role": "user", "content": prompt}])
    return jsonify({'success': res.get('success', False), 'summary': res.get('content', ''), 'error': res.get('error')})

@gmail_bp.route('/api/ai-insights', methods=['POST'])
@login_required
@permission_required('use_ai_chat')
def api_ai_insights():
    """Extract structured AI insights (Sentiment, Urgency, Action Items) for an email."""
    data = request.get_json() or {}
    msg_id = data.get('message_id')
    msg = gmail_msg.get_message(msg_id)
    if not msg.get('success'):
        return jsonify(msg), 400

    email_info = msg['message']
    prompt = f"""Analyze this email and return a JSON object ONLY with the following exact keys:
- "summary": (brief 1-sentence tl;dr)
- "priority": ("Urgent" | "High" | "Medium" | "Low")
- "sentiment": ("Positive" | "Neutral" | "Inquiry" | "Dispute/Angry")
- "action_items": [list of 1-3 actionable tasks extracted from email]
- "suggested_reply_angle": (1-line recommendation on how to respond)

Email Details:
From: {email_info.get('from')}
Subject: {email_info.get('subject')}
Body:
{email_info.get('body_text')[:3000]}"""

    res = route_ai_request([
        {"role": "system", "content": "You are an intelligent email triage AI. Respond with valid JSON only."},
        {"role": "user", "content": prompt}
    ])

    if res.get('success'):
        import json
        content = res.get('content', '{}').strip()
        # Clean potential markdown wrapping
        if content.startswith('```'):
            lines = content.split('\n')
            content = '\n'.join(lines[1:-1] if lines[-1].startswith('```') else lines[1:])
        try:
            insights = json.loads(content)
            return jsonify({'success': True, 'insights': insights})
        except Exception:
            return jsonify({
                'success': True,
                'insights': {
                    'summary': res.get('content'),
                    'priority': 'Medium',
                    'sentiment': 'Neutral',
                    'action_items': ['Review message contents'],
                    'suggested_reply_angle': 'Acknowledge and respond.'
                }
            })
    return jsonify({'success': False, 'error': res.get('error', 'Failed to generate insights')})

@gmail_bp.route('/api/ai-draft-reply', methods=['POST'])
@login_required
@permission_required('manage_drafts')
def api_ai_draft_reply():
    """Generate an AI reply draft with customizable tones (Professional, Friendly, Concise, Meeting, Decline)."""
    data = request.get_json() or {}
    msg_id = data.get('message_id')
    tone = data.get('tone', 'professional').lower()
    custom_instruction = data.get('instruction', '')
    save_as_draft = data.get('save_as_draft', True)
    
    msg = gmail_msg.get_message(msg_id)
    if not msg.get('success'):
        return jsonify(msg), 400

    email_info = msg['message']
    system_prompt = build_system_prompt()

    tone_instructions = {
        'professional': "Maintain a polished, corporate, courteous, and clear tone.",
        'friendly': "Write a warm, enthusiastic, empathetic, and friendly response.",
        'concise': "Write an ultra-concise reply in under 50 words with crisp bullet points.",
        'meeting': "Express interest in discussing this further and propose scheduling a brief Google Meet / phone call.",
        'decline': "Politely and respectfully decline the request with a professional, graceful reason."
    }

    selected_tone_instruction = tone_instructions.get(tone, tone_instructions['professional'])
    if custom_instruction:
        selected_tone_instruction += f" Additional guidance: {custom_instruction}"

    user_prompt = f"""Incoming Email:
From: {email_info.get('from')}
Subject: {email_info.get('subject')}
Content:
{email_info.get('body_text')}

Tone / Strategy:
{selected_tone_instruction}

Compose the reply email body ONLY (do not include subject lines or headers):"""

    res = route_ai_request([
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt}
    ])

    if res.get('success'):
        reply_content = res.get('content', '').strip()
        subject = email_info.get('subject', '')
        if not subject.lower().startswith('re:'):
            subject = f"Re: {subject}"

        draft_id = None
        if save_as_draft:
            draft_res = gmail_msg.create_draft(
                to=email_info.get('from'),
                subject=subject,
                body_text=reply_content,
                thread_id=email_info.get('threadId')
            )
            draft_id = draft_res.get('draft_id')

        return jsonify({
            'success': True,
            'reply_text': reply_content,
            'draft_id': draft_id,
            'to': email_info.get('from'),
            'subject': subject,
            'tone': tone
        })

    return jsonify({'success': False, 'error': res.get('error', 'AI generation failed')})

