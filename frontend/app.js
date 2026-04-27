// ===================================
// CONFIGURATION
// ===================================
// Use same origin if on port 8000, otherwise fallback for local dev
const API_BASE = (window.location.port === '8000' || window.location.port === '')
    ? ''
    : `http://${window.location.hostname}:8000`;

// ===================================
// STATE MANAGEMENT
// ===================================
const state = {
    documents: [],
    selectedFiles: [],
    currentView: 'upload',
    chatMode: 'all',
    selectedDocId: null,
    ttsEnabled: false,
    ttsRate: 1.0,
    ttsVoice: null,
    currentUser: JSON.parse(localStorage.getItem('docpilot_user')) || null,
    audioContext: null,
    accessibility: JSON.parse(localStorage.getItem('docpilot_accessibility')) || {
        expandAbbr: true,
        simplifySentences: true,
        imageDescriptions: true,
        highContrast: false,
        fontSize: 16
    },
    chatHistory: [],
    magicModeEnabled: false,
    lastAssistantAnswer: "",
    isListeningForCommand: false,
    stats: {
        totalDocs: 0,
        totalChunks: 0,
        totalQueries: 0
    }
};

// ===================================
// UTILITY FUNCTIONS
// ===================================

function getFileIcon(filename) {
    if (!filename) return 'fa-file';
    const ext = filename.split('.').pop().toLowerCase();
    switch (ext) {
        case 'pdf': return 'fa-file-pdf';
        case 'docx': return 'fa-file-word';
        case 'pptx': return 'fa-file-powerpoint';
        case 'txt': return 'fa-file-alt';
        case 'md': return 'fa-file-code';
        case 'py':
        case 'js':
        case 'html':
        case 'css': return 'fa-file-code';
        case 'jpg':
        case 'jpeg':
        case 'png':
        case 'gif':
        case 'webp':
        case 'svg': return 'fa-file-image';
        default: return 'fa-file';
    }
}

function formatDate(dateString) {
    if (!dateString || dateString === 'Unknown date') return 'Just now';
    try {
        const date = new Date(dateString);
        return date.toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
    } catch (e) { return 'Just now'; }
}

function formatFileSize(bytes) {
    if (!bytes || bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function setLoading(active, message = 'Processing...') {
    const overlay = document.getElementById('loadingOverlay');
    const loadingText = document.getElementById('loadingText');
    if (!overlay) return;

    if (active) {
        if (loadingText) loadingText.textContent = message;
        overlay.classList.add('active');
        announce(message);
    } else {
        overlay.classList.remove('active');
    }
}

function announce(message) {
    const announcer = document.getElementById('announcer') || createAnnouncer();
    announcer.textContent = message;

    // Also try aria-live regions
    const regions = document.querySelectorAll('[aria-live]');
    regions.forEach(r => r.textContent = message);
}

function createAnnouncer() {
    const el = document.createElement('div');
    el.id = 'announcer';
    el.setAttribute('aria-live', 'polite');
    el.classList.add('sr-only');
    document.body.appendChild(el);
    return el;
}

// ===================================
// ACCESSIBILITY & AUDIO UTILITIES
// ===================================

function initAudio() {
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (AudioContext && !state.audioContext) {
            state.audioContext = new AudioContext();
            console.log('[DocPilot] AudioContext initialized.');
        } else if (state.audioContext && state.audioContext.state === 'suspended') {
            state.audioContext.resume();
        }
    } catch (e) {
        console.error('[DocPilot] Failed to init audio context:', e);
    }
}

// Global click handler to resume AudioContext (Autoplay Policy)
document.addEventListener('click', () => {
    if (state.audioContext && state.audioContext.state === 'suspended') {
        state.audioContext.resume();
    }
}, { once: true });

function triggerHaptic(pattern = 50) {
    if ('vibrate' in navigator) {
        navigator.vibrate(pattern);
    }
}

function detectLanguage(text) {
    // Simple heuristic for most documents in this project
    const hindiRegex = /[\u0900-\u097F]/;
    if (hindiRegex.test(text)) return 'hi-IN';
    return 'en-US';
}

function applyClarity(text) {
    if (!state.accessibility || !state.accessibility.expandAbbr) return text;

    let clarified = text;
    const rules = {
        'AI': 'Artificial Intelligence',
        'PDF': 'P.D.F document',
        'app': 'application',
        'Pg': 'Page',
        'p.': 'page',
        'doc': 'document',
        'docs': 'documents',
        'vs': 'versus',
        'approx.': 'approximately'
    };

    Object.keys(rules).forEach(abbr => {
        const regex = new RegExp(`\\b${abbr}\\b`, 'gi');
        clarified = clarified.replace(regex, rules[abbr]);
    });

    return clarified;
}

function simplifySentences(text) {
    if (!state.accessibility || !state.accessibility.simplifySentences) return text;
    // Basic rules to shorten complex phrasing for clarity mode
    return text.replace(/Furthermore/g, 'Also')
        .replace(/Nevertheless/g, 'But')
        .replace(/In addition to/g, 'Also')
        .replace(/Consequently/g, 'So')
        .replace(/Utilization/g, 'Use')
        .replace(/Facilitate/g, 'Help');
}



let recognition = null;
function initializeVoiceCommands() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        showToast("Speech Recognition not supported in this browser. Please try Chrome on Android.", 'warning');
        return;
    }

    recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.onstart = () => {
        state.listening = true;
        updateMicUI();
        showToast("DocPilot listening...", 'success');
    };

    recognition.onresult = (event) => {
        const transcript = event.results[event.results.length - 1][0].transcript.toLowerCase();
        console.log(`[Voice] ${transcript}`);

        // Widen wake-word recognition for common speech-to-text mistakes
        if (transcript.includes('smart') || transcript.includes('smartphone') || transcript.includes('start on')) {
            processVoiceCommand(transcript);
        }
    };

    recognition.onend = () => {
        state.listening = false;
        updateMicUI();
        // Auto-restart if it was stopped unexpectedly but toggle is still 'on'
        if (document.getElementById('toggleMic').classList.contains('active')) {
            recognition.start();
        }
    };

    recognition.onerror = (event) => {
        console.error("Speech Recognition Error:", event.error);
        if (event.error === 'not-allowed') {
            showToast("Microphone access denied.", 'error');
        }
        state.listening = false;
        updateMicUI();
    };
}

function updateMicUI() {
    const micBtn = document.getElementById('toggleMic');
    if (!micBtn) return;

    if (state.listening) {
        micBtn.classList.add('active');
        micBtn.style.background = 'var(--primary-gradient)';
    } else {
        micBtn.classList.remove('active');
        micBtn.style.background = '';
    }
}

// ===================================
// AUTHENTICATION FUNCTIONS
// ===================================

function updateAuthUI() {
    const authOverlay = document.getElementById('authOverlay');
    const profileName = document.getElementById('userNameDisplay');
    const profileEmail = document.getElementById('userEmailDisplay');

    if (state.currentUser) {
        authOverlay.classList.remove('active');
        if (profileName) profileName.textContent = state.currentUser.name;
        if (profileEmail) profileEmail.textContent = state.currentUser.email;
        announce(`Welcome back ${state.currentUser.name}. Your workspace is ready.`);
    } else {
        authOverlay.classList.add('active');
        if (profileName) profileName.textContent = 'Workspace Guest';
        if (profileEmail) profileEmail.textContent = 'Sign in to access files';
    }
}

async function handleLogin(e) {
    if (e) e.preventDefault();
    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;

    try {
        setLoading(true, 'Signing in...');
        const response = await fetch(`${API_BASE}/auth/signin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        if (!response.ok) throw new Error('Invalid email or password');
        const data = await response.json();
        state.currentUser = data.user;
        localStorage.setItem('docpilot_user', JSON.stringify(data.user));
        updateAuthUI();
        showToast(`Welcome back, ${data.user.name}!`, 'success');
        fetchDocuments().then(renderDocuments);
    } catch (error) {
        showToast(error.message, 'error');
        const card = document.querySelector('.auth-card');
        card.style.animation = 'none';
        setTimeout(() => card.style.animation = 'shake 0.4s ease-in-out', 10);
    } finally {
        setLoading(false);
    }
}

async function handleSignup(e) {
    if (e) e.preventDefault();
    const name = document.getElementById('signupName').value;
    const email = document.getElementById('signupEmail').value;
    const password = document.getElementById('signupPassword').value;

    if (password.length < 8) {
        showToast('Password must be at least 8 characters', 'error');
        return;
    }

    try {
        setLoading(true, 'Creating account...');
        const response = await fetch(`${API_BASE}/auth/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, password })
        });
        if (!response.ok) throw new Error('Account email already exists or error.');
        const data = await response.json();
        state.currentUser = data.user;
        localStorage.setItem('docpilot_user', JSON.stringify(data.user));
        updateAuthUI();
        showToast(`Account created! Welcome, ${name}`, 'success');
        fetchDocuments().then(renderDocuments);
    } catch (error) {
        showToast(error.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function handleLogout() {
    state.currentUser = null;
    state.documents = [];
    state.stats = { totalDocs: 0, totalChunks: 0, totalQueries: 0 };
    localStorage.removeItem('docpilot_user');
    updateAuthUI();
    updateStats();
    renderDocuments();
    showToast('You have been signed out', 'info');
    switchView('upload');
    talkBack("You have been signed out. Welcome back again soon.");
}

function toggleAuthSection(target) {
    const loginSection = document.getElementById('loginSection');
    const signupSection = document.getElementById('signupSection');

    if (target === 'signup') {
        loginSection.style.display = 'none';
        signupSection.style.display = 'block';
    } else {
        loginSection.style.display = 'block';
        signupSection.style.display = 'none';
    }
}

// ===================================
// INITIALIZATION
// ===================================
// Global Error Handling for better mobile debugging (Disabled to prevent unwanted popups)
window.onerror = function (msg, url, lineNo, columnNo, error) {
    const errorMsg = `Err: ${msg} (at ${lineNo}:${columnNo})`;
    console.error(error);
    // Suppressed automated toasts/alerts for JS errors to avoid unwanted popups
    return false;
};

document.addEventListener('DOMContentLoaded', () => {
    try {
        // Initialize Core Systems
        initializeTTS();
        if (typeof initSmartTooltips === 'function') initSmartTooltips();

        updateAuthUI();

        // Check for initial URL routing (Direct access via hash)
        const hash = window.location.hash.slice(1);
        if (hash && ['upload', 'library', 'chat', 'accessibility'].includes(hash)) {
            setTimeout(() => switchView(hash), 150);
        }

        if (state.currentUser) {
            fetchDocuments().then(renderDocuments).catch(e => console.error("Initial fetch failed:", e));
        }

        // Initialize voice commands if they were enabled in a previous session (optional persistence)
        if (state.magicModeEnabled) {
            initializeMagicMode();
            if (magicRecognition) magicRecognition.start();
        }
    } catch (e) {
        console.error("Initialization error:", e);
    }
});

// ===================================
// ACCESSIBILITY & AUDIO UTILITIES
// ===================================

function initAudio() {
    if (!state.audioContext) {
        state.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
}

function playSound(type) {
    if (!state.audioContext) return;

    const ctx = state.audioContext;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;

    if (type === 'success') {
        // Happy ascending chime
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.1);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
    } else if (type === 'click') {
        // Quick subtle click
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1000, now);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.05);
        osc.start(now);
        osc.stop(now + 0.05);
    } else if (type === 'navigation') {
        // Soft sweep
        osc.type = 'sine';
        osc.frequency.setValueAtTime(500, now);
        osc.frequency.exponentialRampToValueAtTime(300, now + 0.2);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
        osc.start(now);
        osc.stop(now + 0.2);
    }
}



async function fetchChatHistory() {
    if (!state.currentUser) return;
    try {
        const response = await fetch(`${API_BASE}/chats?email=${encodeURIComponent(state.currentUser.email)}`);
        if (!response.ok) throw new Error('Failed to fetch chats');
        state.chatHistory = await response.json();
        renderChatHistory();
    } catch (error) {
        console.error('Error fetching chat history:', error);
    }
}

async function persistChatMessage(role, content, docId = null) {
    if (!state.currentUser) return;
    try {
        await fetch(`${API_BASE}/chats`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                user_email: state.currentUser.email,
                role,
                content,
                timestamp: new Date().toISOString(),
                doc_id: docId
            })
        });
    } catch (error) {
        console.error('Error persisting chat message:', error);
    }
}

function getFriendlyDate(dateString) {
    const date = new Date(dateString);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';

    return date.toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: today.getFullYear() !== date.getFullYear() ? 'numeric' : undefined
    });
}

function renderDateSeparator(dateString) {
    const chatMessages = document.getElementById('chatMessages');
    const separator = document.createElement('div');
    separator.className = 'chat-date-separator';
    separator.innerHTML = `<span>${getFriendlyDate(dateString)}</span>`;
    chatMessages.appendChild(separator);
}

function renderChatHistory() {
    const chatMessages = document.getElementById('chatMessages');
    if (!chatMessages) return;

    chatMessages.innerHTML = '';

    // Filter by context
    const currentDocId = (state.chatMode === 'single') ? state.selectedDocId : null;
    const filteredHistory = state.chatHistory.filter(msg => msg.doc_id === currentDocId);

    if (filteredHistory.length === 0) {
        chatMessages.innerHTML = `
            <div class="welcome-message">
                <i class="fas fa-comments"></i>
                <h3>${currentDocId ? 'New Conversation' : 'Global Intelligence'}</h3>
                <p>${currentDocId ? 'Ask anything about this specific document.' : 'Chat across your entire workspace.'}</p>
            </div>
        `;
    } else {
        let lastDate = null;
        filteredHistory.forEach(msg => {
            const msgDate = new Date(msg.timestamp || Date.now()).toDateString();
            if (msgDate !== lastDate) {
                renderDateSeparator(msg.timestamp || Date.now());
                lastDate = msgDate;
            }
            addChatMessage(msg.role, formatCitations(msg.content), false, msg.timestamp);
        });

        state.lastAssistantAnswer = filteredHistory.filter(m => m.role === 'assistant').pop()?.content || "";
    }

    chatMessages.scrollTop = chatMessages.scrollHeight;
}


// 🎙️ MAGIC COMMAND MODE
let magicRecognition = null;

// Voice assistant state machine for multi-step flows
const voiceState = {
    mode: 'idle',              // idle | awaiting_document_choice | awaiting_question | awaiting_send
    pendingQuestion: '',
    language: 'en-US'
};

function initializeMagicMode() {
    if (!('webkitSpeechRecognition' in window || 'SpeechRecognition' in window)) {
        console.error('Speech recognition not supported in this browser.');
        return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    magicRecognition = new SpeechRecognition();
    magicRecognition.continuous = true;
    magicRecognition.interimResults = false;
    magicRecognition.lang = voiceState.language;

    magicRecognition.onresult = (event) => {
        const transcript = event.results[event.results.length - 1][0].transcript.trim().toLowerCase();
        console.log(`[Magic Mode] Heard: "${transcript}"`);

        // Multi-step state handlers take priority
        if (voiceState.mode === 'awaiting_document_choice') {
            handleDocumentChoiceByVoice(transcript);
            return;
        }
        if (voiceState.mode === 'awaiting_question') {
            handleVoiceQuestionInput(transcript);
            return;
        }
        if (voiceState.mode === 'awaiting_send') {
            handleVoiceSendConfirm(transcript);
            return;
        }

        // Main wake word check
        if (transcript.includes('docpilot') || transcript.includes('doc pilot') ||
            transcript.includes('smart') || transcript.includes('smartphone') ||
            transcript.includes('magic activity') || transcript.includes('smart activity')) {
            processVoiceCommand(transcript);
        }
    };

    magicRecognition.onend = () => {
        if (state.magicModeEnabled) {
            try { magicRecognition.start(); } catch (e) { /* ignore */ }
        }
    };

    magicRecognition.onerror = (event) => {
        if (event.error !== 'no-speech') {
            console.error('[Magic Mode] Error:', event.error);
        }
    };
}

// --- Multi-step: Document choice by voice ---
function handleDocumentChoiceByVoice(transcript) {
    const text = transcript.toLowerCase().trim();

    if (text.includes('cancel') || text.includes('never mind')) {
        voiceState.mode = 'idle';
        talkBack("Cancelled.", true);
        return;
    }

    const docs = state.documents;
    if (!docs || docs.length === 0) {
        voiceState.mode = 'idle';
        talkBack("No documents found in your library.", true);
        return;
    }

    // Find best match by checking fuzzy name
    const cleanSearch = (val) => val.toLowerCase().replace(/[^a-z0-9]/g, '');
    const searchVal = cleanSearch(text);

    const match = docs.find(d => {
        const full = cleanSearch(d.filename);
        const base = cleanSearch(d.filename.split('.')[0]);
        return searchVal.includes(base) || base.includes(searchVal) ||
            searchVal.includes(full) || full.includes(searchVal);
    });

    if (match) {
        voiceState.mode = 'idle';
        state.chatMode = 'single';
        state.selectedDocId = match.doc_id;
        switchView('chat');

        const radio = document.querySelector('input[name="chatMode"][value="single"]');
        if (radio) radio.checked = true;
        const selector = document.getElementById('documentSelector');
        if (selector) { selector.disabled = false; selector.value = match.doc_id; }
        renderChatHistory();
        updateChatContextDisplay();

        talkBack(`Opened: ${match.filename}. You can now ask a question about it.`, true);
    } else {
        const list = docs.map(d => d.filename).join(', ');
        talkBack(`I didn't find that one. Your documents are: ${list}. Which one do you want?`, true);
    }
}

// --- Multi-step: Question input by voice ---
function handleVoiceQuestionInput(transcript) {
    const text = transcript.trim();
    if (text.includes('cancel') || text.includes('never mind')) {
        voiceState.mode = 'idle';
        voiceState.pendingQuestion = '';
        talkBack("Question cancelled.", true);
        return;
    }
    // Store question, move to confirm step
    voiceState.pendingQuestion = text;
    voiceState.mode = 'awaiting_send';

    const chatInput = document.getElementById('chatInput');
    if (chatInput) chatInput.value = text;

    talkBack(`Your question is: "${text}". Say "send" or "yes" to submit, or "cancel" to clear.`, true);
}

// --- Multi-step: Send confirm by voice ---
function handleVoiceSendConfirm(transcript) {
    const text = transcript.toLowerCase().trim();
    if (text.includes('send') || text.includes('yes') || text.includes('submit') || text.includes('go')) {
        voiceState.mode = 'idle';
        talkBack("Sending your question now.", true);
        handleSendMessage();
    } else if (text.includes('cancel') || text.includes('no') || text.includes('clear')) {
        voiceState.mode = 'idle';
        voiceState.pendingQuestion = '';
        const chatInput = document.getElementById('chatInput');
        if (chatInput) chatInput.value = '';
        talkBack("Question cleared.", true);
    } else {
        talkBack(`Say "send" to submit or "cancel" to clear.`, true);
    }
}

function processVoiceCommand(transcript) {
    playSound('success');
    const text = transcript.toLowerCase().trim();

    // 1. URGENT / PRIORITY: STOP Command
    if (text.includes('stop') || text.includes('silence') || text.includes('quiet') || text.includes('shut up')) {
        stopTTS();
        voiceState.mode = 'idle';
        return;
    }

    // 2. VIEW NAVIGATION: Specific "Upload" check should come before generic "Document" check
    if (text.includes('go to upload') || text.includes('open upload') || text.includes('upload view')) {
        switchView('upload');
        talkBack("Opening Upload Documents view.", true);
        return;
    }

    if (text.includes('go to library') || text.includes('my documents') || text.includes('view documents') || text.includes('all docs') || text.includes('open documents') || text.includes('go to documents')) {
        switchView('library');
        talkBack("Opening your document library.", true);
        return;
    }

    if (text.includes('go to accessibility') || text.includes('preferences') || text.includes('settings')) {
        switchView('accessibility');
        talkBack("Opening settings.", true);
        return;
    }

    if (text.includes('go to chat') || text.includes('open assistant')) {
        switchView('chat');
        talkBack("Opening chat assistant.", true);
        return;
    }

    // 3. ACTION: "Choose Document" list flow (Library view + voice selection)
    if (text.includes('choose document') || text.includes('select document') || text.includes('pick a document')) {
        switchView('library');
        fetchDocuments().then(() => {
            const docs = state.documents;
            if (!docs || docs.length === 0) {
                talkBack("Library is empty. Please upload first.", true);
            } else {
                const list = docs.map(d => d.filename).join(', ');
                voiceState.mode = 'awaiting_document_choice';
                talkBack(`Loading documents list: ${list}. Which one should I open?`, true);
            }
        });
        return;
    }

    // 4. ACTION: Open SPECIFIC document by name (Direct search)
    // Matches "open priyansi resume" or "go to resume"
    if (text.startsWith('open ') || text.includes('go to ') || text.includes('read ')) {
        const docs = state.documents;
        if (docs && docs.length > 0) {
            // Priority: full match on name without extension
            // Strip common command prefixes to find the pure name
            const searchTarget = text.replace(/docpilot|doc pilot|open|go to|file|document|read/gi, '').trim();

            if (searchTarget.length > 2) {
                const clean = (val) => val.toLowerCase().replace(/[^a-z0-9]/g, '');
                const target = clean(searchTarget);

                const match = docs.find(d => {
                    const base = clean(d.filename.split('.')[0]);
                    return target.includes(base) || base.includes(target);
                });

                if (match) {
                    state.chatMode = 'single';
                    state.selectedDocId = match.doc_id;
                    switchView('chat');
                    const radio = document.querySelector('input[name="chatMode"][value="single"]');
                    if (radio) radio.checked = true;
                    const selector = document.getElementById('documentSelector');
                    if (selector) { selector.disabled = false; selector.value = match.doc_id; }
                    renderChatHistory();
                    updateChatContextDisplay();
                    talkBack(`Opened ${match.filename}. How can I help you with this?`, true);
                    return;
                }
            }
        }
    }

    // 5. ACTION: Upload / Browse Files
    if (text.includes('open file picker') || text.includes('browse files') || text.includes('choose file') ||
        text.includes('upload document') || text.includes('select file') || text.includes('add document')) {
        switchView('upload');
        setTimeout(() => {
            const fileInput = document.getElementById('fileInput');
            if (fileInput) fileInput.click();
            talkBack("Browsing files. Select your document.", true);
        }, 400);
        return;
    }

    if (text.includes('upload now') || text.includes('start upload')) {
        if (state.selectedFiles.length > 0) {
            talkBack(`Starting upload for ${state.selectedFiles.length} files.`, true);
            handleUpload();
        } else {
            talkBack("You haven't selected any files yet. Say open file picker to choose some.", true);
        }
        return;
    }

    if (text.includes('ask question') || text.includes('write question') || text.includes('type question') || text.includes('new question')) {
        switchView('chat');
        const chatInput = document.getElementById('chatInput');
        if (chatInput) chatInput.focus();
        talkBack("Switched to chat. What is your question?", true);
        voiceState.mode = 'awaiting_question';
        return;
    }

    // 7. ACTION: Help / Guide
    if (text.includes('how to use') || text.includes('guide') || text.includes('what to do')) {
        document.getElementById('guideModal').style.display = 'flex';
        talkBack("Opening How To Use Guide. Here is how to use Doc Pilot. Step 1: Upload a document using the Upload view. Step 2: Go to the Documents Library to view your documents. Step 3: Go to the Chat Assistant to ask questions about your documents.", true);
        return;
    }
    if (text.includes('send question') || text.includes('submit question') || text.includes('send now')) {
        const chatInput = document.getElementById('chatInput');
        if (chatInput && chatInput.value.trim().length > 1) {
            talkBack("Sending.", true);
            handleSendMessage();
        } else {
            talkBack("No question detected in the chat box. Say ask question to dictate one.", true);
        }
        return;
    }

    // 7. UTILITY: Repeat / Summarize / Help
    if (text.includes('repeat') || text.includes('read again') || text.includes('say that again')) {
        if (state.lastAssistantAnswer) {
            talkBack("Repeating: " + state.lastAssistantAnswer, true);
        } else {
            talkBack("Nothing to repeat.", true);
        }
        return;
    }

    if (text.includes('summarize') || text.includes('give me a summary') || text.includes('summary') || text.includes('what is this about')) {
        if (state.currentView === 'chat' && state.selectedDocId) {
            const chatInput = document.getElementById('chatInput');
            if (chatInput) {
                chatInput.value = "Briefly summarize this document for me.";
                handleSendMessage();
            }
            talkBack("Summarizing document.", true);
        } else if (state.currentView !== 'chat') {
            switchView('chat');
            talkBack("Please select a document first so I can summarize it.", true);
        } else {
            talkBack("Please select a document from the sidebar to summarize.", true);
        }
        return;
    }

    // 8. SETTINGS / ACCESSIBILITY
    if (text.includes('setting') || text.includes('accessibility') || text.includes('preferences')) {
        switchView('accessibility');
        talkBack("Opening Accessibility Settings.", true);
        return;
    }

    // 9. SPEECH RATE
    if (text.includes('slower') || text.includes('slow down')) {
        state.ttsRate = Math.max(0.5, state.ttsRate - 0.2);
        const rateEl = document.getElementById('speechRate');
        if (rateEl) rateEl.value = state.ttsRate;
        const rateVal = document.getElementById('speechRateValue');
        if (rateVal) rateVal.textContent = state.ttsRate.toFixed(1) + 'x';
        talkBack("I will speak slower now.", true);
        return;
    }

    if (text.includes('faster') || text.includes('speed up')) {
        state.ttsRate = Math.min(2.0, state.ttsRate + 0.2);
        const rateEl = document.getElementById('speechRate');
        if (rateEl) rateEl.value = state.ttsRate;
        const rateVal = document.getElementById('speechRateValue');
        if (rateVal) rateVal.textContent = state.ttsRate.toFixed(1) + 'x';
        talkBack("I will speak faster now.", true);
        return;
    }

    // 10. HELP
    if (text.includes('help') || text.includes('commands')) {
        talkBack("Available commands are: docpilot go to documents, docpilot go to chats, docpilot type question, docpilot choose document, docpilot open file, docpilot upload, docpilot summarize, docpilot repeat, docpilot speak slower, docpilot speak faster, docpilot stop, or docpilot go to settings.", true);
        return;
    }

    // ─── FALLBACK: read back what was heard ───────────
    talkBack(`I heard: ${text}. Try saying 'DocPilot help' for available commands.`, true);
}



function createLiveRegion() {
    const div = document.createElement('div');
    div.id = 'screenReaderAnnouncer';
    div.setAttribute('aria-live', 'polite');
    div.style.position = 'absolute';
    div.style.width = '1px';
    div.style.height = '1px';
    div.style.overflow = 'hidden';
    div.style.clip = 'rect(1px, 1px, 1px, 1px)';
    document.body.appendChild(div);
    return div;
}

// Show toast notification
function showToast(message, type = 'info', title = '') {
    const toastContainer = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
        success: 'fa-check-circle',
        error: 'fa-exclamation-circle',
        info: 'fa-info-circle'
    };

    toast.innerHTML = `
        <i class="fas ${icons[type]} toast-icon"></i>
        <div class="toast-content">
            ${title ? `<h4>${title}</h4>` : ''}
            <p>${message}</p>
        </div>
        <button class="toast-close"><i class="fas fa-times"></i></button>
    `;

    toastContainer.appendChild(toast);

    // Close button
    toast.querySelector('.toast-close').addEventListener('click', () => {
        toast.remove();
    });

    // Auto remove after 5 seconds
    setTimeout(() => {
        toast.style.animation = 'slideInRight 0.3s reverse';
        setTimeout(() => toast.remove(), 300);
    }, 5000);
}

// Show/hide loading overlay
function setLoading(isLoading, text = 'Processing...') {
    const overlay = document.getElementById('loadingOverlay');
    const loadingText = document.getElementById('loadingText');
    loadingText.textContent = text;
    overlay.classList.toggle('active', isLoading);
}

// Format date

// Format file size

// Detect language from text
function detectLanguage(text) {
    // Simple language detection based on character sets
    const hasHindi = /[\u0900-\u097F]/.test(text);
    const hasChinese = /[\u4E00-\u9FFF]/.test(text);
    const hasArabic = /[\u0600-\u06FF]/.test(text);
    const hasJapanese = /[\u3040-\u309F\u30A0-\u30FF]/.test(text);

    if (hasHindi) return 'hi-IN';
    if (hasChinese) return 'zh-CN';
    if (hasArabic) return 'ar-SA';
    if (hasJapanese) return 'ja-JP';
    return 'en-US';
}



// ===================================
// TEXT-TO-SPEECH FUNCTIONS
// ===================================
let speechSynthesis = window.speechSynthesis;
let currentUtterance = null;

function triggerHaptic(pattern) {
    if (navigator.vibrate) {
        navigator.vibrate(pattern);
    }
}

function initializeTTS() {
    const voiceSelect = document.getElementById('voiceSelect');
    if (!voiceSelect) return;

    function loadVoices() {
        const voices = speechSynthesis.getVoices();
        if (voices.length === 0) return; // Wait until voices are populated

        voiceSelect.innerHTML = '<option value="auto">Auto-detect language</option>';

        // Priority order for default voice selection
        let preferredVoice = null;
        let fallbackGoogle = null;
        let fallbackEnglish = null;

        voices.forEach((voice, index) => {
            const option = document.createElement('option');
            option.value = index;
            option.textContent = `${voice.name} (${voice.lang})`;
            voiceSelect.appendChild(option);

            // Priority 1: Google Indian English (en-IN)
            if (!preferredVoice && voice.name.toLowerCase().includes('google') &&
                (voice.lang === 'en-IN' || voice.lang === 'en_IN')) {
                preferredVoice = { voice, option };
            }
            // Priority 2: Google US/Generic English (en-US, en-GB)
            if (!fallbackGoogle && voice.name.toLowerCase().includes('google') &&
                voice.lang.startsWith('en')) {
                fallbackGoogle = { voice, option };
            }
            // Priority 3: Google Hindi (hi-IN) - Fallback
            if (!fallbackEnglish && voice.name.toLowerCase().includes('google') &&
                (voice.lang.startsWith('hi') || voice.lang === 'hi-IN')) {
                fallbackEnglish = { voice, option };
            }
        });

        // Apply the best choice and always reset the default
        const best = preferredVoice || fallbackGoogle || fallbackEnglish;
        if (best) {
            state.ttsVoice = best.voice;
            best.option.selected = true;
            console.log(`[DocPilot TTS] Default voice: ${best.voice.name} (${best.voice.lang})`);

            // NOTE: We decoupled recognition language from TTS voice language 
            // to ensure it always listens in English (en-US) for better command reliability.
        }
    }

    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;

    // Wire voice selector changes
    voiceSelect.addEventListener('change', () => {
        const idx = voiceSelect.value;
        if (idx === 'auto') {
            state.ttsVoice = null;
        } else {
            state.ttsVoice = speechSynthesis.getVoices()[parseInt(idx)];
        }
    });
}

function talkBack(message, force = false) {
    if (state.ttsEnabled || force) {
        speak(message, true, true);
    }
}

let globalSpeechId = 0;

async function speak(text, autoDetect = true, force = false) {
    if (!state.ttsEnabled && !force) return;

    // Increment global speech ID to cancel any previous in-flight speech
    const currentSpeechId = ++globalSpeechId;

    // Stop any ongoing speech immediately
    stopTTS();

    // ── Text cleaning ───────────────────────────────────────
    let cleanedText = text;
    cleanedText = cleanedText.replace(/\[(.*?),\s*Page\s*[:]?\s*(\d+)\]/g, '');
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = cleanedText;
    cleanedText = tempDiv.textContent || tempDiv.innerText || '';
    cleanedText = cleanedText.replace(/.*\.pdf\s*\(Pg\s*\d+\)/gi, '');
    cleanedText = cleanedText.replace(/[\*\_\~]/g, '');
    cleanedText = cleanedText.trim().replace(/\s+/g, ' ');
    const clarifiedText = applyClarity(cleanedText);

    triggerHaptic([50, 50, 50]);

    // ── Attempt 1: Browser Web Speech API with Google Hindi ──
    if ('speechSynthesis' in window) {
        // Ensure voices are loaded (Chrome loads them async)
        let voices = speechSynthesis.getVoices();
        if (voices.length === 0) {
            await new Promise(resolve => {
                const handler = () => {
                    speechSynthesis.removeEventListener('voiceschanged', handler);
                    resolve();
                };
                speechSynthesis.addEventListener('voiceschanged', handler);
                // Safety timeout — don't wait forever
                setTimeout(resolve, 1000);
            });
            voices = speechSynthesis.getVoices();
        }

        if (currentSpeechId !== globalSpeechId) return; // cancelled

        // Pick the best available voice with priority ranking
        let selectedVoice = state.ttsVoice; // user manually selected

        if (!selectedVoice) {
            // Priority: Google Hindi (hi-IN) → Google en-IN → Any hi-IN → Any Google
            selectedVoice =
                voices.find(v => v.name === 'Google हिन्दी' || v.name === 'Google Hindi') ||
                voices.find(v => v.name.toLowerCase().includes('google') && v.lang.startsWith('hi')) ||
                voices.find(v => v.lang.startsWith('hi')) ||
                voices.find(v => v.name.toLowerCase().includes('google') && v.lang === 'en-IN') ||
                voices.find(v => v.name.toLowerCase().includes('google') && v.lang.startsWith('en')) ||
                null;
        }

        if (voices.length > 0) {
            currentUtterance = new SpeechSynthesisUtterance(clarifiedText);
            currentUtterance.rate = state.ttsRate || 1.0;
            currentUtterance.pitch = 1.0;
            if (selectedVoice) {
                currentUtterance.voice = selectedVoice;
                currentUtterance.lang = selectedVoice.lang;
            } else {
                currentUtterance.lang = 'hi-IN'; // hint browser even without explicit voice
            }
            currentUtterance.onboundary = e => { if (e.name === 'sentence') triggerHaptic(20); };
            speechSynthesis.speak(currentUtterance);
            console.log(`[TTS] Using Web Speech: ${selectedVoice ? selectedVoice.name : 'browser default'}`);
            return; // ✅ Done — don't call pyttsx3
        }
    }

    // ── Attempt 2: Backend pyttsx3 (offline fallback only) ──
    if (currentSpeechId !== globalSpeechId) return;
    try {
        const response = await fetch(`${API_BASE}/tts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: clarifiedText, rate: state.ttsRate })
        });
        if (response.ok && currentSpeechId === globalSpeechId) {
            const blob = await response.blob();
            const audioUrl = URL.createObjectURL(blob);
            window.currentAudioElement = new Audio(audioUrl);
            window.currentAudioElement.play();
            console.log('[TTS] Using pyttsx3 fallback');
        }
    } catch (err) {
        console.warn('[TTS] Both Web Speech and pyttsx3 failed:', err);
    }
}


function pauseTTS() {
    if (window.currentAudioElement && !window.currentAudioElement.paused) {
        window.currentAudioElement.pause();
    }
    if (speechSynthesis.speaking && !speechSynthesis.paused) {
        speechSynthesis.pause();
    }
}

function resumeTTS() {
    if (window.currentAudioElement && window.currentAudioElement.paused) {
        window.currentAudioElement.play();
    }
    if (speechSynthesis.paused) {
        speechSynthesis.resume();
    }
}

function stopTTS() {
    if (window.currentAudioElement) {
        window.currentAudioElement.pause();
        window.currentAudioElement.currentTime = 0;
        window.currentAudioElement = null;
    }
    speechSynthesis.cancel();
}

async function openPdfViewer(docId, filename) {
    const modal = document.getElementById('pdfModal');
    const pdfFrame = document.getElementById('pdfFrame');
    const imageViewer = document.getElementById('imageViewer');
    const textViewer = document.getElementById('textViewer');
    const title = document.getElementById('pdfTitle');

    if (!modal) return;

    // Reset visibility
    pdfFrame.style.display = 'none';
    imageViewer.style.display = 'none';
    textViewer.style.display = 'none';
    pdfFrame.src = '';

    title.innerHTML = `<i class="fas ${getFileIcon(filename)}"></i> ${filename || 'Document Viewer'}`;
    const ext = filename ? filename.split('.').pop().toLowerCase() : '';
    const fileUrl = `${API_BASE}/documents/${docId}/view`;

    if (ext === 'pdf') {
        pdfFrame.style.display = 'block';
        pdfFrame.src = fileUrl;
    } else if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext)) {
        imageViewer.style.display = 'block';
        imageViewer.src = fileUrl;
    } else if (['docx', 'pptx'].includes(ext)) {
        textViewer.style.display = 'block';
        textViewer.innerHTML = '<div class="loading-text"><i class="fas fa-spinner fa-spin"></i> Parsing document content...</div>';
        try {
            const response = await fetch(`${API_BASE}/documents/${docId}/content`);
            const data = await response.json();
            textViewer.innerHTML = `<div class="content-header"><h4>${ext.toUpperCase()} Text Preview</h4></div><div class="raw-content">${data.text}</div>`;
        } catch (err) {
            textViewer.innerHTML = `<div class="error-text">Failed to load document content. <a href="${fileUrl}" target="_blank">Download instead</a></div>`;
        }
    } else {
        // Text/Code files
        textViewer.style.display = 'block';
        try {
            const response = await fetch(fileUrl);
            const text = await response.text();
            textViewer.textContent = text;
        } catch (err) {
            textViewer.textContent = "Error loading file content.";
        }
    }

    modal.style.display = 'flex';

    // Better mobile handling: add a direct link if it's a small screen
    if (window.innerWidth < 768) {
        const footer = modal.querySelector('.modal-footer') || document.createElement('div');
        footer.className = 'modal-footer';
        footer.innerHTML = `<a href="${fileUrl}" target="_blank" class="btn btn-primary" style="width: 100%; text-decoration: none; text-align: center;">Open in New Tab (Full Screen)</a>`;
        if (!modal.querySelector('.modal-footer')) modal.querySelector('.modal-content').appendChild(footer);
    }

    showToast(`Opening ${filename}...`, 'info');
    talkBack(`Opening document: ${filename}`);
}

// ===================================
// API FUNCTIONS
// ===================================

async function fetchDocuments() {
    try {
        const userEmail = state.currentUser ? state.currentUser.email : '';
        const response = await fetch(`${API_BASE}/documents?email=${encodeURIComponent(userEmail)}`);
        if (!response.ok) throw new Error('Failed to fetch documents');

        const data = await response.json();
        state.documents = Array.isArray(data.documents) ? data.documents : (Array.isArray(data) ? data : []);

        // Update stats from server if provided, otherwise calculate locally
        if (data.stats) {
            state.stats = data.stats;
        } else {
            state.stats.totalDocs = state.documents.length;
            state.stats.totalChunks = state.documents.reduce((sum, doc) => sum + (doc.chunks_count || 0), 0);
        }

        updateStats();

        // Automatically trigger re-renders for active grids
        const documentsGrid = document.getElementById('documentsGrid');
        const documentsView = document.getElementById('documentsView');
        if (documentsGrid && documentsView && documentsView.classList.contains('active')) {
            renderDocuments();
        }

        return state.documents;
    } catch (error) {
        console.error('Error fetching documents:', error);
        // Suppress the 'Failed to load documents' toast to prevent spamming the user
        // Return existing documents instead of [] to prevent wiping the UI on temporary network errors
        return state.documents || [];
    }
}

async function uploadDocument(file, autoIndex = true, extractImages = true) {
    if (!state.currentUser) throw new Error('User not authenticated');

    const formData = new FormData();
    formData.append('file', file);
    formData.append('user_email', state.currentUser.email);
    formData.append('indexed_to_kb', autoIndex);
    formData.append('extract_images', extractImages);

    try {
        const response = await fetch(`${API_BASE}/upload`, {
            method: 'POST',
            body: formData
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || 'Upload failed');
        }

        const result = await response.json();
        return result;
    } catch (error) {
        console.error('Error uploading document:', error);
        throw error;
    }
}

async function queryDocuments(question, docId = null, language = 'English') {
    try {
        const response = await fetch(`${API_BASE}/query`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                question: question,
                doc_id: docId,
                language: language
            })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || 'Query failed');
        }

        const result = await response.json();
        state.stats.totalQueries++;
        updateStats();
        return result;
    } catch (error) {
        console.error('Error querying documents:', error);
        throw error;
    }
}

async function deleteDocument(doc_id) {
    try {
        const response = await fetch(`${API_BASE}/documents/${doc_id}`, {
            method: 'DELETE'
        });

        // Treat 404 (Already gone) as success
        if (response.status === 404) {
            console.warn(`[DocPilot] Document ${doc_id} already deleted from server.`);
            return { message: "Already deleted" };
        }

        if (!response.ok) throw new Error('Failed to delete document');

        return await response.json();
    } catch (error) {
        console.error('Error deleting document:', error);
        throw error;
    }
}

async function simplifyText(text) {
    try {
        const response = await fetch(`${API_BASE}/simplify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text })
        });
        if (!response.ok) throw new Error('Failed to simplify text');
        const result = await response.json();
        return result.simplified_text;
    } catch (error) {
        console.error('Error simplifying text:', error);
        throw error;
    }
}

// ===================================
// UI UPDATE FUNCTIONS
// ===================================

function updateStats() {
    const docEl = document.getElementById('totalDocs');
    const chunkEl = document.getElementById('totalChunks');
    const brainLevel = document.getElementById('brainpowerLevel');
    const brainBar = document.getElementById('brainpowerBar');
    const brainCard = document.getElementById('brainpowerCard');

    if (docEl) docEl.textContent = state.stats.totalDocs;
    if (chunkEl) chunkEl.textContent = state.stats.totalChunks;

    // Calculate Brainpower Level (0-100%)
    let power = 0;
    if (state.documents && state.documents.length > 0) {
        // Documents score (up to 40%)
        power += Math.min(40, state.documents.length * 10);

        // Chunk density score (up to 40%)
        power += Math.min(40, Math.floor(state.stats.totalChunks / 5));

        // Deep Brain bonus (up to 20%)
        const deepDocs = state.documents.filter(doc => doc.extract_images).length;
        power += Math.min(20, deepDocs * 5);
    }

    const finalPower = Math.min(100, power);

    if (brainLevel) brainLevel.textContent = `${finalPower}%`;
    if (brainBar) brainBar.style.width = `${finalPower}%`;

    // Visual feedback for high intelligence
    if (brainCard) {
        if (finalPower > 80) {
            brainCard.classList.add('ultra-intelligent');
        } else {
            brainCard.classList.remove('ultra-intelligent');
        }
    }
}



function renderDocuments(filter = 'all') { // UPDATED to handle both Dashboard and Library
    const libraryGrid = document.getElementById('documentsGrid');
    const dashboardGrid = document.getElementById('recentAnalysisGrid');

    let documents = [...state.documents];

    // Apply sorting/filtering for the Library (Main grid)
    if (libraryGrid) {
        let filteredDocs = [...documents];
        if (filter === 'recent') {
            filteredDocs.sort((a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at));
            filteredDocs = filteredDocs.slice(0, 10);
        } else if (filter === 'indexed') {
            filteredDocs = filteredDocs.filter(doc => doc.indexed_to_kb);
        }

        renderGridContent(libraryGrid, filteredDocs, "No documents found in your library.");
    }

    // Always show top 3 most recent on the Dashboard grid
    if (dashboardGrid) {
        let recentDocs = [...documents].sort((a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at)).slice(0, 3);
        renderGridContent(dashboardGrid, recentDocs, "No recent analysis found.");
    }
}

function renderGridContent(grid, docs, emptyMsg) {
    if (docs.length === 0) {
        grid.innerHTML = `
            <div style="grid-column: 1/-1; text-align: center; padding: 3rem;">
                <i class="fas fa-folder-open" style="font-size: 4rem; color: var(--text-muted); margin-bottom: 1rem;"></i>
                <p style="color: var(--text-secondary);">${emptyMsg}</p>
            </div>
        `;
        return;
    }

    grid.innerHTML = docs.map(doc => {
        const ext = doc.filename.split('.').pop().toLowerCase();
        const icon = getFileIcon(doc.filename);
        const indexed = doc.indexed_to_kb;

        return `
        <div class="document-card ${indexed ? 'is-indexed' : ''}" data-doc-id="${doc.doc_id}">
            <div class="document-header">
                <div class="document-icon">
                    <i class="fas ${icon}"></i>
                </div>
                <div class="document-title">
                    <h4 title="${doc.filename}">${doc.filename}</h4>
                    <p>${formatDate(doc.uploaded_at)}</p>
                </div>
                 <div class="status-indicator">
                    <span class="status-dot ${indexed ? 'success' : 'warning'}"></span>
                </div>
            </div>
            
            <div class="document-meta">
                <span class="meta-badge" title="Total Pages">
                    <i class="fas fa-file-alt"></i> ${doc.page_count} Pages
                </span>
                <span class="meta-badge" title="Retrievable Chunks">
                    <i class="fas fa-database"></i> ${doc.chunks_count || 0} Chunks
                </span>
                ${indexed ?
                '<span class="meta-badge success"><i class="fas fa-check-circle"></i> Indexed</span>' :
                '<span class="meta-badge alert"><i class="fas fa-sync fa-spin"></i> Processing</span>'}
            </div>

            <div class="document-actions">
                <button class="action-btn preview-doc" data-doc-id="${doc.doc_id}" data-filename="${doc.filename}" title="Preview Document">
                    <i class="fas fa-eye"></i> View
                </button>
                <button class="action-btn chat-doc" data-doc-id="${doc.doc_id}" title="Chat with this file">
                    <i class="fas fa-comments"></i> Chat
                </button>
                <button class="action-btn delete delete-doc" data-doc-id="${doc.doc_id}" title="Delete Document">
                    <i class="fas fa-trash-alt"></i>
                </button>
            </div>
        </div>`;
    }).join('');

    // Re-bind listeners for newly created elements
    grid.querySelectorAll('.delete-doc').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const docId = btn.dataset.docId;
            if (confirm('Permanently delete this document from your workspace?')) {
                setLoading(true, 'Deleting document...');
                try {
                    await deleteDocument(docId);
                    await fetchDocuments();
                    // renderDocuments is now automatically called inside fetchDocuments
                    showToast('Document deleted successfully', 'success');
                } catch (error) {
                    showToast('Failed to delete document', 'error');
                } finally {
                    setLoading(false);
                }
            }
        });
    });

    grid.querySelectorAll('.preview-doc').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openPdfViewer(btn.dataset.docId, btn.dataset.filename);
        });
    });

    grid.querySelectorAll('.chat-doc').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.dataset.docId;
            state.chatMode = 'single';
            state.selectedDocId = docId;
            switchView('chat');
            const radio = document.querySelector('input[name="chatMode"][value="single"]');
            if (radio) radio.checked = true;
            const selector = document.getElementById('documentSelector');
            if (selector) {
                selector.disabled = false;
                selector.value = docId;
            }
            renderChatHistory();
        });
    });
}


function updateDocumentSelector() {
    const selector = document.getElementById('documentSelector');
    selector.innerHTML = '<option value="">Select a document...</option>';

    state.documents.forEach(doc => {
        const option = document.createElement('option');
        option.value = doc.doc_id;
        option.textContent = `${doc.filename} (${formatDate(doc.uploaded_at)})`;
        selector.appendChild(option);
    });
}

async function updateChatContextDisplay() {
    const display = document.getElementById('chatContextDisplay');
    const previewBtn = document.getElementById('previewDocBtn');
    const chatContainer = document.querySelector('.chat-container');
    const sidePdfFrame = document.getElementById('sidePdfFrame');
    const sideImageViewer = document.getElementById('sideImageViewer');
    const sideTextViewer = document.getElementById('sideTextViewer');

    if (!display) return;

    const icon = display.querySelector('i');
    const span = display.querySelector('span');

    // Reset visibility
    if (sidePdfFrame) sidePdfFrame.style.display = 'none';
    if (sideImageViewer) sideImageViewer.style.display = 'none';
    if (sideTextViewer) sideTextViewer.style.display = 'none';

    if (state.chatMode === 'all') {
        icon.className = 'fas fa-layer-group';
        span.innerHTML = 'Context: <strong>All Documents</strong>';
        display.classList.remove('single-mode');
        if (previewBtn) previewBtn.classList.remove('active');

        if (chatContainer) chatContainer.classList.remove('has-preview');
        if (sidePdfFrame) sidePdfFrame.src = '';
    } else {
        const docId = state.selectedDocId;
        if (docId) {
            const doc = state.documents.find(d => d.doc_id === docId);
            const docName = doc ? doc.filename : 'Unknown Document';
            const ext = docName.split('.').pop().toLowerCase();

            icon.className = `fas ${getFileIcon(docName)}`;
            span.innerHTML = `Context: <strong>${docName}</strong>`;
            display.classList.add('single-mode');
            if (previewBtn) previewBtn.classList.add('active');

            if (chatContainer) {
                chatContainer.classList.add('has-preview');
                const fileUrl = `${API_BASE}/documents/${docId}/view`;

                if (ext === 'pdf') {
                    if (sidePdfFrame) {
                        sidePdfFrame.style.display = 'block';
                        if (sidePdfFrame.src !== fileUrl) sidePdfFrame.src = fileUrl;
                    }
                    const sideHeader = document.querySelector('#sidePreview h4');
                    if (sideHeader) {
                        sideHeader.innerHTML = `<i class="fas ${getFileIcon(docName)}"></i> ${docName}`;
                    }
                } else if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext)) {
                    if (sideImageViewer) {
                        sideImageViewer.style.display = 'block';
                        sideImageViewer.src = fileUrl;
                    }
                } else if (['docx', 'pptx'].includes(ext)) {
                    if (sideTextViewer) {
                        sideTextViewer.style.display = 'block';
                        sideTextViewer.innerHTML = '<div class="loading-text"><i class="fas fa-spinner fa-spin"></i> Loading...</div>';
                        try {
                            const response = await fetch(`${API_BASE}/documents/${docId}/content`);
                            const data = await response.json();
                            sideTextViewer.innerHTML = `<div class="content-header"><h4>Text Preview</h4></div><div class="raw-content">${data.text}</div>`;
                        } catch (err) {
                            sideTextViewer.innerHTML = '<div class="error-text">Failed to load content</div>';
                        }
                    }
                } else {
                    // Text files
                    if (sideTextViewer) {
                        sideTextViewer.style.display = 'block';
                        try {
                            const response = await fetch(fileUrl);
                            const text = await response.text();
                            sideTextViewer.textContent = text;
                        } catch (err) {
                            sideTextViewer.textContent = "Error loading content";
                        }
                    }
                }
            }
        } else {
            span.innerHTML = 'Context: <strong>Select a document...</strong>';
            display.classList.remove('single-mode');
            if (previewBtn) previewBtn.classList.remove('active');

            if (chatContainer) chatContainer.classList.remove('has-preview');
            if (sidePdfFrame) sidePdfFrame.src = '';
        }
    }
}


function addChatMessage(role, content, persist = true, timestamp = null) {
    const messagesContainer = document.getElementById('chatMessages');

    // Remove welcome message if present
    const welcomeMsg = messagesContainer.querySelector('.welcome-message');
    if (welcomeMsg) welcomeMsg.remove();

    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${role}`;

    const icon = role === 'user' ? 'fa-user' : 'fa-robot';

    // Parse Markdown if assistant message and marked is available
    let processedContent = content;
    if (role === 'assistant' && typeof marked !== 'undefined') {
        processedContent = marked.parse(content);
    }

    // Add timestamp
    const time = timestamp ? new Date(timestamp) : new Date();
    const timeStr = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    messageDiv.innerHTML = `
        <div class="message-avatar">
            <i class="fas ${icon}"></i>
        </div>
        <div class="message-content">
            <div class="message-text">${processedContent}</div>
            <div class="message-footer">
                <small class="message-time">${timeStr}</small>
                ${role === 'assistant' ? `
                    <div class="message-actions">
                        <button class="message-action-btn copy-btn" title="Copy">
                            <i class="fas fa-copy"></i>
                        </button>
                        <button class="message-action-btn speak-btn" title="Read Aloud">
                            <i class="fas fa-volume-up"></i>
                        </button>
                        <button class="message-action-btn delete-btn" title="Delete Message" style="color: var(--error-color, #ff4d4f);">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                ` : `
                    <div class="message-actions">
                        <button class="message-action-btn edit-btn" title="Edit Question">
                            <i class="fas fa-edit" style="color: var(--text-muted);"></i>
                        </button>
                        <button class="message-action-btn delete-btn" title="Delete Question" style="color: var(--error-color, #ff4d4f);">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                `}
            </div>
        </div>
    `;

    messagesContainer.appendChild(messageDiv);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;

    // Add event listeners for messages
    if (role === 'assistant') {
        const copyBtn = messageDiv.querySelector('.copy-btn');
        const speakBtn = messageDiv.querySelector('.speak-btn');
        const deleteBtn = messageDiv.querySelector('.delete-btn');

        if (copyBtn) {
            copyBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(content);
                showToast('Copied to clipboard', 'success');
            });
        }

        if (speakBtn) {
            speakBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                speak(content, true, true);
            });
        }

        if (deleteBtn) {
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                messageDiv.remove();
                showToast('Message deleted', 'info');
            });
        }
    } else if (role === 'user') {
        const editBtn = messageDiv.querySelector('.edit-btn');
        const deleteBtn = messageDiv.querySelector('.delete-btn');

        if (editBtn) {
            editBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const chatInput = document.getElementById('chatInput');
                if (chatInput) {
                    chatInput.value = content;
                    chatInput.focus();
                }
            });
        }

        if (deleteBtn) {
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                messageDiv.remove();
                showToast('Question deleted', 'info');
            });
        }
    }
}

// ===================================
// VIEW SWITCHING
// ===================================

function switchView(viewName) {
    if (!viewName) return;

    // View Mapping for titles
    const titles = {
        upload: 'Upload Documents',
        library: 'My Documents',
        chat: 'Chat Assistant',
        accessibility: 'Accessibility Settings'
    };

    // Update URL Hash if it differs
    if (window.location.hash.slice(1) !== viewName) {
        window.history.pushState(null, null, `#${viewName}`);
    }

    // Update navigation
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
        if (item.getAttribute('data-view') === viewName) {
            item.classList.add('active');
        }
    });

    // Update views
    document.querySelectorAll('.view-section').forEach(section => {
        section.classList.remove('active');
    });

    const targetView = document.getElementById(`${viewName}View`);
    if (targetView) {
        targetView.classList.add('active');
        const pageTitle = document.getElementById('pageTitle');
        if (pageTitle) pageTitle.textContent = titles[viewName] || 'DocPilot Workspace';

        // Trigger data load for specific views
        if (viewName === 'library') {
            fetchDocuments().then(renderDocuments);
        }
        if (viewName === 'chat') {
            updateChatContextDisplay();
            renderChatHistory();
            updateDocumentSelector();
        }
    }

    state.currentView = viewName;

    // Accessibility Announcement
    announce(`Navigated to ${titles[viewName]} view`);
    talkBack(`Switched to ${titles[viewName]} view`);
    playSound('navigation');

    // Load data if needed
    if (viewName === 'library') {
        fetchDocuments().then(renderDocuments);
    } else if (viewName === 'chat') {
        fetchDocuments().then(async () => {
            updateDocumentSelector();
            await updateChatContextDisplay();
        });
    }
}

// Handle routing based on URL hash
window.addEventListener('hashchange', () => {
    const hash = window.location.hash.slice(1);
    if (hash && state.currentView !== hash) {
        switchView(hash);
    }
});

// ===================================
// FILE UPLOAD HANDLING
// ===================================

function handleFileSelect(files) {
    state.selectedFiles = Array.from(files);
    renderFileList();
    const uploadBtn = document.getElementById('uploadBtn');
    uploadBtn.disabled = state.selectedFiles.length === 0;

    if (state.selectedFiles.length > 0) {
        playSound('success');
        const names = state.selectedFiles.map(f => f.name).join(', ');
        const msg = state.selectedFiles.length === 1
            ? `File selected: ${names}. Press the Upload button or say DocPilot upload now to begin.`
            : `${state.selectedFiles.length} files selected: ${names}. Press the Upload button or say DocPilot upload now to begin.`;
        announce(msg);
        talkBack(msg, true);
        uploadBtn.focus();
    }
}

function renderFileList() {
    const fileList = document.getElementById('fileList');

    if (state.selectedFiles.length === 0) {
        fileList.innerHTML = '';
        return;
    }

    fileList.innerHTML = state.selectedFiles.map((file, index) => `
        <div class="file-item">
            <div class="file-info">
                <i class="fas ${getFileIcon(file.name)}"></i>
                <div>
                    <div>${file.name}</div>
                    <small style="color: var(--text-muted);">${formatFileSize(file.size)}</small>
                </div>
            </div>
            <button class="file-remove" data-index="${index}">
                <i class="fas fa-times"></i>
            </button>
        </div>
    `).join('');

    // Add remove listeners
    fileList.querySelectorAll('.file-remove').forEach(btn => {
        btn.addEventListener('click', () => {
            const index = parseInt(btn.dataset.index);
            const removed = state.selectedFiles[index];
            state.selectedFiles.splice(index, 1);
            renderFileList();
            document.getElementById('uploadBtn').disabled = state.selectedFiles.length === 0;
            const msg = `Removed ${removed.name}. ${state.selectedFiles.length} file${state.selectedFiles.length !== 1 ? 's' : ''} remaining.`;
            announce(msg);
            talkBack(msg, true);
        });
    });
}

async function handleUpload() {
    if (state.selectedFiles.length === 0) return;

    const autoIndex = document.getElementById('autoIndex').checked;
    const extractImages = document.getElementById('extractImages').checked;
    const totalFiles = state.selectedFiles.length;

    announce(`Starting upload of ${totalFiles} file${totalFiles > 1 ? 's' : ''}. Please wait.`);
    talkBack(`Starting upload of ${totalFiles} file${totalFiles > 1 ? 's' : ''}. Please wait.`, true);
    setLoading(true, `Uploading ${totalFiles} document${totalFiles > 1 ? 's' : ''}...`);

    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < state.selectedFiles.length; i++) {
        const file = state.selectedFiles[i];
        try {
            // Announce per-file progress for screen readers
            if (totalFiles > 1) {
                announce(`Uploading file ${i + 1} of ${totalFiles}: ${file.name}`);
            }
            await uploadDocument(file, autoIndex, extractImages);
            successCount++;
        } catch (error) {
            failCount++;
            console.error(`Failed to upload ${file.name}:`, error);
            announce(`Failed to upload ${file.name}.`);
        }
    }

    setLoading(false);

    if (successCount > 0) {
        const successMsg = totalFiles === 1
            ? `Upload complete. Document added to your workspace and indexed.`
            : `Upload complete. ${successCount} of ${totalFiles} documents added to your workspace.`;
        showToast(`Successfully uploaded ${successCount} document${successCount > 1 ? 's' : ''}`, 'success', 'Upload Complete');
        announce(successMsg);
        talkBack(successMsg, true);
        playSound('success');
        state.selectedFiles = [];
        renderFileList();
        document.getElementById('uploadBtn').disabled = true;
        await fetchDocuments();
    }

    if (failCount > 0) {
        const failMsg = `${failCount} file${failCount > 1 ? 's' : ''} failed to upload. Please check the file format and try again.`;
        showToast(`Failed to upload ${failCount} document${failCount > 1 ? 's' : ''}`, 'error', 'Upload Error');
        announce(failMsg);
        talkBack(failMsg, true);
    }
}

// ===================================
// CHAT HANDLING
// ===================================

async function handleSendMessage() {
    const input = document.getElementById('chatInput');
    const question = input.value.trim();

    if (!question) return;

    // Sync state.chatMode from radio button (safety net)
    const checkedRadio = document.querySelector('input[name="chatMode"]:checked');
    if (checkedRadio) {
        state.chatMode = checkedRadio.value;
    }

    // Get doc ID if in single mode, null for all documents
    const docId = (state.chatMode === 'single' && state.selectedDocId) ? state.selectedDocId : null;
    console.log(`[DocPilot] Sending query. Mode: ${state.chatMode}, docId: ${docId || 'ALL DOCUMENTS'}`);

    // Add user message to UI
    addChatMessage('user', question);
    input.value = '';

    // Sync to local state immediately
    const timestamp = new Date().toISOString();
    state.chatHistory.push({ role: 'user', content: question, timestamp, doc_id: docId });

    // Persist to database
    persistChatMessage('user', question, docId);

    // ── Meta-question interception ─────────────────────────────────────────
    // Questions about the workspace itself (listing files, counts, etc.) are
    // answered directly from state.documents — no RAG call, no page citations.
    if (isMetaQuestion(question) && state.chatMode === 'all') {
        const metaAnswer = answerMetaQuestion(question);
        addChatMessage('assistant', metaAnswer);
        const ts2 = new Date().toISOString();
        state.chatHistory.push({ role: 'assistant', content: metaAnswer, timestamp: ts2, doc_id: null });
        persistChatMessage('assistant', metaAnswer, null);
        playSound('success');
        return;
    }
    // ──────────────────────────────────────────────────────────────────────
    const loadingMsg = document.createElement('div');
    loadingMsg.className = 'message assistant loading-message';
    loadingMsg.innerHTML = `
        <div class="message-avatar">
            <i class="fas fa-robot"></i>
        </div>
        <div class="message-content">
            <i class="fas fa-spinner fa-spin"></i> Thinking...
        </div>
    `;
    document.getElementById('chatMessages').appendChild(loadingMsg);

    try {
        const language = document.getElementById('outputLanguage').value;
        talkBack(`Processing your request. Please wait.`, true);
        announce('Processing your request. Please wait.');
        const result = await queryDocuments(question, docId, language);
        loadingMsg.remove();

        const formattedAnswer = formatCitations(result.answer);
        addChatMessage('assistant', formattedAnswer);
        state.lastAssistantAnswer = result.answer; // Store for "repeat" command
        playSound('success');

        // Sync to local state
        const timestamp = new Date().toISOString();
        state.chatHistory.push({ role: 'assistant', content: result.answer, timestamp, doc_id: docId });

        // Persist to database
        persistChatMessage('assistant', result.answer, docId);

        // Speak answer if TTS enabled (speak the raw text, not HTML)
        if (state.ttsEnabled) {
            speak(result.answer, true);
        }
    } catch (error) {
        loadingMsg.remove();
        addChatMessage('assistant', 'Sorry, I encountered an error processing your question. Please try again.');
        showToast('Failed to get answer', 'error');
    }
}

/**
 * Detect if the user is asking a workspace meta-question about the
 * documents themselves (listing, counting) — not about content inside them.
 */
function isMetaQuestion(question) {
    const q = question.toLowerCase().trim();
    const metaPatterns = [
        /list\s+(all\s+)?doc(ument)?s?/,
        /what\s+(doc(ument)?s?|files?|pdf)\s*(are|do|have|is)/,
        /show\s+(me\s+)?(all\s+)?(doc(ument)?s?|files?|pdf)/,
        /how many\s+(doc(ument)?s?|files?|pdf)/,
        /which\s+(doc(ument)?s?|files?|pdf)\s*(do\s+i|are|have)/,
        /\b(doc(ument)?s?|files?)\s+(i\s+)?(have|uploaded|available|in)/,
        /\bmy\s+(doc(ument)?s?|files?|pdf)\b/,
        /available\s+(doc(ument)?s?|files?)/,
        /total\s+(number\s+of\s+)?(doc(ument)?s?|files?)/,
        /\bwhat('s|\s+is)\s+(in\s+)?(my\s+)?(workspace|library|knowledge.?base|kb)\b/,
    ];
    return metaPatterns.some(p => p.test(q));
}

/**
 * Answer a workspace meta-question directly from state.documents.
 * No page-level citations are included — just clean document list info.
 */
function answerMetaQuestion(question) {
    const docs = state.documents;

    if (!docs || docs.length === 0) {
        return "Your workspace is currently **empty**. Upload some PDF documents to get started!";
    }

    const q = question.toLowerCase();

    // Count-type question
    if (/how many/.test(q) || /\btotal\b/.test(q) || /number of/.test(q)) {
        return `You have **${docs.length} document${docs.length !== 1 ? 's' : ''}** in your workspace:\n\n` +
            docs.map((d, i) => `${i + 1}. **${d.filename}** — ${d.page_count || '?'} pages, uploaded ${formatDate(d.uploaded_at)}`).join('\n');
    }

    // Default: full listing with metadata
    const docList = docs.map((d, i) => {
        const indexed = d.indexed_to_kb ? '✅ Indexed' : '⚪ Not indexed';
        return `${i + 1}. **${d.filename}**\n   - Pages: ${d.page_count || 'Unknown'} | Chunks: ${d.chunks_count || 0} | ${indexed}\n   - Uploaded: ${formatDate(d.uploaded_at)}`;
    }).join('\n\n');

    return `Here are all **${docs.length}** document${docs.length !== 1 ? 's' : ''} in your workspace:\n\n${docList}\n\n*To ask questions about a document's content, select it in the chat or switch to Single Document mode.*`;
}

function formatCitations(text) {
    if (!text) return '';

    // Patterns for citations [Source: filename.ext, Page N]
    const citationRegex = /\[(?:Source:\s*)?([^,\]]+?),\s*Page[:\s]+?(\d+)\]/gi;

    return text.replace(citationRegex, (match, filename, page) => {
        const cleanFilename = filename.trim();
        const cleanPage = parseInt(page, 10);
        return `<span class="citation-link" onclick="openPdfAtPage('${cleanFilename}', ${cleanPage})" title="Jump to ${cleanFilename} — Page ${cleanPage}"><i class="fas ${getFileIcon(cleanFilename)}"></i> ${cleanFilename} <span class="citation-page">Pg ${cleanPage}</span></span>`;
    });
}

async function openPdfAtPage(filename, page) {
    // Case-insensitive filename match
    const doc = state.documents.find(d => d.filename.toLowerCase() === filename.toLowerCase());
    if (!doc) {
        const partialDoc = state.documents.find(d => d.filename.toLowerCase().includes(filename.toLowerCase()) || filename.toLowerCase().includes(d.filename.toLowerCase()));
        if (!partialDoc) {
            showToast(`Document "${filename}" not found`, 'error');
            return;
        }
        return openPdfAtPage(partialDoc.filename, page);
    }

    const ext = doc.filename.split('.').pop().toLowerCase();
    const isChatActive = document.getElementById('chatView').classList.contains('active');
    const isMobile = window.innerWidth <= 768;

    if (isChatActive) {
        const chatContainer = document.querySelector('.chat-container');
        const sidePdfFrame = document.getElementById('sidePdfFrame');
        const sideImageViewer = document.getElementById('sideImageViewer');
        const sideTextViewer = document.getElementById('sideTextViewer');

        if (chatContainer) {
            // Reset side viewers
            if (sidePdfFrame) sidePdfFrame.style.display = 'none';
            if (sideImageViewer) sideImageViewer.style.display = 'none';
            if (sideTextViewer) sideTextViewer.style.display = 'none';

            const fileUrl = `${API_BASE}/documents/${doc.doc_id}/view`;
            const sideHeader = document.querySelector('#sidePreview h4');
            if (sideHeader) {
                sideHeader.innerHTML = `<i class="fas ${getFileIcon(doc.filename)}"></i> ${doc.filename}${ext === 'pdf' ? ` — Page ${page}` : ''}`;
            }

            if (ext === 'pdf') {
                sidePdfFrame.style.display = 'block';
                sidePdfFrame.src = `${fileUrl}?t=${Date.now()}#page=${page}`;
            } else if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext)) {
                sideImageViewer.style.display = 'block';
                sideImageViewer.src = fileUrl;
            } else {
                sideTextViewer.style.display = 'block';
                sideTextViewer.innerHTML = '<div class="loading-text"><i class="fas fa-spinner fa-spin"></i> Loading...</div>';
                try {
                    const response = await fetch(`${API_BASE}/documents/${doc.doc_id}/content`);
                    const data = await response.json();
                    sideTextViewer.innerHTML = `<div class="content-header"><h4>Text Preview</h4></div><div class="raw-content">${data.text}</div>`;
                } catch (err) {
                    sideTextViewer.textContent = "Error loading content";
                }
            }

            chatContainer.classList.add('has-preview');
            showToast(`📄 Showing ${doc.filename}`, 'info');
            return;
        }
    }

    // Fallback to modal
    openPdfViewer(doc.doc_id, doc.filename);
}

// ===================================
// EVENT LISTENERS
// ===================================

function initializeEventListeners() {
    // Sidebar drawer logic for all screen sizes
    const sidebar = document.getElementById('sidebar');
    const sidebarOverlay = document.getElementById('mainSidebarOverlay');

    function toggleSidebar() {
        sidebar.classList.toggle('active');
        sidebarOverlay.classList.toggle('active');
    }

    function closeSidebar() {
        sidebar.classList.remove('active');
        sidebarOverlay.classList.remove('active');
    }

    document.getElementById('mobileMenuBtn').addEventListener('click', toggleSidebar);
    if (sidebarOverlay) {
        sidebarOverlay.addEventListener('click', closeSidebar);
    }

    // Logo click to go Home/Dashboard
    document.querySelectorAll('.logo').forEach(logo => {
        logo.style.cursor = 'pointer';
        logo.addEventListener('click', () => {
            switchView('upload');
            closeSidebar();
            talkBack("Returning to main dashboard.");
        });
    });

    // Navigation (modified to close sidebar upon selection)
    document.querySelectorAll('.nav-item').forEach(item => {
        item.addEventListener('click', () => {
            switchView(item.dataset.view);
            closeSidebar();
        });
    });

    // Chat Sidebar Toggle (Drawer)
    const chatSidebar = document.getElementById('chatSidebar');
    const chatSidebarOverlay = document.getElementById('chatSidebarOverlay');

    function openChatSidebar() {
        chatSidebar.classList.add('open');
        chatSidebarOverlay.classList.add('active');
    }

    function closeChatSidebar() {
        chatSidebar.classList.remove('open');
        chatSidebarOverlay.classList.remove('active');
    }

    document.getElementById('toggleChatSidebar').addEventListener('click', () => {
        if (chatSidebar.classList.contains('open')) {
            closeChatSidebar();
        } else {
            openChatSidebar();
        }
    });

    document.getElementById('closeChatSidebar').addEventListener('click', closeChatSidebar);
    chatSidebarOverlay.addEventListener('click', closeChatSidebar);

    // Preview Document Button
    document.getElementById('previewDocBtn').addEventListener('click', () => {
        if (state.selectedDocId) {
            const doc = state.documents.find(d => d.doc_id === state.selectedDocId);
            if (doc) openPdfAtPage(doc.filename, 1);
        }
    });

    const hideSidePreviewBtn = document.getElementById('hideSidePreview');
    if (hideSidePreviewBtn) {
        hideSidePreviewBtn.addEventListener('click', () => {
            const chatContainer = document.querySelector('.chat-container');
            if (chatContainer) chatContainer.classList.remove('has-preview');

            const sidePdfFrame = document.getElementById('sidePdfFrame');
            const sideImageViewer = document.getElementById('sideImageViewer');
            const sideTextViewer = document.getElementById('sideTextViewer');

            if (sidePdfFrame) sidePdfFrame.src = '';
            if (sideImageViewer) sideImageViewer.src = '';
            if (sideTextViewer) sideTextViewer.innerHTML = '';
        });
    }

    // Chat Layout Resizer Logic
    const chatResizer = document.getElementById('chatResizer');
    const chatContainer = document.querySelector('.chat-container');
    let isResizing = false;

    if (chatResizer && chatContainer) {
        chatResizer.addEventListener('mousedown', (e) => {
            isResizing = true;
            chatContainer.classList.add('is-resizing');
            document.body.style.cursor = 'col-resize';
            // Disable pointer events on the iframe during drag to avoid losing mouse capture
            const iframe = document.getElementById('sidePdfFrame');
            if (iframe) iframe.style.pointerEvents = 'none';
        });

        document.addEventListener('mousemove', (e) => {
            if (!isResizing) return;

            // Calculate new flex boundaries based on mouse layout position
            const containerRect = chatContainer.getBoundingClientRect();

            // We ensure it doesn't get too small (e.g., minimum 300px for either side)
            let newChatWidth = e.clientX - containerRect.left;

            // Apply minimum constraints
            if (newChatWidth < 300) newChatWidth = 300;
            if (newChatWidth > containerRect.width - 300) newChatWidth = containerRect.width - 300;

            // Set the CSS variables which control the layout
            chatContainer.style.setProperty('--chat-width', `${newChatWidth}px`);
        });

        document.addEventListener('mouseup', () => {
            if (isResizing) {
                isResizing = false;
                chatContainer.classList.remove('is-resizing');
                document.body.style.cursor = '';
                // Restore iframe pointer events
                const iframe = document.getElementById('sidePdfFrame');
                if (iframe) iframe.style.pointerEvents = 'auto';
            }
        });
    }



    // Dark mode toggle
    document.getElementById('toggleDarkMode').addEventListener('click', () => {
        document.body.classList.toggle('light-theme');
        const icon = document.querySelector('#toggleDarkMode i');
        icon.classList.toggle('fa-moon');
        icon.classList.toggle('fa-sun');
    });

    // TTS quick toggle
    document.getElementById('toggleTTS').addEventListener('click', () => {
        state.ttsEnabled = !state.ttsEnabled;
        const btn = document.getElementById('toggleTTS');
        btn.style.background = state.ttsEnabled ? 'var(--primary-gradient)' : '';
        btn.style.color = state.ttsEnabled ? 'white' : '';

        // Sync with Accessibility Settings checkbox
        const settingsCheckbox = document.getElementById('enableTTS');
        if (settingsCheckbox) settingsCheckbox.checked = state.ttsEnabled;

        showToast(
            state.ttsEnabled ? 'Text-to-Speech enabled' : 'Text-to-Speech disabled',
            'info'
        );
        if (state.ttsEnabled) talkBack("Text-to-Speech enabled.");
    });

    // File upload
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    const browseBtn = document.getElementById('browseFilesBtn');

    if (dropZone && fileInput) {
        dropZone.addEventListener('click', (e) => {
            // Only trigger if not already handled by a clear interactive element inside
            if (e.target !== browseBtn) {
                fileInput.click();
            }
        });

        // Keyboard support for focused dropzone
        dropZone.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInput.click();
            }
        });

        fileInput.addEventListener('change', (e) => {
            handleFileSelect(e.target.files);
        });

        if (browseBtn) {
            browseBtn.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent duplicate trigger from dropZone listener
                fileInput.click();
            });
        }
    }

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('drag-over');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        handleFileSelect(e.dataTransfer.files);
    });

    document.getElementById('uploadBtn').addEventListener('click', handleUpload);

    // URL Ingestion
    const ingestUrlBtn = document.getElementById('ingestUrlBtn');
    if (ingestUrlBtn) {
        ingestUrlBtn.addEventListener('click', handleUrlIngest);
    }

    // Documents
    document.getElementById('refreshDocs').addEventListener('click', () => {
        fetchDocuments().then(renderDocuments);
    });

    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderDocuments(btn.dataset.filter);
        });
    });

    document.querySelectorAll('input[name="chatMode"]').forEach(radio => {
        radio.addEventListener('change', async (e) => {
            state.chatMode = e.target.value;
            const selector = document.getElementById('documentSelector');
            selector.disabled = state.chatMode === 'all';
            if (state.chatMode === 'all') {
                state.selectedDocId = null;
                selector.value = '';
            }
            await updateChatContextDisplay();
            renderChatHistory(); // REFRESH CHAT FOR NEW CONTEXT
            console.log(`[DocPilot] Chat mode changed to: ${state.chatMode}, docId: ${state.selectedDocId}`);
        });
    });

    document.getElementById('documentSelector').addEventListener('change', async (e) => {
        state.selectedDocId = e.target.value || null;
        await updateChatContextDisplay();
        renderChatHistory(); // REFRESH CHAT FOR NEW DOCUMENT
    });

    document.getElementById('hideSidePreview').addEventListener('click', async () => {
        // Responsiveness fix: Do not cancel single document mode! Just hide the preview panel.
        const chatContainer = document.querySelector('.chat-container');
        if (chatContainer) chatContainer.classList.remove('has-preview');

        if (typeof closeSidePreview === 'function') closeSidePreview();
        else {
            const sidePreview = document.getElementById('sidePreview');
            if (sidePreview) sidePreview.style.display = 'none';
        }

        const sidePdfFrame = document.getElementById('sidePdfFrame');
        if (sidePdfFrame) sidePdfFrame.src = '';

        showToast('Side preview closed. Chat remains in single document context.', 'info');
    });
    // Global Keyboard Accessibility Shortcuts
    document.addEventListener('keydown', (e) => {
        // Alt + T: Toggle TTS
        if (e.altKey && e.key.toLowerCase() === 't') {
            e.preventDefault();
            const btn = document.getElementById('toggleTTS');
            if (btn) btn.click();
        }
        // Alt + U: Open File Upload Dialog
        if (e.altKey && e.key.toLowerCase() === 'u') {
            e.preventDefault();
            switchView('upload');
            const fileInput = document.getElementById('fileInput');
            if (fileInput) fileInput.click();
            talkBack("Opening your device file picker.", true);
        }
        // Alt + C: Go to Chat Interface
        if (e.altKey && e.key.toLowerCase() === 'c') {
            e.preventDefault();
            switchView('chat');
            const chatInput = document.getElementById('chatInput');
            if (chatInput) chatInput.focus();
            talkBack("Switched to Chat. Type or speak your question.", true);
        }
    });



    const chatInput = document.getElementById('chatInput');
    chatInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSendMessage();
        }
    });

    chatInput.addEventListener('focus', () => {
        talkBack("Chat input focused. You can type your question here.");
    });

    // Auto-resize textarea
    document.getElementById('chatInput').addEventListener('input', function () {
        this.style.height = 'auto';
        this.style.height = this.scrollHeight + 'px';
    });

    // Suggested questions
    document.querySelectorAll('.suggestion-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.getElementById('chatInput').value = btn.textContent;
        });
    });

    // Global Click to stop TTS
    document.addEventListener('mousedown', (e) => {
        // Stop TTS if user clicks anywhere (useful for interruptions)
        // We exclude interactive elements like buttons and inputs to avoid accidental stops when navigating
        if (speechSynthesis.speaking && !e.target.closest('button, input, select, textarea')) {
            stopTTS();
            console.log('[DocPilot] TTS interrupted by user click.');
        }
    });



    // Accessibility settings
    document.getElementById('enableTTS').addEventListener('change', (e) => {
        state.ttsEnabled = e.target.checked;
        if (state.ttsEnabled) talkBack("Text to speech enabled.");
    });

    document.getElementById('enableMagicMode').addEventListener('change', (e) => {
        state.magicModeEnabled = e.target.checked;
        if (state.magicModeEnabled) {
            if (!magicRecognition) initializeMagicMode();
            try {
                magicRecognition.start();
            } catch (err) {
                console.warn('[DocPilot] Magic recognition already started or failed to start:', err);
            }
            talkBack("Magic Command Mode activated. You can now say Doc Pilot followed by a command.");
            showToast("Magic Command Mode ON", "success");
        } else {
            if (magicRecognition) magicRecognition.stop();
            talkBack("Magic Command Mode disabled.");
            showToast("Magic Command Mode OFF", "info");
        }
    });

    document.getElementById('speechRate').addEventListener('input', (e) => {
        state.ttsRate = parseFloat(e.target.value);
        document.getElementById('speechRateValue').textContent = state.ttsRate.toFixed(1) + 'x';
    });

    document.getElementById('voiceSelect').addEventListener('change', (e) => {
        const voices = speechSynthesis.getVoices();
        const idx = e.target.value;
        if (idx === 'auto') {
            state.ttsVoice = null;
        } else {
            state.ttsVoice = voices[parseInt(idx)] || null;
        }
        // Update speech recognition language to match selected voice
        if (state.ttsVoice && magicRecognition) {
            const lang = state.ttsVoice.lang || 'en-US';
            voiceState.language = lang;
            magicRecognition.lang = lang;
            console.log(`[DocPilot] Voice changed → Recognition language set to: ${lang}`);
        }
    });

    document.getElementById('expandAbbr').addEventListener('change', (e) => {
        state.accessibility.expandAbbr = e.target.checked;
    });

    document.getElementById('simplifySentences').addEventListener('change', (e) => {
        state.accessibility.simplifySentences = e.target.checked;
    });

    document.getElementById('imageDescriptions').addEventListener('change', (e) => {
        state.accessibility.imageDescriptions = e.target.checked;
    });

    document.getElementById('highContrast').addEventListener('change', (e) => {
        state.accessibility.highContrast = e.target.checked;
        document.body.classList.toggle('high-contrast', e.target.checked);
    });

    document.getElementById('fontSize').addEventListener('input', (e) => {
        state.accessibility.fontSize = parseInt(e.target.value);
        document.getElementById('fontSizeValue').textContent = state.accessibility.fontSize + 'px';
        document.documentElement.style.fontSize = state.accessibility.fontSize + 'px';
    });

    document.getElementById('saveAccessibilitySettings').addEventListener('click', () => {
        localStorage.setItem('accessibility', JSON.stringify(state.accessibility));
        showToast('Settings saved successfully', 'success');
    });

    // Auth
    document.getElementById('loginForm').addEventListener('submit', handleLogin);
    document.getElementById('signupForm').addEventListener('submit', handleSignup);
    document.querySelectorAll('.toggle-auth').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            toggleAuthSection(btn.dataset.target);
        });
    });
    document.getElementById('openSettingsBtn').addEventListener('click', (e) => {
        e.preventDefault();
        switchView('accessibility');
        showToast('Account settings combined with accessibility for ease of use.', 'info');
    });

    document.getElementById('openActivityBtn').addEventListener('click', (e) => {
        e.preventDefault();
        const docCount = state.documents.length;
        const msg = `Activity Log: ${docCount} Documents in your workspace. 0 Errors recorded.`;
        showToast(msg, 'success');
        talkBack(`Your workspace contains ${docCount} documents. All systems are operational.`);
    });

    document.getElementById('openHelpBtn').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('guideModal').style.display = 'flex';
        talkBack("Opening Help Guide. This explains how to upload files and chat with the AI.");
    });

    document.querySelector('.logout-btn').addEventListener('click', handleLogout);

    // VOICE MIC TOGGLE
    const micBtn = document.getElementById('toggleMic');
    if (micBtn) {
        micBtn.addEventListener('click', () => {
            if (!recognition) {
                showToast("Voice Recognition not supported on this browser.", "error");
                return;
            }
            if (state.listening) {
                recognition.stop();
                showToast("DocPilot Voice Deactivated", "info");
            } else {
                initAudio();
                try {
                    recognition.start();
                } catch (err) {
                    console.warn('[DocPilot] Recognition already started:', err);
                }
            }
        });
    }

    // ATTACH BUTTON
    const attachBtn = document.getElementById('attachBtn');
    if (attachBtn) {
        attachBtn.addEventListener('click', () => {
            switchView('upload');
            showToast('Switching to Upload View to attach new documents.', 'info');
        });
    }

    // SEND MESSAGE BUTTON
    const sendBtn = document.getElementById('sendMessageBtn');
    if (sendBtn) {
        sendBtn.addEventListener('click', handleSendMessage);
    }

    // Guide Modal
    const guideModal = document.getElementById('guideModal');
    const openGuideBtn = document.getElementById('openGuideBtn');
    const closeGuideBtn = document.getElementById('closeGuideBtn');
    const startExploringBtn = document.getElementById('startExploringBtn');

    if (openGuideBtn) {
        openGuideBtn.addEventListener('click', () => {
            guideModal.style.display = 'flex';
            // Stop the pulse once seen
            const pulse = openGuideBtn.querySelector('.btn-pulse');
            if (pulse) pulse.style.animation = 'none';
        });
    }

    if (closeGuideBtn) {
        closeGuideBtn.addEventListener('click', () => guideModal.style.display = 'none');
    }

    if (startExploringBtn) {
        startExploringBtn.addEventListener('click', () => guideModal.style.display = 'none');
    }

    // PDF Modal closing
    document.getElementById('closePdfModal').addEventListener('click', () => {
        document.getElementById('pdfModal').style.display = 'none';
        document.getElementById('pdfFrame').src = '';
        document.getElementById('imageViewer').src = '';
        document.getElementById('textViewer').innerHTML = '';
        stopTTS();
    });

    // Profile Dropdown Toggle
    const profileBtn = document.getElementById('userProfileBtn');
    const profileDropdown = document.getElementById('profileDropdown');

    if (profileBtn && profileDropdown) {
        profileBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isActive = profileDropdown.classList.toggle('active');
            profileBtn.setAttribute('aria-expanded', isActive);
        });

        // Close dropdown when clicking items
        profileDropdown.querySelectorAll('.dropdown-item').forEach(item => {
            item.addEventListener('click', () => {
                profileDropdown.classList.remove('active');
                profileBtn.setAttribute('aria-expanded', 'false');
            });
        });
    }

    // TTS Demo
    document.getElementById('playTTS').addEventListener('click', () => {
        const text = document.getElementById('ttsTestInput').value;
        if (text) speak(text, false, true);
    });

    document.getElementById('pauseTTS').addEventListener('click', pauseTTS);
    document.getElementById('stopTTS').addEventListener('click', stopTTS);

    // Global click listener to close dropdowns
    window.addEventListener('click', (e) => {
        // Close profile dropdown if clicking outside
        if (profileDropdown && profileBtn && !profileBtn.contains(e.target) && !profileDropdown.contains(e.target)) {
            profileDropdown.classList.remove('active');
            profileBtn.setAttribute('aria-expanded', 'false');
        }

        // Close PDF Modal if clicking backdrop
        const modal = document.getElementById('pdfModal');
        if (e.target === modal) {
            modal.style.display = 'none';
            document.getElementById('pdfFrame').src = '';
            document.getElementById('imageViewer').src = '';
            document.getElementById('textViewer').innerHTML = '';
            stopTTS();
        }

        // Close Guide Modal if clicking backdrop
        const gModal = document.getElementById('guideModal');
        if (e.target === gModal) {
            gModal.style.display = 'none';
        }
    });

    // Accessibility Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
        // Alt + U: Open File Upload
        if (e.altKey && e.key.toLowerCase() === 'u') {
            e.preventDefault();
            switchView('upload');
            const fileInput = document.getElementById('fileInput');
            if (fileInput) {
                fileInput.click();
                talkBack("File picker opened. Select the documents you want to upload.");
            }
        }
        // Alt + H: Speak Help Summary
        if (e.altKey && e.key.toLowerCase() === 'h') {
            e.preventDefault();
            const helpText = "Accessibility Help: Press Alt U to upload files. Press Alt H for this help. Magic Command mode is available by saying Smart ON. Most buttons have audio descriptions on focus.";
            announce(helpText);
            talkBack(helpText);
        }
    });

    // Accessibility Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
        // Alt + U: Open File Upload
        if (e.altKey && e.key.toLowerCase() === 'u') {
            e.preventDefault();
            switchView('upload');
            const fileInput = document.getElementById('fileInput');
            if (fileInput) {
                fileInput.click();
                talkBack("File picker opened. Select the documents you want to upload.");
            }
        }
        // Alt + H: Speak Help Summary
        if (e.altKey && e.key.toLowerCase() === 'h') {
            e.preventDefault();
            const helpText = "Accessibility Help: Press Alt U to upload files. Press Alt H for this help. Magic Command mode is available by saying Doc Pilot. Most buttons have audio descriptions on focus.";
            announce(helpText);
            talkBack(helpText);
        }
    });

    // Greeting Overlay Logic
    const greetingOverlay = document.getElementById('greetingOverlay');
    const enterAppBtn = document.getElementById('enterAppBtn');

    if (enterAppBtn) {
        enterAppBtn.addEventListener('click', () => {
            initAudio();

            // Critical for mobile: speak a tiny silent text to activate the voice engine
            if (window.speechSynthesis) {
                const utterance = new SpeechSynthesisUtterance(' ');
                utterance.volume = 0;
                window.speechSynthesis.speak(utterance);
            }

            playSound('success');
            greetingOverlay.classList.add('fadeOut');

            // Welcome Greeting on Dashboard
            setTimeout(() => {
                const savedUser = localStorage.getItem('docpilot_user');
                if (savedUser) {
                    state.currentUser = JSON.parse(savedUser);
                    updateAuthUI();
                    fetchDocuments().then(renderDocuments).catch(err => console.error("Docs load failed", err));

                    showToast(`Sparking Intelligence... Ready!`, 'success', `Hello, ${state.currentUser.name}`);
                    speak(`Welcome back ${state.currentUser.name}. Your dashboard is synchronized and ready for analysis.`, true, true);
                } else {
                    const authOverlay = document.getElementById('authOverlay');
                    if (authOverlay) authOverlay.classList.add('active');
                    speak("Welcome to DocPilot. Access your documents by signing in or creating a new account.", true, true);
                }
            }, 800);
        });
    }

    // Add subtle click sound to major interactive elements (EventDelegation for dynamic content)
    document.body.addEventListener('click', (e) => {
        const btn = e.target.closest('button, .nav-item, .filter-btn, .mode-card, .action-btn');
        if (btn) {
            playSound('click');
            const label = btn.getAttribute('aria-label') || btn.innerText || btn.title || 'Button';
            if (label && state.ttsEnabled) {
                // Short delay to let sound play first
                setTimeout(() => talkBack(`Clicked ${label.trim()}`), 200);
            }
        }
    });

    document.body.addEventListener('focusin', (e) => {
        if (!state.ttsEnabled) return;
        const target = e.target;
        if (target.matches('button, a, input, select, textarea, [tabindex="0"], .nav-item, .document-card')) {
            let label = target.getAttribute('aria-label') || target.title || target.innerText || target.value || target.placeholder || "Interactive element";
            if (target.tagName.toLowerCase() === 'input' || target.tagName.toLowerCase() === 'textarea') {
                label = "Input field: " + label;
            }
            speak(`Focused: ${label}`.trim(), true, false);
        }
    });

    document.body.addEventListener('mouseover', (e) => {
        if (!state.ttsEnabled) return;
        const btn = e.target.closest('button, a, .nav-item, .mode-card, .document-card');
        if (btn && btn !== document.body) {
            // Only announce if hovering over a new major element to prevent spam
            if (!btn._hasAnnouncedHover) {
                const label = btn.getAttribute('aria-label') || btn.title || btn.innerText || 'Interactive';
                speak(label.trim(), true, false);
                btn._hasAnnouncedHover = true;
                setTimeout(() => { btn._hasAnnouncedHover = false; }, 2000);
            }
        }
    });
}

// ===================================
// SELECTION EXPLANATION FEATURE
// ===================================
let selectionTooltip = null;
let definitionTooltip = null;

function initializeSelectionFeature() {
    // Create tooltip elements if they don't exist
    if (!selectionTooltip) {
        selectionTooltip = document.createElement('div');
        selectionTooltip.className = 'selection-tooltip';
        selectionTooltip.innerHTML = `
            <button class="explain-btn-floating" id="explainWordBtn">
                <i class="fas fa-magic"></i> Explain Word
            </button>
        `;
        document.body.appendChild(selectionTooltip);

        selectionTooltip.querySelector('#explainWordBtn').addEventListener('click', (e) => {
            e.stopPropagation();
            const selectedText = window.getSelection().toString().trim();
            if (selectedText) {
                explainSelectedText(selectedText);
            }
            selectionTooltip.style.display = 'none';
        });
    }

    if (!definitionTooltip) {
        definitionTooltip = document.createElement('div');
        definitionTooltip.className = 'definition-tooltip';
        document.body.appendChild(definitionTooltip);
    }

    // Handle selection end (Desktop & Mobile/iPad)
    const handleSelectionEnd = (e) => {
        // Short delay to allow mobile OS selections (like iOS Safari) to finalize
        setTimeout(() => {
            const selection = window.getSelection();
            const selectedText = selection.toString().trim();

            if (selectedText && selectedText.length > 0 && selectedText.length < 100) {
                const range = selection.getRangeAt(0);
                const rect = range.getBoundingClientRect();

                let clientX = rect.left;
                let clientY = rect.top;

                selectionTooltip.style.left = `${clientX + window.scrollX}px`;
                selectionTooltip.style.top = `${Math.max(10, clientY + window.scrollY - 40)}px`;
                selectionTooltip.style.display = 'block';
            } else {
                // Only hide if we didn't click the tooltip itself
                if (e.target && !selectionTooltip.contains(e.target)) {
                    selectionTooltip.style.display = 'none';
                }
            }
        }, 100);
    };

    document.addEventListener('mouseup', handleSelectionEnd);
    document.addEventListener('touchend', handleSelectionEnd);
    document.addEventListener('keyup', (e) => {
        if (e.shiftKey && e.key.includes('Arrow')) handleSelectionEnd(e);
    });

    // Hide definition on click/touch outside
    const hideDefinition = (e) => {
        if (definitionTooltip && e.target && !definitionTooltip.contains(e.target)) {
            definitionTooltip.style.display = 'none';
            definitionTooltip.classList.remove('active');
            stopTTS();
        }
    };

    document.addEventListener('mousedown', hideDefinition);
    document.addEventListener('touchstart', hideDefinition);
}

async function explainSelectedText(text) {
    try {
        setLoading(true, `Getting explanation for "${text}"...`);
        const response = await fetch(`${API_BASE}/explain`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text })
        });

        if (!response.ok) throw new Error();
        const data = await response.json();

        // Clean AI parsing
        let definition = data.explanation;
        let example = "";

        if (definition.includes('Example:')) {
            const split = definition.split('Example:');
            definition = split[0].replace('Definition:', '').trim();
            example = split[1].trim();
        } else {
            definition = definition.replace('Definition:', '').trim();
        }

        // Clean up markdown artifacts from API response
        const cleanText = (str) => str.replace(/\*\*/g, '').replace(/\*/g, '').trim();
        const cleanedText = cleanText(text);
        let cleanedDef = cleanText(definition);
        const cleanedExample = cleanText(example);

        // Remove the word itself from the start of the definition if the AI included it (e.g., "Depicted - Represented...")
        // Also remove possible dashes or colons after it.
        const escapedText = cleanedText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // Escape regex chars
        const wordPrefixRegex = new RegExp(`^${escapedText}[\\s\\-:]*`, 'i');
        cleanedDef = cleanedDef.replace(wordPrefixRegex, '').trim();
        
        // Capitalize the first letter of the definition
        if (cleanedDef.length > 0) {
            cleanedDef = cleanedDef.charAt(0).toUpperCase() + cleanedDef.slice(1);
        }

        definitionTooltip.innerHTML = `
            <div class="definition-header">
                <div class="word-title-wrap">
                    <span class="word-highlight-badge"><i class="fas fa-highlighter"></i> Highlighted Word</span>
                    <span class="word-title">${cleanedText}</span>
                </div>
                <button class="close-definition" id="closeDefBtn" title="Close">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="definition-body">
                <p class="meaning">${cleanedDef}</p>
                ${cleanedExample ? `<p class="example"><em>Example:</em> ${cleanedExample}</p>` : ''}
            </div>
            <div class="definition-footer">
                <button class="btn-listen" id="speakDefBtn">
                    <i class="fas fa-volume-up"></i> Listen
                </button>
            </div>
        `;

        definitionTooltip.classList.add('active');

        // Position & Show
        const selection = window.getSelection();
        if (selection.rangeCount > 0) {
            const rect = selection.getRangeAt(0).getBoundingClientRect();
            
            // First display it to get its dimensions
            definitionTooltip.style.display = 'flex';
            
            const tipRect = definitionTooltip.getBoundingClientRect();
            const tipWidth = tipRect.width || 340;
            const tipHeight = tipRect.height || 200;

            // definitionTooltip is position: fixed in CSS, so use viewport coords
            let left = rect.left;
            let top = rect.bottom + 12;

            // Keep within bottom viewport boundary
            if (top + tipHeight > window.innerHeight - 20) {
                // Display above instead
                top = rect.top - tipHeight - 12;
            }
            
            // Check top boundary
            if (top < 10) {
                top = 10;
            }

            // Keep within left/right viewport boundaries
            if (left + tipWidth > window.innerWidth - 20) {
                left = window.innerWidth - tipWidth - 20;
            }
            if (left < 10) left = 10;

            definitionTooltip.style.left = `${left}px`;
            definitionTooltip.style.top = `${top}px`;

            // Event Listeners
            definitionTooltip.querySelector('#speakDefBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                speak(`${cleanedText}. ${cleanedDef}. Example: ${cleanedExample}`, true, true);
            });

            definitionTooltip.querySelector('#closeDefBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                definitionTooltip.style.display = 'none';
                definitionTooltip.classList.remove('active');
                stopTTS();
            });

            // Auto-speak if global TTS is enabled
            if (state.ttsEnabled) {
                setTimeout(() => speak(`${cleanedText}. ${cleanedDef}. Example: ${cleanedExample}`, true, false), 300);
            }
        }
    } catch (e) {
        showToast('Explanation service is currently busy.', 'error');
    } finally {
        setLoading(false);
    }
}

// ===================================
// CUSTOM SELECT COMPONENT
// ===================================
function initializeCustomSelect() {
    const container = document.getElementById('languageSelectorContainer');
    const trigger = document.getElementById('languageTrigger');
    const options = document.querySelectorAll('.custom-option');
    const hiddenInput = document.getElementById('outputLanguage');
    const selectedText = document.getElementById('selectedLanguageText');

    if (!container || !trigger) return;

    // Toggle dropdown
    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        container.classList.toggle('open');
    });

    // Handle option selection
    options.forEach(option => {
        option.addEventListener('click', (e) => {
            const value = option.dataset.value;
            hiddenInput.value = value;
            selectedText.textContent = value;
            container.classList.remove('open');

            // Visual feedback
            showToast(`Language set to ${value}`, 'info');
        });
    });

    // Close when clicking outside
    document.addEventListener('click', () => {
        container.classList.remove('open');
    });
}

// ===================================
// INITIALIZATION
// ===================================

// ===================================
// INTELLIGENCE MODE HANDLING
// ===================================

function selectMode(mode) {
    const liteCard = document.getElementById('liteMode');
    const deepCard = document.getElementById('deepMode');
    const autoIndex = document.getElementById('autoIndex');
    const extractImages = document.getElementById('extractImages');

    if (!liteCard || !deepCard) return;

    if (mode === 'lite') {
        liteCard.classList.add('active');
        deepCard.classList.remove('active');
        autoIndex.checked = true;
        extractImages.checked = false;
        showToast('Lite Scan: Fast processing for text-heavy docs.', 'info');
        talkBack('Lite Scan mode activated. Optimized for fast text reading.');
    } else {
        deepCard.classList.add('active');
        liteCard.classList.remove('active');
        autoIndex.checked = true;
        extractImages.checked = true;
        showToast('Deep Brain: Advanced analysis with OCR & Vision activated.', 'success');
        talkBack('Deep Brain mode activated. Full vision and image analysis enabled.');
    }
}

// Global scope expose
window.selectMode = selectMode;

// Start the application when DOM is ready
async function initialize() {
    // Load saved settings
    const savedAccessibility = localStorage.getItem('accessibility');
    if (savedAccessibility) {
        state.accessibility = JSON.parse(savedAccessibility);

        // Apply saved settings
        document.getElementById('expandAbbr').checked = state.accessibility.expandAbbr;
        document.getElementById('simplifySentences').checked = state.accessibility.simplifySentences;
        document.getElementById('imageDescriptions').checked = state.accessibility.imageDescriptions;
        document.getElementById('highContrast').checked = state.accessibility.highContrast;
        document.getElementById('fontSize').value = state.accessibility.fontSize;
        document.getElementById('fontSizeValue').textContent = state.accessibility.fontSize + 'px';

        if (state.accessibility.highContrast) {
            document.body.classList.add('high-contrast');
        }
        document.documentElement.style.fontSize = state.accessibility.fontSize + 'px';
    }

    // Initialize Components
    initAudio();
    initializeTTS();
    initializeVoiceCommands();
    initializeCustomSelect();
    initializeSelectionFeature();
    initializeEventListeners();

    // Set default intelligence mode
    if (document.getElementById('deepMode')) {
        selectMode('deep');
    }

    // Check for existing session
    const savedUser = localStorage.getItem('docpilot_user');
    if (savedUser) {
        state.currentUser = JSON.parse(savedUser);
        updateAuthUI();
        // Load initial data
        await fetchDocuments();
        await fetchChatHistory(); // Load previous chats (render happens via updateChatContextDisplay)

        showToast(`Welcome back, ${state.currentUser.name}!`, 'success');
    } else {
        updateAuthUI(); // Show auth overlay
    }
}

// Start the application when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize);
} else {
    initialize();
}

async function handleUrlIngest() {
    const urlInput = document.getElementById('webUrlInput');
    const url = urlInput ? urlInput.value.trim() : '';

    if (!url) {
        showToast('Please enter a valid URL', 'error');
        return;
    }

    if (!url.startsWith('http')) {
        showToast('URL must start with http:// or https://', 'error');
        return;
    }

    try {
        setLoading(true, `Syncing knowledge from ${url}...`);

        const response = await fetch(`${API_BASE}/ingest-url`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url: url,
                user_email: state.currentUser ? state.currentUser.email : '',
                tags: 'web,autosync',
                indexed_to_kb: true
            })
        });

        if (response.ok) {
            const result = await response.json();
            showToast('Knowledge Link synchronized!', 'success', result.filename);

            // Clear input
            if (urlInput) urlInput.value = '';

            // Refresh documents list
            await fetchDocuments();
            renderDocuments();
            updateStats();

            talkBack("Web article added successfully to your workspace.");
        } else {
            const error = await response.json();
            showToast(`Sync failed: ${error.detail || 'Unknown error'}`, 'error');
        }
    } catch (error) {
        console.error('URL ingest error:', error);
        showToast('Could not reach server for URL sync', 'error');
    } finally {
        setLoading(false);
    }
}

// Inject Native Screen Reader Greeting on App Load
document.addEventListener('DOMContentLoaded', () => {
    // Hidden greeting for Screen Readers (NVDA/VoiceOver)
    const a11yGreeting = document.createElement('div');
    a11yGreeting.className = 'sr-only';
    a11yGreeting.setAttribute('aria-live', 'assertive');
    document.body.prepend(a11yGreeting);

    // Announce 1 second after load to ensure OS Screen Reader is ready
    setTimeout(() => {
        a11yGreeting.textContent = "Welcome to DocPilot. A smart workspace . Press Alt and T together anytime to enable the built-in voice assistant. Press Alt and U to open the file selection dialog. Press Alt and C to go to chat.";
    }, 1500);
});

// ===================================
// 💡 DOCPILOT HOVER TOOLTIP SYSTEM
// ===================================

const TOOLTIP_REGISTRY = [
    {
        id: 'uploadNav',
        title: '📂 Upload Documents',
        desc: 'Drag & drop PDFs, Word files, images, or code to index them into your knowledge base.',
        commands: ['DocPilot upload', 'DocPilot open file']
    },
    {
        id: 'documentsNav',
        title: '📚 My Documents',
        desc: 'View, filter, preview, or delete your uploaded files. Click any card to open it in chat.',
        commands: ['DocPilot my documents', 'DocPilot choose document', 'DocPilot open resume']
    },
    {
        id: 'chatNav',
        title: '💬 Chat Assistant',
        desc: 'Ask questions across all docs or focus on one. AI answers with source citations.',
        commands: ['DocPilot ask question', 'DocPilot summarize', 'DocPilot send question']
    },
    {
        id: 'accessibilityNav',
        title: '♿ Accessibility Settings',
        desc: 'Enable TTS, Magic Voice Commands, adjust rate, contrast, and font size.',
        commands: ['DocPilot settings', 'DocPilot speak slower', 'DocPilot speak faster']
    },
    {
        id: 'dropZone',
        title: '📁 Drop Zone',
        desc: 'Drag files here or click "choose documents". Supports PDF, DOCX, PPTX, TXT, images and code files.',
        commands: ['DocPilot open file', 'DocPilot browse']
    },
    {
        id: 'browseFilesBtn',
        title: '🗂️ Browse Files',
        desc: 'Opens your system file picker to select one or multiple documents for upload.',
        commands: ['DocPilot open file']
    },
    {
        id: 'uploadBtn',
        title: '🚀 Upload Documents',
        desc: 'Start uploading selected files to your knowledge base. Files are indexed for AI chat.',
        commands: ['DocPilot upload now', 'DocPilot start upload']
    },
    {
        id: 'ingestUrlBtn',
        title: '🔗 Knowledge Link',
        desc: 'Paste any article or documentation URL to instantly sync it as a knowledge source.',
        commands: []
    },
    {
        id: 'refreshDocs',
        title: '🔄 Refresh Library',
        desc: 'Reload your document library from the server to see newly uploaded files.',
        commands: ['DocPilot my documents']
    },
    {
        id: 'toggleMic',
        title: '🎙️ Voice Input',
        desc: 'Click to dictate your question by voice. The text will appear in the chat box automatically.',
        commands: ['DocPilot ask question']
    },
    {
        id: 'sendMessageBtn',
        title: '📨 Send Message',
        desc: 'Submit your question to the AI assistant. Press Enter to send via keyboard.',
        commands: ['DocPilot send question', 'DocPilot send now']
    },
    {
        id: 'toggleChatSidebar',
        title: '📋 Document Context',
        desc: 'Open the sidebar to switch between chatting across all documents or just one specific file.',
        commands: ['DocPilot choose document']
    },
    {
        id: 'previewDocBtn',
        title: '👁️ Preview Document',
        desc: 'Open a side-by-side preview of the selected document while chatting.',
        commands: []
    },
    {
        id: 'enableTTS',
        title: '🔊 Text-to-Speech',
        desc: 'DocPilot will read AI responses aloud. Default voice is Google Hindi for clarity.',
        commands: ['DocPilot speak slower', 'DocPilot speak faster', 'DocPilot stop']
    },
    {
        id: 'enableMagicMode',
        title: '🧙 Magic Command Mode',
        desc: 'Hands-free voice control! Say "DocPilot" + any command to navigate.',
        commands: ['DocPilot choose document', 'DocPilot ask question', 'DocPilot stop', 'DocPilot help']
    },
    {
        id: 'speechRate',
        title: '⏱️ Speech Rate',
        desc: 'Adjust how fast DocPilot speaks. 1.0× is default. Drag left to slow down, right to speed up.',
        commands: ['DocPilot speak slower', 'DocPilot speak faster']
    },
    {
        id: 'voiceSelect',
        title: '🗣️ Voice Engine',
        desc: 'Choose your preferred TTS voice. Google Hindi (hi-IN) gives the best quality on Chrome.',
        commands: []
    },
    {
        id: 'playTTS',
        title: '▶️ Play TTS',
        desc: 'Test the text-to-speech engine with the typed text in the test box above.',
        commands: []
    },
    {
        id: 'openGuideBtn',
        title: '💡 How to Use DocPilot',
        desc: 'Open the step-by-step guide to learn all features including voice commands and chat modes.',
        commands: ['DocPilot help']
    },
    {
        id: 'toggleTTS',
        title: '🔊 Quick TTS Toggle',
        desc: 'Quickly enable or disable text-to-speech from anywhere in the app.',
        commands: ['DocPilot stop']
    },
    {
        id: 'liteMode',
        title: '⚡ Lite Scan Mode',
        desc: 'Fast text extraction — best for digital (non-scanned) PDFs and documents.',
        commands: []
    },
    {
        id: 'deepMode',
        title: '🧠 Deep Brain Mode',
        desc: 'Full OCR + image analysis. Use this for scanned PDFs, photos of documents, or charts.',
        commands: []
    }
];

function initSmartTooltips() {
    // Create single shared tooltip element
    const tooltip = document.createElement('div');
    tooltip.className = 'docpilot-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    tooltip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(tooltip);

    let showTimer = null;
    let hideTimer = null;

    function buildTooltipHTML(entry) {
        const cmdsHTML = entry.commands && entry.commands.length > 0
            ? `<div class="docpilot-tooltip-commands-section">
                 <div class="docpilot-tooltip-cmds-label">🎙️ Magic Commands</div>
                 ${entry.commands.map(c => `<span class="docpilot-tooltip-cmd">"${c}"</span>`).join('')}
               </div>`
            : '';
        return `
            <div class="docpilot-tooltip-title">${entry.title}</div>
            <div class="docpilot-tooltip-desc">${entry.desc}</div>
            ${cmdsHTML}
        `;
    }

    function positionTooltip(el) {
        const rect = el.getBoundingClientRect();
        const tipH = tooltip.offsetHeight || 160;
        const tipW = tooltip.offsetWidth || 260;
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;

        let top, left;

        if (spaceBelow >= tipH + 12 || spaceBelow > spaceAbove) {
            // Show below
            top = rect.bottom + 10;
            tooltip.classList.remove('arrow-top');
        } else {
            // Show above
            top = rect.top - tipH - 10;
            tooltip.classList.add('arrow-top');
        }

        left = rect.left;
        // Keep within viewport
        if (left + tipW > window.innerWidth - 12) {
            left = window.innerWidth - tipW - 12;
        }
        if (left < 8) left = 8;

        tooltip.style.top = top + 'px';
        tooltip.style.left = left + 'px';
    }

    function showTooltip(el, entry) {
        clearTimeout(hideTimer);
        showTimer = setTimeout(() => {
            tooltip.innerHTML = buildTooltipHTML(entry);
            tooltip.style.opacity = '0';
            tooltip.style.display = 'block';
            // Position after painting
            requestAnimationFrame(() => {
                positionTooltip(el);
                tooltip.classList.add('visible');
            });
        }, 500); // 500ms delay before showing
    }

    function hideTooltip() {
        clearTimeout(showTimer);
        tooltip.classList.remove('visible');
        hideTimer = setTimeout(() => {
            tooltip.style.display = 'none';
        }, 200);
    }

    // Register all elements
    TOOLTIP_REGISTRY.forEach(entry => {
        const el = document.getElementById(entry.id);
        if (!el) return;

        el.addEventListener('mouseenter', () => showTooltip(el, entry));
        el.addEventListener('mouseleave', hideTooltip);
        el.addEventListener('focus', () => showTooltip(el, entry));
        el.addEventListener('blur', hideTooltip);
        el.addEventListener('click', hideTooltip);
    });

    // Hide on scroll
    window.addEventListener('scroll', hideTooltip, { passive: true });
}
