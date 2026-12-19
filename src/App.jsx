import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUp,
  Bell,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Square,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from './api.js';

const SESSIONS_KEY = 'lumina-sessions-v1';
const ATTACHMENTS_KEY = 'lumina-attachments-v1';
const MEMORIES_KEY = 'lumina-memories-v1';
const PERSONALIZATION_KEY = 'lumina-personalization-v1';
const THEME_KEY = 'lumina-theme-v1';

const uid = (prefix = 'id') => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const demoSessions = [
  {
    id: 'session-welcome',
    title: 'New chat',
    type: 'chat',
    createdAt: Date.now() - 1000 * 60 * 2,
    updatedAt: Date.now() - 1000 * 60 * 2,
    messages: [],
    pending: false,
    notification: false,
  },
  {
    id: 'session-python',
    title: 'Python API helper',
    type: 'coding',
    createdAt: Date.now() - 1000 * 60 * 42,
    updatedAt: Date.now() - 1000 * 60 * 18,
    messages: [
      {
        id: 'python-user-1',
        role: 'user',
        content: 'Can you help me write a small Python helper for my API?',
        createdAt: Date.now() - 1000 * 60 * 42,
      },
      {
        id: 'python-assistant-1',
        role: 'assistant',
        content:
          'Absolutely. Here is a small FastAPI example you can start with:\n```python\nfrom fastapi import FastAPI\n\napp = FastAPI()\n\n@app.get("/health")\ndef health():\n    return {"status": "ok"}\n```\nI also added a starter workspace for this session.',
        createdAt: Date.now() - 1000 * 60 * 18,
      },
    ],
    pending: false,
    notification: false,
    workspace: {
      files: [
        {
          name: 'main.py',
          content: 'from fastapi import FastAPI\n\napp = FastAPI()\n\n@app.get("/health")\ndef health():\n    return {"status": "ok"}',
        },
        {
          name: 'requirements.txt',
          content: 'fastapi>=0.110.0\nuvicorn>=0.29.0',
        },
        {
          name: 'README.md',
          content: '# Python API helper\n\nA starter FastAPI workspace for this chat session.',
        },
      ],
    },
  },
  {
    id: 'session-landing',
    title: 'Landing page copy',
    type: 'chat',
    createdAt: Date.now() - 1000 * 60 * 60 * 5,
    updatedAt: Date.now() - 1000 * 60 * 60 * 2,
    messages: [
      {
        id: 'landing-user-1',
        role: 'user',
        content: 'Give me a short headline for a developer-focused AI workspace.',
        createdAt: Date.now() - 1000 * 60 * 60 * 5,
      },
      {
        id: 'landing-assistant-1',
        role: 'assistant',
        content: 'Build together. Ship faster. Your ideas, your workspace, your flow.',
        createdAt: Date.now() - 1000 * 60 * 60 * 2,
      },
    ],
    pending: false,
    notification: false,
  },
  {
    id: 'session-image',
    title: 'Product image brief',
    type: 'chat',
    createdAt: Date.now() - 1000 * 60 * 60 * 26,
    updatedAt: Date.now() - 1000 * 60 * 60 * 26,
    messages: [
      {
        id: 'image-user-1',
        role: 'user',
        content: 'I need a calm, modern product image for a landing page.',
        createdAt: Date.now() - 1000 * 60 * 60 * 26,
      },
      {
        id: 'image-assistant-1',
        role: 'assistant',
        content: 'Try a soft violet background, a centered product shot, and generous whitespace. Switch the model selector to FLUX.2 Klein for image generation.',
        createdAt: Date.now() - 1000 * 60 * 60 * 26,
      },
    ],
    pending: false,
    notification: false,
  },
];

const demoAttachments = [
  {
    id: 'attachment-demo-notes',
    name: 'project-notes.txt',
    size: 1840,
    type: 'text/plain',
    text: 'Project notes: build a calm, focused AI workspace with clear sessions and useful context.',
    createdAt: Date.now() - 1000 * 60 * 30,
    sessionId: 'session-welcome',
  },
  {
    id: 'attachment-demo-image',
    name: 'dashboard-mockup.svg',
    size: 18420,
    type: 'image/svg+xml',
    dataUrl: '/demo-image.svg',
    createdAt: Date.now() - 1000 * 60 * 60 * 3,
    sessionId: 'session-landing',
  },
];

function readStored(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(timestamp) {
  // Local demo timestamps are milliseconds; the SQLite API stores Unix seconds.
  const date = new Date(timestamp < 1000000000000 ? timestamp * 1000 : timestamp);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function makeTitle(text, fallback = 'New chat') {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length >  fortyTwo() ? `${clean.slice(0, fortyTwo())}…` : clean;
}

// Keeping the title limit in one place makes the local title generator easy to replace
// with a backend-generated title later.
function fortyTwo() {
  return 42;
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function isTextFile(file) {
  return (
    file.type.startsWith('text/') ||
    /\.(txt|md|json|csv|py|js|jsx|ts|tsx|html|css|yaml|yml|xml|sql|sh)$/i.test(file.name)
  );
}

function fileKind(file) {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type === 'application/json' || /\.json$/i.test(file.name)) return 'json';
  if (/\.pdf$/i.test(file.name)) return 'pdf';
  if (/\.(docx?|xlsx?|pptx?)$/i.test(file.name)) return 'office';
  if (/\.(zip|tar|gz)$/i.test(file.name)) return 'archive';
  return 'text';
}

function demoResponse(text, model) {
  if (model === 'flux') {
    return {
      content: '',
      image: true,
    };
  }

  if (/python|code|function|fastapi|react|javascript/i.test(text)) {
    return {
      content:
        'Here is a small example you can adapt:\n```python\ndef add(a, b):\n    """Return the sum of two numbers."""\n    return a + b\n\nprint(add(5, 10))\n```\nThis is a simulated response from the local preview. Connect your VPS backend for a live model response.',
    };
  }

  if (/hello|hi\b|hey/i.test(text)) {
    return {
      content:
        'Hello! This is the Lumina local preview. Ask me to write code, plan a project, or describe an image. Live model responses will come from your VPS backend once it is connected.',
    };
  }

  return {
    content: `You said: “${text}”\n\nThis is a simulated response from the local GUI preview. Connect your VPS backend to send this conversation to your selected model.`,
  };
}

function MessageContent({ content, onCopy }) {
  const parts = content.split('```');
  return (
    <div className="message-content">
      {parts.map((part, index) => {
        if (index % 2 === 1) {
          const lines = part.split('\n');
          const language = lines[0]?.trim() || 'code';
          const code = lines.slice(1).join('\n');
          return (
            <div className="code-block" key={`${index}-${part.slice(0, 12)}`}>
              <div className="code-block-header">
                <span>{language}</span>
                <button
                  type="button"
                  className="copy-button"
                  onClick={() => onCopy(code)}
                  aria-label="Copy code"
                >
                  <Copy size={14} /> Copy
                </button>
              </div>
              <pre>
                <code>{code}</code>
              </pre>
            </div>
          );
        }
        return part ? <div className="message-text" key={`${index}-${part.slice(0, 12)}`}>{part}</div> : null;
      })}
    </div>
  );
}

function ModelPicker({ model, onChange, open, onToggle }) {
  const models = [
    {
      id: 'qwen',
      name: 'Qwen3.5',
      description: 'Chat · code · vision',
      icon: Sparkles,
    },
    {
      id: 'flux',
      name: 'FLUX.2 Klein',
      description: 'Image generation',
      icon: ImageIcon,
    },
  ];
  const selected = models.find((item) => item.id === model) || models[0];
  const SelectedIcon = selected.icon;

  return (
    <div className="model-picker">
      <button
        type="button"
        className={`model-picker-trigger ${open ? 'open' : ''}`}
        onClick={onToggle}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <SelectedIcon size={16} />
        <span>{selected.name}</span>
        <ChevronDown size={14} className={open ? 'rotate' : ''} />
      </button>
      {open && (
        <div className="model-menu" role="listbox">
          <div className="model-menu-label">Choose a model</div>
          {models.map((item) => {
            const Icon = item.icon;
            return (
              <button
                type="button"
                role="option"
                aria-selected={model === item.id}
                className={`model-option ${model === item.id ? 'selected' : ''}`}
                key={item.id}
                onClick={() => {
                  onChange(item.id);
                  onToggle(false);
                }}
              >
                <span className="model-option-icon"><Icon size={17} /></span>
                <span className="model-option-copy">
                  <strong>{item.name}</strong>
                  <small>{item.description}</small>
                </span>
                {model === item.id && <Check size={16} className="model-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MessageBubble({ message, attachments, onCopy }) {
  const isUser = message.role === 'user';
  const messageAttachments = (message.attachments || [])
    .map((id) => attachments.find((attachment) => attachment.id === id))
    .filter(Boolean);

  return (
    <div className={`message-row ${isUser ? 'user-message' : 'assistant-message'}`}>
      <div className={`message-avatar ${isUser ? 'user-avatar' : 'assistant-avatar'}`}>
        {isUser ? <span>You</span> : <Sparkles size={17} />}
      </div>
      <div className="message-body">
        <div className="message-author">
          <strong>{isUser ? 'You' : 'Lumina'}</strong>
          <span>{formatTime(message.createdAt)}</span>
        </div>
        <div className={`message-bubble ${isUser ? 'user-bubble' : 'assistant-bubble'}`}>
          {message.content && <MessageContent content={message.content} onCopy={onCopy} />}
          {message.image && (message.imageUrl ? (
            <div className="generated-image-preview">
              <img src={message.imageUrl} alt="Generated with FLUX.2" />
              <p>Generated on your VPS and saved to persistent storage.</p>
            </div>
          ) : (
            <div className="generated-image-preview">
              <div className="generated-image-art">
                <ImageIcon size={30} />
                <span>Demo image preview</span>
              </div>
              <p>Connect the FLUX.2 image API to generate real images.</p>
            </div>
          ))}
          {messageAttachments.length > 0 && (
            <div className="message-attachments">
              {messageAttachments.map((attachment) => (
                <div className="message-attachment" key={attachment.id}>
                  {attachment.dataUrl?.startsWith('data:image') || attachment.type.startsWith('image/') ? (
                    <img src={attachment.dataUrl} alt={attachment.name} />
                  ) : (
                    <span className="attachment-file-icon">
                      {fileKind(attachment) === 'image' ? <FileImage size={17} /> : <FileText size={17} />}
                    </span>
                  )}
                  <span>{attachment.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyChat({ onSuggestion, onCoding, onAttach }) {
  return (
    <div className="empty-chat">
      <div className="empty-orb"><Sparkles size={28} /></div>
      <p className="eyebrow">Your workspace</p>
      <h2>What would you like to work on?</h2>
      <p className="empty-description">Start a conversation, build something with code, or describe an image.</p>
      <div className="suggestion-grid">
        <button type="button" className="suggestion-card" onClick={() => onSuggestion('Write a Python function that adds two numbers, with an example.')}>
          <span className="suggestion-icon purple"><Code2 size={19} /></span>
          <span><strong>Write some code</strong><small>Build a Python helper</small></span>
          <ArrowUp size={16} className="suggestion-arrow" />
        </button>
        <button type="button" className="suggestion-card" onClick={onAttach}>
          <span className="suggestion-icon cyan"><FileImage size={19} /></span>
          <span><strong>Analyze a file</strong><small>Add an image or document</small></span>
          <ArrowUp size={16} className="suggestion-arrow" />
        </button>
        <button type="button" className="suggestion-card" onClick={onCoding}>
          <span className="suggestion-icon orange"><FolderOpen size={19} /></span>
          <span><strong>Start coding</strong><small>Open an isolated workspace</small></span>
          <ArrowUp size={16} className="suggestion-arrow" />
        </button>
      </div>
    </div>
  );
}

function AttachmentLibrary({ attachments, sessions, onDelete, onAdd, liveMode }) {
  const [query, setQuery] = useState('');
  const filtered = attachments.filter((attachment) =>
    attachment.name.toLowerCase().includes(query.toLowerCase()),
  );
  const totalSize = attachments.reduce((total, attachment) => total + (attachment.size || 0), 0);

  return (
    <div className="library-view">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h2>Saved attachments</h2>
          <p>Files shared in your chats, kept together for easy access.</p>
        </div>
        <button type="button" className="primary-button" onClick={onAdd}>
          <Plus size={17} /> Add files
        </button>
      </div>
      <div className="storage-card">
        <div className="storage-card-top">
          <span><HardDrive size={17} /> {liveMode ? 'VPS persistent storage' : 'Local preview storage'}</span>
          <strong>{formatBytes(totalSize)}</strong>
        </div>
        <div className="storage-track"><div style={{ width: `${Math.min(100, Math.max(4, totalSize / 10240))}%` }} /></div>
        <p>Deleting a file also removes its related extracted memory.</p>
      </div>
      <div className="library-toolbar">
        <div className="library-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search files…" /></div>
        <span>{filtered.length} {filtered.length === 1 ? 'file' : 'files'}</span>
      </div>
      {filtered.length > 0 ? (
        <div className="attachment-grid">
          {filtered.map((attachment) => {
            const session = sessions.find((item) => item.id === attachment.sessionId);
            const kind = fileKind(attachment);
            return (
              <article className="attachment-card" key={attachment.id}>
                <div className="attachment-preview">
                  {attachment.dataUrl && attachment.type.startsWith('image/') ? (
                    <img src={attachment.dataUrl} alt={attachment.name} />
                  ) : (
                    <span className={`large-file-icon ${kind}`}>
                      {kind === 'image' ? <FileImage size={25} /> : kind === 'office' ? <FileText size={25} /> : kind === 'archive' ? <Archive size={25} /> : <FileCode2 size={25} />}
                    </span>
                  )}
                  <button type="button" className="delete-file-button" onClick={() => onDelete(attachment)} aria-label={`Delete ${attachment.name}`}><Trash2 size={16} /></button>
                </div>
                <div className="attachment-card-body">
                  <strong title={attachment.name}>{attachment.name}</strong>
                  <span>{formatBytes(attachment.size)} · {attachment.needsExtraction ? 'Extraction needed' : kind.toUpperCase()}</span>
                  <small>{session ? `Shared in “${session.title}”` : 'Saved attachment'}</small>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="library-empty">
          <span><Paperclip size={25} /></span>
          <h3>{query ? 'No matching files' : 'No saved attachments yet'}</h3>
          <p>{query ? 'Try a different search.' : 'Add a file from any chat to see it here.'}</p>
          {!query && <button type="button" className="primary-button" onClick={onAdd}><Upload size={16} /> Upload a file</button>}
        </div>
      )}
    </div>
  );
}

function Workspace({ session, onUpdateFile, onAddFile, liveMode, onRunTask }) {
  const files = session.workspace?.files || [];
  const [selectedName, setSelectedName] = useState(files[0]?.name || '');
  const [runState, setRunState] = useState('idle');
  const [runOutput, setRunOutput] = useState('');
  const runTimerRef = useRef(null);

  useEffect(() => {
    setSelectedName(files[0]?.name || '');
    setRunState('idle');
    setRunOutput('');
    if (runTimerRef.current) window.clearTimeout(runTimerRef.current);
    runTimerRef.current = null;
  }, [session.id]);

  useEffect(() => () => {
    if (runTimerRef.current) window.clearTimeout(runTimerRef.current);
  }, []);

  const selected = files.find((file) => file.name === selectedName) || files[0];

  async function runDemoTask() {
    if (runState === 'running') return;
    setRunState('running');
    setRunOutput('');
    if (liveMode && onRunTask) {
      try {
        const result = await onRunTask(selected?.name);
        setRunOutput(result.output || 'Task completed without output.');
      } catch (error) {
        setRunOutput(error.message);
      } finally {
        setRunState('done');
      }
      return;
    }
    runTimerRef.current = window.setTimeout(() => {
      setRunState('done');
      setRunOutput(`Demo run finished for ${selected?.name || 'workspace'}.\n\nNo code was executed in this browser preview. Connect a VPS execution worker for real task runs.`);
      runTimerRef.current = null;
    }, 900);
  }

  return (
    <div className="workspace-view">
      <aside className="workspace-file-panel">
        <div className="workspace-panel-heading"><span>Workspace files</span><button type="button" onClick={onAddFile} aria-label="Add workspace file"><Plus size={16} /></button></div>
        <p>Isolated to this chat session.</p>
        <div className="workspace-file-list">
          {files.map((file) => (
            <button type="button" key={file.name} className={selected?.name === file.name ? 'active' : ''} onClick={() => setSelectedName(file.name)}>
              <FileCode2 size={16} /><span>{file.name}</span>
            </button>
          ))}
        </div>
        <div className="workspace-note"><ShieldCheck size={16} /><span>{liveMode ? 'Files are stored with this session on the VPS.' : 'Files stay with this session in the local preview.'}</span></div>
      </aside>
      <section className="workspace-editor-panel">
        {selected ? (
          <>
            <div className="editor-header">
              <div><FileCode2 size={17} /><strong>{selected.name}</strong></div>
              <div className="editor-actions">
                <span className="editor-saved"><Check size={14} /> {liveMode ? 'Saved to VPS' : 'Saved locally'}</span>
                <button type="button" className={`run-button ${runState}`} onClick={runDemoTask} disabled={runState === 'running'}>
                  {runState === 'running' ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                  {runState === 'running' ? 'Running…' : liveMode ? 'Run task' : 'Run demo'}
                </button>
              </div>
            </div>
            <textarea
              className="code-editor"
              value={selected.content}
              spellCheck="false"
              onChange={(event) => onUpdateFile(selected.name, event.target.value)}
              aria-label={`Edit ${selected.name}`}
            />
            {runState !== 'idle' && (
              <div className="run-output" aria-live="polite">
                <div className="run-output-header">
                  <span><Terminal size={14} /> {liveMode ? 'Task output' : 'Demo output'}</span>
                  <button type="button" onClick={() => { setRunState('idle'); setRunOutput(''); }} aria-label="Close demo output"><X size={14} /></button>
                </div>
                <pre>{runState === 'running' ? (liveMode ? 'Starting task…' : 'Starting demo task…') : runOutput}</pre>
              </div>
            )}
          </>
        ) : (
          <div className="workspace-empty"><FolderOpen size={28} /><h3>No files yet</h3><button type="button" className="primary-button" onClick={onAddFile}><Plus size={16} /> Add a file</button></div>
        )}
      </section>
    </div>
  );
}

function SettingsModal({ open, onClose, personalization, onPersonalizationChange, memories, onAddMemory, onDeleteMemory, theme, onThemeChange, liveMode, backendChecked, onLogout }) {
  const [newMemory, setNewMemory] = useState('');
  if (!open) return null;

  const addMemory = () => {
    if (!newMemory.trim()) return;
    onAddMemory(newMemory.trim());
    setNewMemory('');
  };

  return (
    <div className="modal-overlay" onMouseDown={onClose}>
      <section className="modal settings-modal" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-header">
          <div><p className="eyebrow">Preferences</p><h2 id="settings-title">Settings</h2></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings"><X size={19} /></button>
        </div>
        <div className="appearance-section">
          <div className="appearance-heading"><strong>Appearance</strong><span>Follow your device or choose a theme.</span></div>
          <div className="theme-options" role="group" aria-label="Color theme">
            {[
              { id: 'light', label: 'Light', icon: Sun },
              { id: 'dark', label: 'Dark', icon: Moon },
              { id: 'system', label: 'System', icon: Monitor },
            ].map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                className={`theme-option ${theme === id ? 'selected' : ''}`}
                onClick={() => onThemeChange(id)}
                aria-pressed={theme === id}
              >
                <Icon size={17} />
                <span>{label}</span>
                {theme === id && <Check size={14} className="theme-check" />}
              </button>
            ))}
          </div>
        </div>
        <div className="setting-row">
          <div><strong>Opt-in shared memory</strong><p>Save selected facts and preferences for use in new chats.</p></div>
          <button type="button" className={`toggle ${personalization ? 'on' : ''}`} onClick={() => onPersonalizationChange(!personalization)} aria-label="Toggle shared memory" aria-pressed={personalization}><span /></button>
        </div>
        <div className="privacy-note"><ShieldCheck size={18} /><p><strong>No automatic learning, sharing, or fine-tuning.</strong> Only facts and preferences you explicitly add are stored for later retrieval. Actual training is a separate, explicit step; your VPS backend should enforce the same controls.</p></div>
        <div className="memory-section-heading"><h3>Saved memory</h3><span>{memories.length} items</span></div>
        <div className="memory-list">
          {memories.length > 0 ? memories.map((memory) => (
            <div className="memory-item" key={memory.id}>
              <Brain size={16} />
              <span>{memory.text}</span>
              <button type="button" onClick={() => onDeleteMemory(memory.id)} aria-label="Delete memory"><Trash2 size={15} /></button>
            </div>
          )) : <div className="memory-empty">No saved memory yet. Add a fact or preference below.</div>}
        </div>
        <div className="add-memory-row">
          <input value={newMemory} onChange={(event) => setNewMemory(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && personalization) addMemory(); }} placeholder={personalization ? 'Add a fact or preference…' : 'Turn on shared memory to add facts'} disabled={!personalization} />
          <button type="button" className="primary-button" onClick={addMemory} disabled={!personalization || !newMemory.trim()}><Plus size={16} /> Add</button>
        </div>
        <div className="connection-card">
          <div><span className={`connection-status-dot ${liveMode ? 'connected' : ''}`} /><strong>VPS backend</strong><span className="connection-badge">{liveMode ? 'Connected' : backendChecked ? 'Not connected' : 'Checking…'}</span></div>
          <p>{liveMode ? 'Live API connected. Ollama and image-provider keys stay on the VPS.' : 'This is a local GUI preview. Live responses require your VPS backend and authenticated connection.'}</p>
          {liveMode && <button type="button" className="secondary-button" onClick={onLogout}>Sign out</button>}
        </div>
        <div className="modal-footer"><button type="button" className="secondary-button" onClick={onClose}>Done</button></div>
      </section>
    </div>
  );
}

function LoginScreen({ onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!password || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await apiRequest('/auth/login', { method: 'POST', body: { password }, authEvent: false });
      await onLogin();
    } catch (loginError) {
      setError(loginError.message || 'Could not sign in');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <section className="login-card" aria-labelledby="login-title">
        <span className="brand-mark"><Sparkles size={22} /></span>
        <p className="eyebrow">Private workspace</p>
        <h1 id="login-title">Sign in to Lumina</h1>
        <p>Enter the VPS password to access chats, files, memories, and coding workspaces.</p>
        <form onSubmit={submit}>
          <label htmlFor="vps-password">VPS password</label>
          <input
            id="vps-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            autoFocus
            required
          />
          {error && <div className="login-error" role="alert">{error}</div>}
          <button type="submit" className="primary-button" disabled={!password || submitting}>
            {submitting ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <small>Your password is sent only to this Lumina server. The session cookie is HTTP-only.</small>
      </section>
    </div>
  );
}

export default function App() {
  const [sessions, setSessions] = useState(() => readStored(SESSIONS_KEY, demoSessions));
  const [activeSessionId, setActiveSessionId] = useState(() => {
    const stored = readStored('lumina-active-session-v1', demoSessions[0].id);
    return sessions.some((session) => session.id === stored) ? stored : sessions[0]?.id || demoSessions[0].id;
  });
  const [attachments, setAttachments] = useState(() => readStored(ATTACHMENTS_KEY, demoAttachments));
  const [memories, setMemories] = useState(() => readStored(MEMORIES_KEY, []));
  const [personalization, setPersonalization] = useState(() => readStored(PERSONALIZATION_KEY, false));
  const [theme, setTheme] = useState(() => {
    const storedTheme = readStored(THEME_KEY, 'system');
    return ['light', 'dark', 'system'].includes(storedTheme) ? storedTheme : 'system';
  });
  const [collapsed, setCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [view, setView] = useState('chat');
  const [activeTab, setActiveTab] = useState('chat');
  const [search, setSearch] = useState('');
  const [input, setInput] = useState('');
  const [draftAttachments, setDraftAttachments] = useState([]);
  const [model, setModel] = useState('qwen');
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [toast, setToast] = useState(null);
  const [liveMode, setLiveMode] = useState(false);
  const [backendChecked, setBackendChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const fileInputRef = useRef(null);
  const messagesEndRef = useRef(null);
  const activeSessionIdRef = useRef(activeSessionId);
  const timersRef = useRef(new Map());
  const toastTimerRef = useRef(null);
  const liveModeRef = useRef(false);
  const workspaceDirtyRef = useRef(new Set());
  const workspaceSaveTimersRef = useRef(new Map());
  const workspaceRevisionsRef = useRef(new Map());

  const activeSession = sessions.find((session) => session.id === activeSessionId) || sessions[0];
  const activeSessionRef = useRef(activeSession);
  const viewRef = useRef(view);
  activeSessionIdRef.current = activeSessionId;
  activeSessionRef.current = activeSession;
  viewRef.current = view;
  liveModeRef.current = liveMode;

  useEffect(() => {
    let cancelled = false;
    async function connectBackend() {
      try {
        await apiRequest('/health');
        const data = await apiRequest('/bootstrap');
        if (cancelled) return;
        setSessions(data.sessions);
        setAttachments(data.attachments);
        setMemories(data.memories);
        setPersonalization(data.personalization);
        setActiveSessionId(data.activeSessionId || data.sessions[0]?.id);
        setLiveMode(true);
      } catch (error) {
        if (error.status === 401) {
          setAuthRequired(true);
          setLiveMode(false);
        }
        // The Vite preview has no backend; keep the local demo available.
      } finally {
        if (!cancelled) setBackendChecked(true);
      }
    }
    connectBackend();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      setAuthRequired(true);
      setLiveMode(false);
      setSessions(demoSessions);
      setAttachments(demoAttachments);
      setMemories([]);
      setPersonalization(false);
    };
    window.addEventListener('lumina:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('lumina:unauthorized', handleUnauthorized);
  }, []);

  useEffect(() => {
    if (!liveMode) return undefined;
    let cancelled = false;
    const refresh = async () => {
      try {
        const data = await apiRequest('/bootstrap');
        if (cancelled) return;
        setSessions((previous) => data.sessions.map((serverSession) => {
          const prefix = `${serverSession.id}:`;
          const hasLocalEdits = Array.from(workspaceDirtyRef.current).some((key) => key.startsWith(prefix));
          if (!hasLocalEdits) return serverSession;
          return previous.find((session) => session.id === serverSession.id) || serverSession;
        }));
        setAttachments(data.attachments);
        setMemories(data.memories);
        setPersonalization(data.personalization);
      } catch {
        // Keep the last known state during a temporary network interruption.
      }
    };
    const interval = window.setInterval(refresh, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [liveMode]);

  useEffect(() => {
    if (!liveMode) writeStored(SESSIONS_KEY, sessions);
  }, [sessions, liveMode]);
  useEffect(() => {
    if (!liveMode && !writeStored(ATTACHMENTS_KEY, attachments)) {
      showToast('Local storage is full. Delete an attachment to free space.');
    }
  }, [attachments, liveMode]);
  useEffect(() => {
    if (!liveMode) writeStored(MEMORIES_KEY, memories);
  }, [memories, liveMode]);
  useEffect(() => {
    if (!liveMode) writeStored(PERSONALIZATION_KEY, personalization);
  }, [personalization, liveMode]);
  useEffect(() => {
    writeStored(THEME_KEY, theme);
  }, [theme]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const resolvedTheme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolvedTheme;
      document.documentElement.style.colorScheme = resolvedTheme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolvedTheme === 'dark' ? '#0b1120' : '#111827');
    };
    applyTheme();
    if (theme !== 'system') return undefined;
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [theme]);
  useEffect(() => {
    if (!liveMode) writeStored('lumina-active-session-v1', activeSessionId);
  }, [activeSessionId, liveMode]);
  useEffect(() => {
    if (!activeSession && sessions[0]) setActiveSessionId(sessions[0].id);
  }, [activeSession, sessions]);
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeSession?.messages.length, activeSession?.pending, activeSessionId, activeTab, view]);
  useEffect(() => {
    const handleKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        createSession('chat');
      }
      if (event.key === 'Escape') {
        setSettingsOpen(false);
        setDeleteTarget(null);
        setModelMenuOpen(false);
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
  useEffect(() => () => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  function showToast(message) {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }

  async function completeLogin() {
    const data = await apiRequest('/bootstrap');
    setSessions(data.sessions);
    setAttachments(data.attachments);
    setMemories(data.memories);
    setPersonalization(data.personalization);
    setActiveSessionId(data.activeSessionId || data.sessions[0]?.id);
    setBackendChecked(true);
    setLiveMode(true);
    setAuthRequired(false);
  }

  async function logout() {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear the local view even if the network is unavailable.
    }
    setAuthRequired(true);
    setLiveMode(false);
    setSessions(demoSessions);
    setAttachments(demoAttachments);
    setMemories([]);
    setPersonalization(false);
  }

  async function createSession(type = 'chat') {
    let session;
    if (liveModeRef.current) {
      try {
        session = await apiRequest('/sessions', { method: 'POST', body: { type } });
      } catch (error) {
        showToast(error.message);
        return;
      }
      setSessions((previous) => [session, ...previous.filter((item) => item.id !== session.id)]);
    } else {
      const id = uid('session');
      const now = Date.now();
      session = {
        id,
        title: type === 'coding' ? 'New coding workspace' : 'New chat',
        type,
        createdAt: now,
        updatedAt: now,
        messages: [],
        pending: false,
        notification: false,
        workspace: type === 'coding' ? {
          files: [
            { name: 'main.py', content: '# Start building in this workspace\n\ndef main():\n    print("Hello from your new workspace")\n\nif __name__ == "__main__":\n    main()' },
            { name: 'README.md', content: `# ${type === 'coding' ? 'Coding workspace' : 'Chat'}\n\nFiles in this workspace belong to this session.` },
          ],
        } : undefined,
      };
      setSessions((previous) => [session, ...previous]);
    }
    setActiveSessionId(session.id);
    setView('chat');
    setActiveTab('chat');
    setInput('');
    setDraftAttachments([]);
    setMobileSidebarOpen(false);
  }

  function selectSession(id) {
    if (liveModeRef.current) {
      apiRequest(`/sessions/${id}/read`, { method: 'POST' }).catch(() => {});
    }
    setActiveSessionId(id);
    setView('chat');
    setActiveTab('chat');
    setMobileSidebarOpen(false);
    setDraftAttachments([]);
    setSessions((previous) => previous.map((session) => session.id === id ? { ...session, notification: false } : session));
  }

  async function deleteSession(id) {
    if (sessions.length === 1) {
      showToast('Keep at least one chat session open.');
      return;
    }
    if (!window.confirm('Delete this chat session and its local workspace?')) return;
    if (liveModeRef.current) {
      try {
        await apiRequest(`/sessions/${id}`, { method: 'DELETE' });
      } catch (error) {
        showToast(error.message);
        return;
      }
    } else {
      const timer = timersRef.current.get(id);
      if (timer) window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    const remaining = sessions.filter((session) => session.id !== id);
    setSessions(remaining);
    if (activeSessionId === id) setActiveSessionId(remaining[0]?.id);
    showToast('Chat session deleted');
  }

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  async function handleFiles(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    const targetSessionId = activeSessionIdRef.current;

    if (liveModeRef.current) {
      const formData = new FormData();
      formData.append('sessionId', targetSessionId);
      files.forEach((file) => formData.append('files', file));
      try {
        const uploaded = await apiRequest('/attachments', { method: 'POST', formData });
        setAttachments((previous) => [...uploaded, ...previous]);
        if (view === 'chat') setDraftAttachments((previous) => [...previous, ...uploaded]);
        showToast(`${uploaded.length} ${uploaded.length === 1 ? 'file' : 'files'} added to saved attachments`);
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    let newAttachments;
    try {
      newAttachments = await Promise.all(files.map(async (file) => {
      const attachment = {
        id: uid('attachment'),
        name: file.name,
        size: file.size,
        type: file.type || 'application/octet-stream',
        createdAt: Date.now(),
        sessionId: targetSessionId,
      };
      if (file.type.startsWith('image/')) {
        attachment.dataUrl = await readAsDataURL(file);
      } else if (isTextFile(file)) {
        attachment.text = await file.text();
      } else {
        attachment.needsExtraction = true;
      }
      return attachment;
      }));
    } catch {
      showToast('Could not read one or more files');
      return;
    }

    setAttachments((previous) => [...newAttachments, ...previous]);
    if (view === 'chat') setDraftAttachments((previous) => [...previous, ...newAttachments]);
    showToast(`${newAttachments.length} ${newAttachments.length === 1 ? 'file' : 'files'} added to saved attachments`);
  }

  function removeDraftAttachment(id) {
    setDraftAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
  }

  async function confirmDeleteAttachment() {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    if (liveModeRef.current) {
      try {
        await apiRequest(`/attachments/${id}`, { method: 'DELETE' });
      } catch (error) {
        showToast(error.message);
        return;
      }
    }
    setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
    setDraftAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
    setMemories((previous) => previous.filter((memory) => memory.attachmentId !== id));
    setDeleteTarget(null);
    showToast('Attachment and related memory deleted');
  }

  async function addMemory(text) {
    if (!personalization) {
      showToast('Turn on opt-in shared memory first');
      return;
    }
    if (liveModeRef.current) {
      try {
        const memory = await apiRequest('/memories', { method: 'POST', body: { text } });
        setMemories((previous) => [memory, ...previous]);
        showToast('Memory saved for later chats');
      } catch (error) {
        showToast(error.message);
      }
      return;
    }
    setMemories((previous) => [{ id: uid('memory'), text, createdAt: Date.now() }, ...previous]);
    showToast('Memory saved for later chats');
  }

  async function deleteMemory(id) {
    if (liveModeRef.current) {
      try {
        await apiRequest(`/memories/${id}`, { method: 'DELETE' });
      } catch (error) {
        showToast(error.message);
        return;
      }
    }
    setMemories((previous) => previous.filter((memory) => memory.id !== id));
    showToast('Memory deleted');
  }

  async function changePersonalization(enabled) {
    if (liveModeRef.current) {
      try {
        await apiRequest('/settings', { method: 'PATCH', body: { personalization: enabled } });
      } catch (error) {
        showToast(error.message);
        return;
      }
    }
    setPersonalization(enabled);
    showToast(enabled ? 'Opt-in shared memory enabled' : 'Shared memory turned off');
  }

  function copyText(text) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast('Copied to clipboard')).catch(() => showToast('Could not copy code'));
    } else {
      showToast('Copy is not available in this browser');
    }
  }

  async function sendMessage() {
    const text = input.trim();
    if ((!text && draftAttachments.length === 0) || !activeSession || activeSession.pending) return;
    const sessionId = activeSession.id;
    if (liveModeRef.current) {
      const previousInput = input;
      const previousDraft = draftAttachments;
      setInput('');
      setDraftAttachments([]);
      try {
        const updated = await apiRequest(`/sessions/${sessionId}/messages`, {
          method: 'POST',
          body: {
            content: text,
            attachmentIds: previousDraft.map((attachment) => attachment.id),
            model,
          },
        });
        setSessions((previous) => previous.map((session) => session.id === sessionId ? updated : session));
      } catch (error) {
        setInput(previousInput);
        setDraftAttachments(previousDraft);
        showToast(error.message);
      }
      return;
    }
    const now = Date.now();
    const userMessage = {
      id: uid('message'),
      role: 'user',
      content: text || `Shared ${draftAttachments.length} ${draftAttachments.length === 1 ? 'attachment' : 'attachments'}.`,
      attachments: draftAttachments.map((attachment) => attachment.id),
      createdAt: now,
    };
    const isFirstMessage = activeSession.messages.length === 0;
    const title = isFirstMessage ? makeTitle(text || draftAttachments[0]?.name, activeSession.title) : activeSession.title;

    setSessions((previous) => previous.map((session) => session.id === sessionId ? {
      ...session,
      title,
      messages: [...session.messages, userMessage],
      pending: true,
      notification: false,
      updatedAt: now,
    } : session));
    setInput('');
    setDraftAttachments([]);

    const response = demoResponse(text || `I received ${draftAttachments.length} attachment(s).`, model);
    const timer = window.setTimeout(() => {
      const isActive = activeSessionIdRef.current === sessionId && viewRef.current === 'chat';
      setSessions((previous) => previous.map((session) => session.id === sessionId ? {
        ...session,
        pending: false,
        notification: !isActive,
        updatedAt: Date.now(),
        messages: [...session.messages, {
          id: uid('message'),
          role: 'assistant',
          content: response.content,
          image: response.image,
          createdAt: Date.now(),
        }],
      } : session));
      timersRef.current.delete(sessionId);
      if (!isActive) showToast(`“${title}” finished in the background`);
    }, 1700 + Math.random() * 900);
    timersRef.current.set(sessionId, timer);
  }

  async function stopResponse() {
    if (!activeSession?.pending) return;
    if (liveModeRef.current) {
      try {
        const updated = await apiRequest(`/sessions/${activeSession.id}/stop`, { method: 'POST' });
        setSessions((previous) => previous.map((session) => session.id === activeSession.id ? updated : session));
      } catch (error) {
        showToast(error.message);
      }
      return;
    }
    const timer = timersRef.current.get(activeSession.id);
    if (timer) window.clearTimeout(timer);
    timersRef.current.delete(activeSession.id);
    setSessions((previous) => previous.map((session) => session.id === activeSession.id ? {
      ...session,
      pending: false,
      messages: [...session.messages, { id: uid('message'), role: 'assistant', content: 'Response stopped.', createdAt: Date.now() }],
    } : session));
  }

  function updateWorkspaceFile(fileName, content) {
    const session = activeSessionRef.current;
    if (!session || session.type !== 'coding') return;
    const sessionId = session.id;
    if (liveModeRef.current) {
      const editKey = `${sessionId}:${fileName}`;
      workspaceDirtyRef.current.add(editKey);
      const revision = (workspaceRevisionsRef.current.get(editKey) || 0) + 1;
      workspaceRevisionsRef.current.set(editKey, revision);
      const previousTimer = workspaceSaveTimersRef.current.get(editKey);
      if (previousTimer) window.clearTimeout(previousTimer);
      const timer = window.setTimeout(async () => {
        try {
          await apiRequest(`/sessions/${sessionId}/workspace/files/${encodeURIComponent(fileName)}`, {
            method: 'PATCH',
            body: { content },
          });
          if (workspaceRevisionsRef.current.get(editKey) === revision) {
            workspaceDirtyRef.current.delete(editKey);
          }
        } catch (error) {
          workspaceDirtyRef.current.delete(editKey);
          showToast(error.message);
        } finally {
          workspaceSaveTimersRef.current.delete(editKey);
        }
      }, 350);
      workspaceSaveTimersRef.current.set(editKey, timer);
    }
    setSessions((previous) => previous.map((item) => item.id === sessionId ? {
      ...item,
      workspace: {
        ...item.workspace,
        files: item.workspace.files.map((file) => file.name === fileName ? { ...file, content } : file),
      },
    } : item));
  }

  async function addWorkspaceFile() {
    if (!activeSession || activeSession.type !== 'coding') return;
    if (liveModeRef.current) {
      try {
        const updated = await apiRequest(`/sessions/${activeSession.id}/workspace/files`, {
          method: 'POST',
          body: {},
        });
        const sessionId = activeSession.id;
        setSessions((previous) => previous.map((session) => {
          if (session.id !== sessionId) return session;
          const prefix = `${sessionId}:`;
          const hasLocalEdits = Array.from(workspaceDirtyRef.current).some((key) => key.startsWith(prefix));
          if (!hasLocalEdits) return updated;
          const localNames = new Set(session.workspace.files.map((file) => file.name));
          const addedFiles = updated.workspace.files.filter((file) => !localNames.has(file.name));
          return { ...session, workspace: { files: [...session.workspace.files, ...addedFiles] } };
        }));
        showToast('Workspace file added');
      } catch (error) {
        showToast(error.message);
      }
      return;
    }
    const number = (activeSession.workspace?.files.length || 0) + 1;
    const name = `untitled-${number}.txt`;
    setSessions((previous) => previous.map((session) => session.id === activeSession.id ? {
      ...session,
      workspace: {
        ...session.workspace,
        files: [...(session.workspace?.files || []), { name, content: '' }],
      },
    } : session));
    showToast(`${name} added to workspace`);
  }

  async function runWorkspaceTask(fileName) {
    const session = activeSessionRef.current;
    if (!session || session.type !== 'coding') throw new Error('Open a coding workspace first');
    if (!liveModeRef.current) {
      return { output: 'Demo run finished. Connect the VPS backend for real Python execution.' };
    }
    const selectedFile = session.workspace?.files.find((file) => file.name === fileName);
    if (selectedFile) {
      const editKey = `${session.id}:${fileName}`;
      const pendingTimer = workspaceSaveTimersRef.current.get(editKey);
      if (pendingTimer) window.clearTimeout(pendingTimer);
      workspaceSaveTimersRef.current.delete(editKey);
      workspaceRevisionsRef.current.set(editKey, (workspaceRevisionsRef.current.get(editKey) || 0) + 1);
      workspaceDirtyRef.current.delete(editKey);
      await apiRequest(`/sessions/${session.id}/workspace/files/${encodeURIComponent(fileName)}`, {
        method: 'PATCH',
        body: { content: selectedFile.content },
      });
    }
    return apiRequest(`/sessions/${session.id}/workspace/run`, {
      method: 'POST',
      body: { fileName },
    });
  }

  const filteredSessions = useMemo(() => sessions.filter((session) => {
    const lastMessage = session.messages[session.messages.length - 1]?.content || '';
    return `${session.title} ${lastMessage}`.toLowerCase().includes(search.toLowerCase());
  }), [sessions, search]);

  const totalAttachmentSize = attachments.reduce((total, attachment) => total + (attachment.size || 0), 0);

  if (authRequired) return <LoginScreen onLogin={completeLogin} />;

  return (
    <div className="app-shell">
      {mobileSidebarOpen && <button type="button" className="sidebar-scrim" onClick={() => setMobileSidebarOpen(false)} aria-label="Close sidebar" />}
      <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileSidebarOpen ? 'mobile-open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand"><span className="brand-mark"><Sparkles size={19} /></span>{!collapsed && <span>Lumina</span>}</div>
          <button type="button" className="icon-button sidebar-collapse" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>
        <button type="button" className="new-chat-button" onClick={() => createSession('chat')}><Plus size={18} />{!collapsed && <><span>New chat</span><kbd>⌘ K</kbd></>}</button>
        {!collapsed && <button type="button" className="new-workspace-button" onClick={() => createSession('coding')}><Code2 size={16} /> New coding workspace</button>}
        <nav className="sidebar-nav">
          <button type="button" className={view === 'chat' ? 'active' : ''} onClick={() => { setView('chat'); setMobileSidebarOpen(false); }}><MessageSquare size={18} />{!collapsed && <span>Chats</span>}</button>
          <button type="button" className={view === 'files' ? 'active' : ''} onClick={() => { setView('files'); setMobileSidebarOpen(false); }}><Paperclip size={18} />{!collapsed && <><span>Saved files</span><span className="nav-count">{attachments.length}</span></>}</button>
        </nav>
        {!collapsed && <div className="sidebar-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search chats…" /></div>}
        <div className="session-section-label">{!collapsed && <><span>Recent</span><span>{sessions.length}</span></>}</div>
        <div className="session-list">
          {filteredSessions.map((session) => {
            const lastMessage = session.messages[session.messages.length - 1];
            const preview = session.pending ? 'Thinking…' : lastMessage?.content || (session.type === 'coding' ? 'Coding workspace' : 'No messages yet');
            return (
              <div
                key={session.id}
                role="button"
                tabIndex={0}
                className={`session-item ${activeSession?.id === session.id && view === 'chat' ? 'active' : ''}`}
                onClick={() => selectSession(session.id)}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') selectSession(session.id); }}
                title={session.title}
              >
                <span className="session-item-icon">{session.type === 'coding' ? <Code2 size={16} /> : <MessageSquare size={16} />}</span>
                <span className="session-item-copy">
                  <span className="session-item-title">{session.title}{session.notification && <span className="notification-dot" title="Background task finished" />}{session.pending && <Loader2 size={12} className="spin" />}</span>
                  <span className="session-item-preview">{preview}</span>
                </span>
                <span className="session-item-time">{formatTime(session.updatedAt)}</span>
                <button type="button" className="session-delete" onClick={(event) => { event.stopPropagation(); deleteSession(session.id); }} aria-label={`Delete ${session.title}`}><Trash2 size={14} /></button>
              </div>
            );
          })}
          {filteredSessions.length === 0 && !collapsed && <div className="no-sessions">No chats found</div>}
        </div>
        <div className="sidebar-footer">
          <button type="button" className="memory-button" onClick={() => setSettingsOpen(true)}><Brain size={17} />{!collapsed && <><span>Memory & privacy</span><ShieldCheck size={15} /></>}</button>
          <div className="user-card"><span className="user-avatar-large">U</span>{!collapsed && <><span className="user-card-copy"><strong>Your workspace</strong><small>{liveMode ? 'VPS connected' : 'Local demo'}</small></span><MoreHorizontal size={17} /></>}</div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <button type="button" className="icon-button mobile-menu-button" onClick={() => setMobileSidebarOpen(true)} aria-label="Open sidebar"><Menu size={20} /></button>
          <div className="session-heading">
            <div className="session-title-row"><h1>{view === 'files' ? 'Saved attachments' : activeSession?.title || 'Lumina'}</h1>{activeSession?.type === 'coding' && view === 'chat' && <span className="workspace-badge"><Code2 size={13} /> Coding</span>}</div>
            <div className="session-meta"><span className={`status-dot ${activeSession?.pending ? 'thinking' : ''}`} />{view === 'files' ? `${attachments.length} files · ${formatBytes(totalAttachmentSize)}` : activeSession?.pending ? 'Thinking…' : activeSession?.type === 'coding' ? 'Coding workspace' : 'Chat session'}</div>
          </div>
          <div className="topbar-actions">
            {activeSession?.type === 'coding' && view === 'chat' && <div className="tab-switch"><button type="button" className={activeTab === 'chat' ? 'active' : ''} onClick={() => setActiveTab('chat')}><MessageSquare size={15} /> Chat</button><button type="button" className={activeTab === 'workspace' ? 'active' : ''} onClick={() => setActiveTab('workspace')}><FolderOpen size={15} /> Workspace</button></div>}
            <button type="button" className="icon-button" onClick={() => setSettingsOpen(true)} aria-label="Open settings"><Settings size={19} /></button>
          </div>
        </header>
        <div className={`demo-banner ${liveMode ? 'live-banner' : ''}`}><span className="demo-banner-dot" /><strong>{liveMode ? 'VPS connected' : 'Local preview'}</strong><span>{liveMode ? 'Live API connected. Model and provider credentials remain on the VPS.' : 'Responses are simulated. Connect your VPS backend for live model output.'}</span><button type="button" onClick={() => setSettingsOpen(true)}>Connection settings</button></div>

        {view === 'files' ? (
          <AttachmentLibrary attachments={attachments} sessions={sessions} onDelete={setDeleteTarget} onAdd={openFilePicker} liveMode={liveMode} />
        ) : activeSession?.type === 'coding' && activeTab === 'workspace' ? (
          <Workspace
            session={activeSession}
            onUpdateFile={updateWorkspaceFile}
            onAddFile={addWorkspaceFile}
            liveMode={liveMode}
            onRunTask={runWorkspaceTask}
          />
        ) : (
          <section className="chat-view">
            <div className="messages-scroll">
              <div className="messages-container">
                {activeSession?.messages.length === 0 ? (
                  <EmptyChat
                    onSuggestion={setInput}
                    onCoding={() => createSession('coding')}
                    onAttach={openFilePicker}
                  />
                ) : (
                  activeSession?.messages.map((message) => <MessageBubble key={message.id} message={message} attachments={attachments} onCopy={copyText} />)
                )}
                {activeSession?.pending && <div className="message-row assistant-message"><div className="message-avatar assistant-avatar"><Sparkles size={17} /></div><div className="message-body"><div className="message-author"><strong>Lumina</strong></div><div className="typing-bubble"><span /><span /><span /><em>{model === 'flux' ? 'Generating image…' : 'Thinking…'}</em></div></div></div>}
                <div ref={messagesEndRef} />
              </div>
            </div>
            <div className="composer-area">
              {draftAttachments.length > 0 && <div className="draft-attachments">{draftAttachments.map((attachment) => <div className="draft-attachment" key={attachment.id}>{attachment.type.startsWith('image/') && attachment.dataUrl ? <img src={attachment.dataUrl} alt="" /> : <FileText size={15} />}<span>{attachment.name}</span><button type="button" onClick={() => removeDraftAttachment(attachment.id)} aria-label={`Remove ${attachment.name}`}><X size={13} /></button></div>)}</div>}
              <div className="composer-box">
                <textarea
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); sendMessage(); } }}
                  placeholder={model === 'flux' ? 'Describe the image you want to create…' : 'Message Lumina…'}
                  rows={2}
                  aria-label="Message"
                />
                <div className="composer-toolbar">
                  <div className="composer-tools">
                    <button type="button" className="tool-button" onClick={openFilePicker}><Paperclip size={17} /><span>Attach</span></button>
                    {activeSession?.type === 'coding' && <button type="button" className="tool-button workspace-tool" onClick={() => setActiveTab('workspace')}><FolderOpen size={16} /><span>Workspace</span></button>}
                    <span className="attachment-hint">Images & documents</span>
                  </div>
                  <div className="composer-actions">
                    <ModelPicker model={model} onChange={setModel} open={modelMenuOpen} onToggle={(value) => setModelMenuOpen(typeof value === 'boolean' ? value : !modelMenuOpen)} />
                    {activeSession?.pending ? <button type="button" className="send-button stop-button" onClick={stopResponse} aria-label="Stop response"><Square size={15} fill="currentColor" /></button> : <button type="button" className="send-button" onClick={sendMessage} disabled={!input.trim() && draftAttachments.length === 0} aria-label="Send message"><ArrowUp size={19} /></button>}
                  </div>
                </div>
              </div>
              <div className="composer-hint"><ShieldCheck size={13} /><span>Opt-in memory · No automatic learning</span><span>·</span><span>Enter to send</span></div>
            </div>
          </section>
        )}
      </main>

        <SettingsModal
          liveMode={liveMode}
          backendChecked={backendChecked}
          onLogout={logout}
          open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        personalization={personalization}
        onPersonalizationChange={changePersonalization}
        memories={memories}
        onAddMemory={addMemory}
        onDeleteMemory={deleteMemory}
        theme={theme}
        onThemeChange={(nextTheme) => {
          setTheme(nextTheme);
          showToast(`Theme set to ${nextTheme}`);
        }}
      />

      {deleteTarget && <div className="modal-overlay" onMouseDown={() => setDeleteTarget(null)}><section className="modal confirm-modal" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true"><span className="danger-icon"><Trash2 size={22} /></span><h2>Delete attachment?</h2><p><strong>{deleteTarget.name}</strong> and any related extracted memory will be removed from this preview.</p><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setDeleteTarget(null)}>Cancel</button><button type="button" className="danger-button" onClick={confirmDeleteAttachment}><Trash2 size={16} /> Delete</button></div></section></div>}

      {toast && <div className="toast"><CheckCircle2 size={17} /><span>{toast}</span><button type="button" onClick={() => setToast(null)}><X size={14} /></button></div>}
      <input ref={fileInputRef} type="file" multiple hidden onChange={handleFiles} accept="image/*,.txt,.md,.json,.csv,.pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.py,.js,.jsx,.ts,.tsx,.html,.css,.yaml,.yml,.zip" />
      <div className="sr-only" aria-live="polite">{toast}</div>
      <span className="storage-indicator" title={`${attachments.length} saved attachments · ${formatBytes(totalAttachmentSize)}`}><HardDrive size={13} />{attachments.length}</span>
      <Bell className="sr-only" />
      <Send className="sr-only" />
    </div>
  );
}
