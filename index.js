import 'dotenv/config';
import express from 'express';
import TelegramBot from 'node-telegram-bot-api';
import { ReminderService } from './reminder.js';
import { createMeetFromArgs, parseJamToTime, createMeetFromJam } from './meet-service.js';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const {
  TELEGRAM_BOT_TOKEN,
  OPENCODE_API_URL = 'http://127.0.0.1:4096',
  OPENCODE_SERVER_PASSWORD,
} = process.env;

const reminderService = new ReminderService();

const REMINDER_PROMPT = readFileSync(join(__dirname, 'REMINDER_PROMPT.md'), 'utf-8');

if (!TELEGRAM_BOT_TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN is required');
  process.exit(1);
}

const userSessions = new Map();
const CHAT_ID_FILE = join(__dirname, '.chatId');

function loadChatId() {
  if (existsSync(CHAT_ID_FILE)) {
    try {
      return parseInt(readFileSync(CHAT_ID_FILE, 'utf-8').trim(), 10);
    } catch {
      return null;
    }
  }
  return null;
}

let abahChatId = loadChatId();
let bot = null;

function saveChatId(chatId) {
  try {
    writeFileSync(CHAT_ID_FILE, chatId.toString(), 'utf-8');
  } catch (error) {
    console.error('[Bridge] Failed to save chatId:', error.message);
  }
}

async function opencodeRequest(endpoint, options = {}) {
  const url = `${OPENCODE_API_URL}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
  };
  
  if (OPENCODE_SERVER_PASSWORD) {
    const credentials = Buffer.from(`opencode:${OPENCODE_SERVER_PASSWORD}`).toString('base64');
    headers['Authorization'] = `Basic ${credentials}`;
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      ...headers,
      ...options.headers,
    },
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`OpenCode API error: ${response.status} ${text}`);
  }

  return response.json();
}

async function getOrCreateSession(telegramUserId) {
  if (userSessions.has(telegramUserId)) {
    return userSessions.get(telegramUserId);
  }

  const session = await opencodeRequest('/session', {
    method: 'POST',
    body: JSON.stringify({ title: `Telegram User ${telegramUserId}` }),
  });

  userSessions.set(telegramUserId, session.id);
  console.log(`Created new session ${session.id} for user ${telegramUserId}`);
  return session.id;
}

async function sendMessageToOpenCode(sessionId, text) {
  const fullText = `${REMINDER_PROMPT}\n\n---\n\nUser message: ${text}`;
  const response = await opencodeRequest(`/session/${sessionId}/message`, {
    method: 'POST',
    body: JSON.stringify({
      parts: [{ type: 'text', text: fullText }],
    }),
  });

  return response;
}

function extractTextFromParts(parts) {
  if (!parts || !Array.isArray(parts)) return '';
  
  return parts
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .join('\n');
}

function detectReminderIntent(text) {
  const lower = text.toLowerCase();
  
  if (lower.includes('ingetin') || lower.includes('remind me') || lower.includes('jangan lupa')) {
    return { needsParse: true, raw: text };
  }
  return null;
}

async function handleReminderFromText(text) {
  const intent = detectReminderIntent(text);
  if (!intent) return null;
  
  let message = null;
  let timeStr = null;
  const lower = text.toLowerCase();
  
  const patterns = [
    // "remind me to X in Y minutes"
    { regex: /remind\s+me\s+(?:to\s+)?(.+?)\s+in\s+(\d+)\s*(?:minutes?|menit)/i, msgIdx: 1, timeFn: (m) => `in ${m[2]} minutes` },
    // "remind me to X at HH:MM"
    { regex: /remind\s+me\s+(?:to\s+)?(.+?)\s+at\s+(\d{1,2}):?(\d{2})/i, msgIdx: 1, timeFn: (m) => `at ${m[2]}:${m[3]}` },
    // "remind me to X" (default 30 min)
    { regex: /remind\s+me\s+(?:to\s+)?(.+)/i, msgIdx: 1 },
    
    // "ingetin X dalam Y menit" - message first
    { regex: /ingetin\s+(.+?)\s+dalam\s+(\d+)\s*(?:menit|minutes?)/i, msgIdx: 1, timeFn: (m) => `in ${m[2]} minutes` },
    // "ingetin Y menit lagi, X" - time first with comma
    { regex: /ingetin\s+(\d+)\s*(?:menit|minutes?)\s+(?:lagi\s*)?,\s*(.+)/i, msgIdx: 2, timeFn: (m) => `in ${m[1]} minutes` },
    // "ingetin lagi Y menit, X" - lagi variant
    { regex: /ingetin\s+lagi\s+(\d+)\s*(?:menit|minutes?)\s*,\s*(.+)/i, msgIdx: 2, timeFn: (m) => `in ${m[1]} minutes` },
    // "ingetin X di/at HH:MM"
    { regex: /ingetin\s+(.+?)\s+(?:di|pukul|jam|at)\s*(\d{1,2}):?(\d{2})/i, msgIdx: 1, timeFn: (m) => `at ${m[2]}:${m[3]}` },
    // "ingetin X aja" - no specific time, default
    { regex: /ingetin\s+(.+)/i, msgIdx: 1 },
    
    // "jangan lupa X"
    { regex: /jangan\s+lupa\s+(?:untuk\s+)?(.+)/i, msgIdx: 1 },
  ];
  
  for (const p of patterns) {
    const match = lower.match(p.regex);
    if (match) {
      message = match[p.msgIdx].trim();
      if (p.timeFn) {
        timeStr = p.timeFn(match);
      }
      break;
    }
  }
  
  if (!message) return null;
  if (!timeStr) timeStr = 'in 30 minutes';
  
  // Clean up common artifacts
  message = message.replace(/^aku\s+/i, '').trim();
  
  try {
    const response = await fetch('http://127.0.0.1:4097/reminder/add', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Basic ' + Buffer.from('opencode:molly2026').toString('base64'),
      },
      body: JSON.stringify({ message, timeStr }),
    });
    
    if (response.ok) {
      const data = await response.json();
      return { success: true, reminder: data.reminder };
    } else {
      const err = await response.text();
      console.error('[Bridge] Reminder API error:', err);
    }
  } catch (error) {
    console.error('[Bridge] Failed to add reminder:', error.message);
  }
  return { success: false };
}

function parseStructuredCommand(text) {
  const trimmed = text.trim();
  
  // REMINDER: <message> | TIME: <timeStr>
  const reminderMatch = trimmed.match(/^REMINDER:\s*(.+?)\s*\|\s*TIME:\s*(.+)$/i);
  if (reminderMatch) {
    return { type: 'REMINDER', message: reminderMatch[1].trim(), timeStr: reminderMatch[2].trim() };
  }
  
  // LIST_REMINDERS
  if (trimmed.match(/^LIST_REMINDERS$/i)) {
    return { type: 'LIST_REMINDERS' };
  }
  
  // DELETE_REMINDER: <id>
  const deleteMatch = trimmed.match(/^DELETE_REMINDER:\s*(.+)$/i);
  if (deleteMatch) {
    return { type: 'DELETE_REMINDER', id: deleteMatch[1].trim() };
  }
  
  // MEET: <title> | JAM: <raw Indonesian time>
  const meetMatch = trimmed.match(/^MEET:\s*(.+?)\s*\|\s*JAM:\s*(.+)$/i);
  if (meetMatch) {
    return { type: 'MEET', title: meetMatch[1].trim(), jam: meetMatch[2].trim() };
  }
  
  return null;
}

async function handleStructuredCommand(cmd, bot, msg) {
  if (!cmd) return false;
  
  if (cmd.type === 'REMINDER') {
    try {
      const response = await fetch('http://127.0.0.1:4097/reminder/add', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Basic ' + Buffer.from('opencode:molly2026').toString('base64'),
        },
        body: JSON.stringify({ message: cmd.message, timeStr: cmd.timeStr }),
      });
      
      if (response.ok) {
        const data = await response.json();
        const r = data.reminder;
        const time = new Date(r.triggerAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
        await bot.sendMessage(msg.chat.id, `✅ Reminder ditambahkan!\n\n🕐 ${time}\n📝 ${r.message}`, {
          reply_to_message_id: msg.message_id,
        });
        return true;
      }
    } catch (error) {
      console.error('[Bridge] Failed to add reminder:', error.message);
    }
    return false;
  }
  
  if (cmd.type === 'LIST_REMINDERS') {
    try {
      const response = await fetch('http://127.0.0.1:4097/reminder/list', {
        headers: {
          'Authorization': 'Basic ' + Buffer.from('opencode:molly2026').toString('base64'),
        },
      });
      
      if (response.ok) {
        const data = await response.json();
        if (data.reminders.length === 0) {
          await bot.sendMessage(msg.chat.id, '📋 Tidak ada reminder aktif.', {
            reply_to_message_id: msg.message_id,
          });
        } else {
          const list = data.reminders.map((r, i) => {
            const time = new Date(r.triggerAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
            return `${i + 1}. ${r.message}\n   🕐 ${time} (${r.status})`;
          }).join('\n\n');
          await bot.sendMessage(msg.chat.id, `📋 Reminder aktif:\n\n${list}`, {
            reply_to_message_id: msg.message_id,
          });
        }
        return true;
      }
    } catch (error) {
      console.error('[Bridge] Failed to list reminders:', error.message);
    }
    return false;
  }
  
  if (cmd.type === 'DELETE_REMINDER') {
    try {
      const response = await fetch(`http://127.0.0.1:4097/reminder/${cmd.id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': 'Basic ' + Buffer.from('opencode:molly2026').toString('base64'),
        },
      });
      
      if (response.ok) {
        await bot.sendMessage(msg.chat.id, '✅ Reminder dihapus.', {
          reply_to_message_id: msg.message_id,
        });
        return true;
      } else {
        await bot.sendMessage(msg.chat.id, '❌ Reminder tidak ditemukan.', {
          reply_to_message_id: msg.message_id,
        });
        return true;
      }
    } catch (error) {
      console.error('[Bridge] Failed to delete reminder:', error.message);
    }
    return false;
  }
  
  if (cmd.type === 'MEET') {
    try {
      const meet = await createMeetFromJam(cmd.title, cmd.jam);
      const dateStr = new Date(meet.start).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      await bot.sendMessage(
        msg.chat.id,
        `✅ Google Meet berhasil dibuat!\n\n📅 ${dateStr}\n📝 ${meet.title}\n🔗 ${meet.meetLink}`,
        { reply_to_message_id: msg.message_id }
      );
      return true;
    } catch (error) {
      console.error('[Bridge] Meet creation error:', error.message);
      await bot.sendMessage(msg.chat.id, `❌ Gagal membuat Meet: ${error.message}`, {
        reply_to_message_id: msg.message_id,
      });
    }
    return false;
  }
  
  return false;
}

async function processMessage(telegramUserId, text, bot, msg) {
  try {
    const sessionId = await getOrCreateSession(telegramUserId);
    
    await bot.sendMessage(msg.chat.id, '⏳ Processing...', {
      reply_to_message_id: msg.message_id,
    });

    const response = await sendMessageToOpenCode(sessionId, text);
    const responseText = extractTextFromParts(response.parts);

    if (responseText) {
      // Try to parse as structured command
      const cmd = parseStructuredCommand(responseText);
      if (cmd) {
        const handled = await handleStructuredCommand(cmd, bot, msg);
        if (handled) return;
      }
      
      // Fallback: just send the response
      await bot.sendMessage(msg.chat.id, responseText, {
        reply_to_message_id: msg.message_id,
        parse_mode: 'Markdown',
      });
    } else {
      await bot.sendMessage(msg.chat.id, '_No response from AI_', {
        reply_to_message_id: msg.message_id,
        parse_mode: 'Markdown',
      });
    }
  } catch (error) {
    console.error('Error processing message:', error);
    await bot.sendMessage(
      msg.chat.id,
      `Error: ${error.message}`,
      { reply_to_message_id: msg.message_id }
    );
  }
}

async function sendHeartbeatAlert(text) {
  console.log('[Bridge] sendHeartbeatAlert called');
  console.log('[Bridge]   abahChatId:', abahChatId);
  console.log('[Bridge]   bot:', bot ? 'exists' : 'null');
  console.log('[Bridge]   bot._events:', bot ? Object.keys(bot._events || {}) : 'N/A');
  if (!bot) {
    console.error('[Bridge] FATAL: bot is null!');
    return;
  }
  if (!abahChatId) {
    console.warn('[Bridge] No chat ID stored for heartbeat delivery');
    return;
  }
  try {
    console.log('[Bridge] Sending message to chatId:', abahChatId);
    await bot.sendMessage(abahChatId, text, {
      parse_mode: 'Markdown',
      disable_notification: false,
    });
    console.log('[Bridge] Heartbeat alert sent');
  } catch (error) {
    console.error('[Bridge] Failed to send heartbeat alert:', error.message);
    console.error('[Bridge] Error details:', error.code, error.response?.body);
  }
}

reminderService.setDeliveryFn(sendHeartbeatAlert);

async function handleCommand(telegramUserId, command, bot, msg) {
  const chatId = msg.chat.id;

  switch (command) {
    case 'new': {
      const oldSession = userSessions.get(telegramUserId);
      if (oldSession) {
        console.log(`[Command] User ${telegramUserId} starting new session (old: ${oldSession})`);
      }
      const session = await opencodeRequest('/session', {
        method: 'POST',
        body: JSON.stringify({ title: `Telegram User ${telegramUserId}` }),
      });
      userSessions.set(telegramUserId, session.id);
      await bot.sendMessage(chatId, '✅ New session started. What would you like to do?', {
        reply_to_message_id: msg.message_id,
      });
      break;
    }

    case 'status': {
      const sessionId = userSessions.get(telegramUserId);
      if (sessionId) {
        await bot.sendMessage(chatId, `📊 Session active\n\nSession ID: \`${sessionId}\``, {
          reply_to_message_id: msg.message_id,
          parse_mode: 'Markdown',
        });
      } else {
        await bot.sendMessage(chatId, 'ℹ️ No active session. Send a message to start one.', {
          reply_to_message_id: msg.message_id,
        });
      }
      break;
    }

    case 'help': {
      const helpText = `🤖 *OSI Telegram Commands*

/new — Start a new session (clears conversation history)
/status — Show current session info
/reminders — List your active reminders
/help — Show this help message

Just send a message to chat with OSI!`;
      await bot.sendMessage(chatId, helpText, {
        reply_to_message_id: msg.message_id,
        parse_mode: 'Markdown',
      });
      break;
    }

    case 'reminders': {
      const reminders = reminderService.listReminders();
      if (reminders.length === 0) {
        await bot.sendMessage(chatId, '📋 No active reminders.', {
          reply_to_message_id: msg.message_id,
        });
      } else {
        const list = reminders.map((r, i) => {
          const time = new Date(r.triggerAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
          return `${i + 1}. ${r.message}\n   🕐 ${time} (${r.status})`;
        }).join('\n\n');
        await bot.sendMessage(chatId, `📋 Active reminders:\n\n${list}`, {
          reply_to_message_id: msg.message_id,
          parse_mode: 'Markdown',
        });
      }
      break;
    }

    case 'meet': {
      if (args.length === 0) {
        await bot.sendMessage(chatId, '📅 Usage: /meet <waktu> <judul>\nContoh: /meet 14:00 Meeting dengan Arie', {
          reply_to_message_id: msg.message_id,
        });
        break;
      }
      try {
        await bot.sendMessage(chatId, '⏳ Membuat Google Meet...', {
          reply_to_message_id: msg.message_id,
        });
        const meet = await createMeetFromArgs(args);
        const dateStr = new Date(meet.start).toLocaleString('id-ID', {
          timeZone: 'Asia/Jakarta',
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        await bot.sendMessage(
          chatId,
          `✅ Google Meet berhasil dibuat!\n\n📅 ${dateStr}\n📝 ${meet.title}\n🔗 ${meet.meetLink}`,
          { reply_to_message_id: msg.message_id }
        );
      } catch (error) {
        console.error('[Meet] Error:', error.message);
        await bot.sendMessage(chatId, `❌ Gagal membuat Meet: ${error.message}`, {
          reply_to_message_id: msg.message_id,
        });
      }
      break;
    }

    default:
      await bot.sendMessage(chatId, `Unknown command: /${command}`, {
        reply_to_message_id: msg.message_id,
      });
  }
}

async function main() {
  console.log('🤖 Starting Telegram-OpenCode Bridge...');
  
  const health = await opencodeRequest('/global/health').catch(() => null);
  if (!health) {
    console.error('❌ Cannot connect to OpenCode server. Is it running?');
    console.error(`   URL: ${OPENCODE_API_URL}`);
    process.exit(1);
  }
  console.log(`✅ Connected to OpenCode ${health.version}`);

  bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

  bot.on('message', async (msg) => {
    if (!msg.text) return;
    if (msg.chat.type !== 'private') return;

    abahChatId = msg.chat.id;
    saveChatId(abahChatId);
    const telegramUserId = msg.from.id;
    const text = msg.text.trim();

    if (text.startsWith('/')) {
      const parts = text.slice(1).split(' ');
      const command = parts[0].toLowerCase();
      const args = parts.slice(1);
      console.log(`[Command] /${command} from ${msg.from.username || msg.from.id}`);
      await handleCommand(telegramUserId, command, bot, msg);
      return;
    }

    console.log(`📩 Message from ${msg.from.username || msg.from.id}: ${text.slice(0, 50)}...`);
    
    await processMessage(telegramUserId, text, bot, msg);
  });

  bot.on('callback_query', async (query) => {
    await bot.answerCallbackQuery(query.id);
  });

  bot.on('polling_error', (error) => {
    console.error('Polling error:', error);
  });

  const app = express();
  app.use(express.json());

  app.post('/heartbeat/send', async (req, res) => {
    const authHeader = req.headers.authorization;
    const expectedAuth = 'Basic ' + Buffer.from('opencode:' + OPENCODE_SERVER_PASSWORD).toString('base64');
    
    if (authHeader !== expectedAuth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { text } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'text is required' });
    }

    await sendHeartbeatAlert(text);
    res.json({ success: true });
  });

  app.post('/reminder/add', async (req, res) => {
    const authHeader = req.headers.authorization;
    const expectedAuth = 'Basic ' + Buffer.from('opencode:' + OPENCODE_SERVER_PASSWORD).toString('base64');
    
    if (authHeader !== expectedAuth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { message, time, timeStr } = req.body;
    if (!message) {
      return res.status(400).json({ error: 'message is required' });
    }

    let triggerTime;
    if (time) {
      triggerTime = new Date(time);
    } else if (timeStr) {
      triggerTime = reminderService.parseTime(timeStr);
      if (!triggerTime) {
        return res.status(400).json({ error: 'Invalid time format' });
      }
    } else {
      return res.status(400).json({ error: 'time or timeStr is required' });
    }

    const reminder = reminderService.addReminder(message, triggerTime);
    res.json({ success: true, reminder });
  });

  app.get('/reminder/list', async (req, res) => {
    const authHeader = req.headers.authorization;
    const expectedAuth = 'Basic ' + Buffer.from('opencode:' + OPENCODE_SERVER_PASSWORD).toString('base64');
    
    if (authHeader !== expectedAuth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const reminders = reminderService.listReminders();
    res.json({ reminders });
  });

  app.delete('/reminder/:id', async (req, res) => {
    const authHeader = req.headers.authorization;
    const expectedAuth = 'Basic ' + Buffer.from('opencode:' + OPENCODE_SERVER_PASSWORD).toString('base64');
    
    if (authHeader !== expectedAuth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const deleted = reminderService.deleteReminder(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Reminder not found' });
    }
    res.json({ success: true });
  });

  app.get('/reminder/check', async (req, res) => {
    const authHeader = req.headers.authorization;
    const expectedAuth = 'Basic ' + Buffer.from('opencode:' + OPENCODE_SERVER_PASSWORD).toString('base64');
    
    if (authHeader !== expectedAuth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    console.log('[Bridge] /reminder/check called');
    const count = await reminderService.checkAndTrigger();
    res.json({ triggered: count });
  });

  app.post('/debug/set-chatid', async (req, res) => {
    const authHeader = req.headers.authorization;
    const expectedAuth = 'Basic ' + Buffer.from('opencode:' + OPENCODE_SERVER_PASSWORD).toString('base64');
    
    if (authHeader !== expectedAuth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { chatId } = req.body;
    if (!chatId) {
      return res.status(400).json({ error: 'chatId is required' });
    }

    abahChatId = parseInt(chatId, 10);
    saveChatId(abahChatId);
    res.json({ success: true, chatId: abahChatId });
  });

  const PORT = 4097;
  app.listen(PORT, () => {
    console.log(`[Bridge] Heartbeat endpoint listening on port ${PORT}`);
  });

  setInterval(() => {
    console.log('[Bridge] Periodic reminder check running...');
    reminderService.checkAndTrigger()
      .then(count => console.log(`[Bridge] Periodic check done, triggered: ${count}`))
      .catch(err => {
      console.error('[Bridge] Reminder check error:', err.message);
    });
  }, 60000);

  console.log('✅ Telegram bot is running. Press Ctrl+C to stop.');
}

main().catch(console.error);
