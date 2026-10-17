import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { Telegraf, Markup } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';
import * as aiFixer from './ai-fixer.mjs';

const CONFIG_PATH = process.env.CONFIG_PATH || '/root/feedback-bot/config.json';
const DATA_DIR = process.env.DATA_DIR || '/root/feedback-bot/data';
const TICKETS_FILE = path.resolve(DATA_DIR, 'tickets.json');
const BACKLOG_MD = process.env.BACKLOG_MD || '/root/dmterm/feedback/backlog.md';
const PROJECT_DIR = process.env.PROJECT_DIR || '/root/dmterm';
const RELEASES_URL = process.env.RELEASES_URL || 'https://github.com/makeden-art/term/releases/latest';

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const backlogDir = path.dirname(BACKLOG_MD);
if (!fs.existsSync(backlogDir)) fs.mkdirSync(backlogDir, { recursive: true });

function loadConfig() {
  let fileConfig = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    } catch (e) {
      console.error('[bot] Error reading config file:', e.message);
    }
  }
  return {
    token: fileConfig.token || process.env.BOT_TOKEN || '',
    adminId: Number(fileConfig.adminId || process.env.ADMIN_ID || 0),
    proxyUrl: fileConfig.proxyUrl || process.env.PROXY_URL || 'http://192.168.88.22:2080',
    debounceSeconds: Number(fileConfig.debounceSeconds || process.env.DEBOUNCE_SECONDS || 30),
    aiBaseUrl: fileConfig.aiBaseUrl || process.env.AI_BASE_URL || 'http://192.168.88.14:8045/v1',
    aiApiKey: fileConfig.aiApiKey || process.env.AI_API_KEY || 'sk-ec6c5bbf52f840f9b353da7295a4b7d9',
    aiModel: fileConfig.aiModel || process.env.AI_MODEL || 'gemini-3.8-flash-tiered'
  };
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (e) {
    console.error('[bot] Error writing config file:', e.message);
  }
}

const config = loadConfig();

if (!config.token) {
  console.error('[bot] Error: BOT_TOKEN is not set in config.json or environment.');
  console.log('[bot] Please configure /root/feedback-bot/config.json with {"token": "...", "adminId": 12345678}');
  process.exit(1);
}

const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, {
  telegram: { agent }
});

const USERS_FILE = path.resolve(DATA_DIR, 'users.json');

function loadUsers() {
  if (fs.existsSync(USERS_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    } catch (e) {
      console.error('[bot] Error loading users:', e.message);
    }
  }
  return [];
}

function saveUsers(users) {
  try {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
  } catch (e) {
    console.error('[bot] Error saving users:', e.message);
  }
}

function registerUser(from) {
  if (!from || !from.id) return;
  const users = loadUsers();
  let u = users.find(x => x.id === from.id);
  const now = new Date().toLocaleString('ru-RU');
  const parts = [];
  if (from.first_name) parts.push(from.first_name);
  if (from.last_name) parts.push(from.last_name);
  const fullName = parts.join(' ') || 'Без имени';
  const username = from.username || '';

  if (!u) {
    u = { id: from.id, fullName, username, firstSeen: now, lastSeen: now };
    users.push(u);
  } else {
    u.fullName = fullName;
    u.username = username;
    u.lastSeen = now;
  }
  saveUsers(users);
}

// Auto-register every user who interacts with bot
bot.use(async (ctx, next) => {
  if (ctx.from) {
    registerUser(ctx.from);
  }
  return next();
});

// Broadcast notification to all known users
async function broadcastToAll(messageText, extra = {}, excludeUserIds = []) {
  const users = loadUsers();
  const targets = users.filter(u => !excludeUserIds.includes(u.id));
  for (const u of targets) {
    try {
      await bot.telegram.sendMessage(u.id, messageText, extra);
    } catch (err) {
      // User blocked the bot or chat deleted
    }
  }
}

function getUserKeyboard(isAdmin = false) {
  const rows = [
    ['📢 Общая лента багов', '🚀 Что нового (Релизы)'],
    ['📁 Мои тикеты', '📥 Скачать DMTerm'],
    ['🐞 Как сообщить о баге']
  ];
  if (isAdmin) {
    rows.push(['👑 Панель администратора']);
  }
  return Markup.keyboard(rows).resize().persistent();
}

function getAdminKeyboard() {
  return Markup.keyboard([
    ['📋 Новые тикеты', '📌 Бэклог задач'],
    ['🤖 Статус ИИ', '🔨 Собрать релиз'],
    ['📊 Сервер и память', '👤 Меню тестировщика']
  ]).resize().persistent();
}

function getMainKeyboard(userId) {
  return userId === config.adminId ? getAdminKeyboard() : getUserKeyboard(false);
}

function loadTickets() {
  if (fs.existsSync(TICKETS_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(TICKETS_FILE, 'utf8'));
    } catch (e) {
      console.error('[bot] Error loading tickets:', e.message);
    }
  }
  return { lastId: 0, items: [] };
}

function saveTickets(data) {
  fs.writeFileSync(TICKETS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function syncBacklog(tickets) {
  const approved = tickets.items.filter(t => t.status === 'APPROVED');
  const released = tickets.items.filter(t => t.status === 'RELEASED');
  const now = new Date().toLocaleString('ru-RU');

  let md = '# Бэклог задач и баг-репортов DMTerm\n\n';
  md += `> Автоматически формируется Telegram-ботом обратной связи.\n`;
  md += `> Последнее обновление: ${now}\n\n`;

  md += '## 🟢 Задачи в очереди на разработку\n\n';
  if (approved.length === 0) {
    md += '_Нет одобренных задач в очереди._\n\n';
  } else {
    for (const t of approved) {
      const author = t.user?.username ? `@${t.user.username}` : (t.user?.first_name || 'Аноним');
      md += `### [#${t.id}] Баг-репорт от ${author} (${t.createdAt})\n`;
      md += `- **Автор:** ${author} (ID: \`${t.userId}\`)\n`;
      md += `- **Статус:** 🟢 Одобрено (В очереди на разработку)\n`;
      if (t.mediaSummary) {
        md += `- **Вложения:** ${t.mediaSummary}\n`;
      }
      md += `\n**Описание:**\n\`\`\`\n${t.text.trim()}\n\`\`\`\n\n---\n\n`;
    }
  }

  if (released.length > 0) {
    md += '## 🚀 Исправлено и включено в релиз\n\n';
    for (const t of released) {
      const author = t.user?.username ? `@${t.user.username}` : (t.user?.first_name || 'Аноним');
      md += `### [#${t.id}] ${author} (Релиз: ${t.releasedAt || t.createdAt})\n`;
      md += `- **Статус:** 🚀 Выпущено в релиз\n`;
      md += `\n**Описание:**\n\`\`\`\n${t.text.trim()}\n\`\`\`\n\n---\n\n`;
    }
  }

  try {
    fs.writeFileSync(BACKLOG_MD, md, 'utf8');
    console.log(`[bot] Backlog updated: ${approved.length} approved, ${released.length} released.`);
  } catch (err) {
    console.error('[bot] Failed to write backlog.md:', err.message);
  }
}

function extractForwardHeader(msg) {
  if (!msg) return '';
  if (msg.forward_from) {
    const u = msg.forward_from;
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
    const userTag = u.username ? `@${u.username}` : '';
    return `[Переслано от ${userTag || name || 'пользователя'}]`;
  }
  if (msg.forward_sender_name) {
    return `[Переслано от ${msg.forward_sender_name}]`;
  }
  if (msg.forward_from_chat) {
    return `[Переслано из ${msg.forward_from_chat.title || msg.forward_from_chat.username || 'чата'}]`;
  }
  if (msg.forward_origin) {
    if (msg.forward_origin.type === 'user' && msg.forward_origin.sender_user) {
      const u = msg.forward_origin.sender_user;
      const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
      const userTag = u.username ? `@${u.username}` : '';
      return `[Переслано от ${userTag || name}]`;
    }
    if (msg.forward_origin.sender_user_name) {
      return `[Переслано от ${msg.forward_origin.sender_user_name}]`;
    }
  }
  return '';
}

// User buffers for scoping / debouncing multiple messages
const userBuffers = new Map();

function formatSender(from) {
  const parts = [];
  if (from.first_name) parts.push(from.first_name);
  if (from.last_name) parts.push(from.last_name);
  const fullName = parts.join(' ') || 'Без имени';
  const username = from.username ? `@${from.username}` : '';
  return { fullName, username, id: from.id };
}

async function finalizeTicket(userId) {
  const buf = userBuffers.get(userId);
  if (!buf) return;
  if (buf.timer) clearTimeout(buf.timer);
  userBuffers.delete(userId);

  const combinedText = buf.texts.filter(Boolean).join('\n\n').trim();
  const photoCount = buf.photos.length;
  const docCount = buf.documents.length;

  if (!combinedText && photoCount === 0 && docCount === 0) {
    return;
  }

  const tickets = loadTickets();
  const ticketId = ++tickets.lastId;
  const sender = buf.user;

  const mediaParts = [];
  if (photoCount > 0) mediaParts.push(`${photoCount} фото/скриншот(ов)`);
  if (docCount > 0) mediaParts.push(`${docCount} файл(ов)/лог(ов)`);
  const mediaSummary = mediaParts.join(', ');

  const newTicket = {
    id: ticketId,
    userId: sender.id,
    user: sender,
    chatId: buf.chatId,
    text: combinedText || '(Без сопроводительного текста)',
    photos: buf.photos,
    documents: buf.documents,
    mediaSummary,
    status: 'PENDING',
    createdAt: new Date().toLocaleString('ru-RU')
  };

  tickets.items.push(newTicket);
  saveTickets(tickets);

  // Notify tester
  try {
    await bot.telegram.sendMessage(
      buf.chatId,
      `✅ *Тикет #${ticketId} успешно сформирован!*\n\n` +
      `Все сообщения и файлы (${photoCount + docCount} вложений) объединены в один запрос и отправлены администратору на проверку. Мы уведомим вас о решении.`,
      { parse_mode: 'Markdown' }
    );
  } catch (err) {
    console.error(`[bot] Error notifying user ${buf.chatId}:`, err.message);
  }

  // Notify Admin
  if (config.adminId) {
    const adminText =
      `📋 *Новый баг-репорт #${ticketId}*\n` +
      `👤 *Отправитель:* ${sender.username ? sender.username + ' ' : ''}(${sender.fullName}, ID: \`${sender.id}\`)\n` +
      `🕒 *Дата:* ${newTicket.createdAt}\n` +
      (mediaSummary ? `📎 *Вложения:* ${mediaSummary}\n` : '') +
      `\n*Содержимое:*\n${newTicket.text}`;

    try {
      // Send photos if present
      for (const photoId of buf.photos) {
        await bot.telegram.sendPhoto(config.adminId, photoId);
      }
      // Send documents if present
      for (const doc of buf.documents) {
        await bot.telegram.sendDocument(config.adminId, doc.fileId, {
          caption: doc.fileName ? `Файл: ${doc.fileName}` : undefined
        });
      }

      // Send action card with inline buttons
      const keyboard = Markup.inlineKeyboard([
        [
          Markup.button.callback('✅ Одобрить и исправить через ИИ', `approve:${ticketId}`)
        ],
        [
          Markup.button.callback('📁 Одобрить в бэклог (без ИИ)', `approve_manual:${ticketId}`)
        ],
        [
          Markup.button.callback('✨ Уже исправлено', `fixed:${ticketId}`),
          Markup.button.callback('🔁 Дубликат', `dup:${ticketId}`)
        ],
        [
          Markup.button.callback('❌ Отклонить', `reject:${ticketId}`)
        ]
      ]);

      const sentMsg = await bot.telegram.sendMessage(config.adminId, adminText, {
        parse_mode: 'Markdown',
        ...keyboard
      });

      newTicket.adminMessageId = sentMsg.message_id;
      saveTickets(tickets);
    } catch (err) {
      console.error(`[bot] Error notifying admin ${config.adminId}:`, err.message);
    }
  } else {
    console.warn('[bot] Admin ID not configured, ticket queued without approval prompt.');
  }

  // Broadcast to all other users so everyone sees the shared bug feed!
  const authorTag = sender.username ? `@${sender.username}` : sender.fullName;
  broadcastToAll(
    `📢 *Новый баг-репорт #${ticketId}*\n` +
    `👤 *От:* ${authorTag}\n` +
    `🕒 *Время:* ${newTicket.createdAt}\n` +
    (mediaSummary ? `📎 *Вложения:* ${mediaSummary}\n` : '') +
    `\n*Описание:*\n${newTicket.text.slice(0, 300)}${newTicket.text.length > 300 ? '...' : ''}\n\n` +
    `🟡 *Статус:* На проверке у разработчиков`,
    { parse_mode: 'Markdown' },
    [sender.id, config.adminId]
  ).catch(() => {});
}

function handleIncomingMessage(ctx, textToAdd, photoId = null, docInfo = null) {
  const userId = ctx.from.id;
  let buf = userBuffers.get(userId);

  if (!buf) {
    buf = {
      userId,
      chatId: ctx.chat.id,
      user: formatSender(ctx.from),
      texts: [],
      photos: [],
      documents: [],
      timer: null,
      notified: false
    };
    userBuffers.set(userId, buf);
  }

  if (textToAdd) buf.texts.push(textToAdd);
  if (photoId) buf.photos.push(photoId);
  if (docInfo) buf.documents.push(docInfo);

  // Restart debounce timer
  if (buf.timer) clearTimeout(buf.timer);
  buf.timer = setTimeout(() => {
    finalizeTicket(userId);
  }, config.debounceSeconds * 1000);

  // Send acknowledgement once per batch
  if (!buf.notified) {
    buf.notified = true;
    ctx.reply(
      `📥 *Сообщение добавлено в черновик тикета.*\n\n` +
      `Вы можете отправить еще скриншоты, логи или комментарии. Бот автоматически объединит всё в один тикет через ${config.debounceSeconds} секунд молчания.\n` +
      `Или отправьте /done, чтобы отправить сразу.`,
      { parse_mode: 'Markdown', ...getMainKeyboard(userId) }
    ).catch(() => {});
  }
}

// Commands
bot.command(['start', 'claim'], (ctx) => {
  // If adminId is not yet assigned, the first one to invoke /start or /claim becomes admin!
  if (!config.adminId) {
    config.adminId = ctx.from.id;
    saveConfig(config);
    console.log(`[bot] Admin successfully claimed by user: ${ctx.from.id} (@${ctx.from.username || 'unknown'})`);
    return ctx.reply(
      `👑 *Вы успешно привязаны как Администратор бота!* (ID: \`${ctx.from.id}\`)\n\n` +
      `Теперь вам будут приходить все тикеты от тестировщиков с кнопками одобрения и ИИ-исправления.\n\n` +
      `*Доступные команды:*\n` +
      `• /tickets — Список последних тикетов\n` +
      `• /fix <id> — Сгенерировать фикс тикета через Gemini\n` +
      `• /model — Просмотр или смена модели ИИ\n` +
      `• /aiping — Проверка связи с ИИ-сервером\n` +
      `• /backlog — Состояние бэклога\n` +
      `• /build — Собрать свежий релиз DMTerm на этой ВМ\n` +
      `• /status — Состояние сервера и диска`,
      { parse_mode: 'Markdown', ...getAdminKeyboard() }
    );
  }

  if (ctx.from.id === config.adminId) {
    return ctx.reply(
      `👋 *Панель администратора DMTerm*\n\n` +
      `Используйте кнопки меню внизу для быстрого управления.\n\n` +
      `Команды:\n` +
      `• /tickets — Список последних тикетов\n` +
      `• /fix <id> — Сгенерировать фикс тикета через Gemini\n` +
      `• /model — Просмотр или смена модели ИИ\n` +
      `• /aiping — Проверка связи с ИИ-сервером\n` +
      `• /backlog — Состояние бэклога\n` +
      `• /build — Собрать свежий релиз DMTerm на этой ВМ\n` +
      `• /status — Состояние сервера и диска`,
      { parse_mode: 'Markdown', ...getAdminKeyboard() }
    );
  }

  ctx.reply(
    `👋 *Привет! Это бот сбора обратной связи DMTerm.*\n\n` +
    `📌 *Актуальный релиз для тестирования:*\n` +
    `👉 [Скачать DMTerm на GitHub](${RELEASES_URL})\n\n` +
    `Используйте кнопки внизу экрана:\n` +
    `• 📢 *Общая лента багов* — смотреть найденные проблемы других участников\n` +
    `• 🚀 *Что нового* — список исправлений в последних версиях\n` +
    `• 📁 *Мои тикеты* — статус ваших обращений\n` +
    `• 📥 *Скачать DMTerm* — ссылка на свежую версию\n\n` +
    `_Опишите проблему, прикрепите скриншоты или логи — бот объединит сообщения и передаст в команду разработки!_`,
    { parse_mode: 'Markdown', disable_web_page_preview: true, ...getUserKeyboard() }
  );
});

bot.command('done', (ctx) => {
  const userId = ctx.from.id;
  if (userBuffers.has(userId)) {
    finalizeTicket(userId);
  } else {
    ctx.reply('У вас нет активного черновика тикета. Просто отправьте описание бага или скриншот.');
  }
});

bot.command('tickets', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  const tickets = loadTickets();
  if (tickets.items.length === 0) {
    return ctx.reply('Тикетов пока нет.');
  }

  const last10 = tickets.items.slice(-10).reverse();
  let msg = `📋 *Последние ${last10.length} тикетов:*\n\n`;
  for (const t of last10) {
    const icon = t.status === 'RELEASED' ? '🚀 В релизе' : t.status === 'APPROVED' ? '🟢 Одобрен' : t.status === 'REJECTED' ? '🔴 Отклонен' : '🟡 На проверке';
    const author = t.user?.username ? `@${t.user.username}` : (t.user?.first_name || 'Аноним');
    msg += `*#${t.id}* [${icon}] от ${author} (${t.createdAt})\n`;
    msg += `${t.text.slice(0, 80).replace(/\n/g, ' ')}${t.text.length > 80 ? '...' : ''}\n\n`;
  }
  ctx.reply(msg, { parse_mode: 'Markdown' });
});

bot.command('backlog', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  const tickets = loadTickets();
  const approved = tickets.items.filter(t => t.status === 'APPROVED');
  const released = tickets.items.filter(t => t.status === 'RELEASED');
  ctx.reply(
    `📌 *Текущий бэклог DMTerm*\n\n` +
    `Одобренных задач в очереди: *${approved.length}*\n` +
    `Выпущенных в релиз: *${released.length}*\n` +
    `Файл бэклога: \`${BACKLOG_MD}\`\n\n` +
    (approved.length > 0 ? approved.map(t => `• #${t.id}: ${t.text.slice(0, 60)}`).join('\n') : '_Очередь пуста._'),
    { parse_mode: 'Markdown' }
  );
});

bot.command('status', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  exec('uptime && free -h && df -h /', (err, stdout) => {
    if (err) return ctx.reply(`Ошибка: ${err.message}`);
    ctx.reply(`📊 *Статус системы:*\n\`\`\`\n${stdout}\n\`\`\``, { parse_mode: 'Markdown' });
  });
});

bot.command('build', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  ctx.reply('🔨 *Запускаю сборку DMTerm...* Это займет 1-2 минуты.', { parse_mode: 'Markdown' });

  const buildCmd = `cd ${PROJECT_DIR} && (git pull origin main 2>/dev/null || true) && npm run release:publish`;
  exec(buildCmd, (err, stdout, stderr) => {
    if (err) {
      const errOut = (stderr || stdout || err.message).slice(-1500);
      return ctx.reply(`❌ *Сборка завершилась с ошибкой:*\n\`\`\`\n${errOut}\n\`\`\``, { parse_mode: 'Markdown' });
    }

    exec(`ls -lh ${PROJECT_DIR}/release/*.AppImage`, (lsErr, lsOut) => {
      const fileInfo = lsErr ? 'Сборка завершена, но не удалось найти .AppImage' : lsOut.trim();
      ctx.reply(
        `🎉 *Сборка DMTerm успешно завершена!*\n\`\`\`\n${fileInfo}\n\`\`\`\nСтарые релизы и распакованные папки очищены.`,
        { parse_mode: 'Markdown' }
      );
    });
  });
});

// AI Fix Action Handlers
async function runAiFix(ctx, ticketId) {
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return;

  const progressMsg = await ctx.reply(
    `🤖 *Запущен анализ тикета #${ticketId} через ИИ* (\`${config.aiModel}\`)...\n_Сканирую репозиторий и подбираю файлы..._`,
    { parse_mode: 'Markdown' }
  );

  const onProgress = async (text) => {
    try {
      await bot.telegram.editMessageText(
        ctx.chat.id,
        progressMsg.message_id,
        undefined,
        text,
        { parse_mode: 'Markdown' }
      );
    } catch {}
  };

  try {
    const fix = await aiFixer.analyzeAndProposeFix(ticket, PROJECT_DIR, config, onProgress);
    ticket.pendingAiFix = fix;
    ticket.status = 'IN_PROGRESS';
    saveTickets(tickets);

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback(`✅ Применить и запушить в git (без релиза)`, `apply_git:${ticketId}`)],
      [Markup.button.callback(`🚀 Применить и СРАЗУ выпустить релиз`, `apply_ai_fix:${ticketId}`)],
      [
        Markup.button.callback(`🔄 Сгенерировать заново`, `ai_fix:${ticketId}`),
        Markup.button.callback(`📁 В бэклог`, `approve_manual:${ticketId}`)
      ],
      [Markup.button.callback(`↩️ Отозвать тикет`, `revoke:${ticketId}`)]
    ]);

    const diffPreview = fix.diffText.length > 2000 ? fix.diffText.slice(0, 2000) + '\n...[дифф обрезан]' : fix.diffText;

    const fixMessage =
      `🤖 *ИИ (${fix.model}) подготовил решение для тикета #${ticketId}:*\n\n` +
      `📝 *Суть решения:*\n${fix.summary}\n\n` +
      `📁 *Затронутые файлы:*\n${fix.files.map(f => `• \`${f}\``).join('\n')}\n\n` +
      `🔍 *Предложенный патч:*\n\`\`\`diff\n${diffPreview}\n\`\`\``;

    await bot.telegram.deleteMessage(ctx.chat.id, progressMsg.message_id).catch(() => {});
    await ctx.reply(fixMessage, { parse_mode: 'Markdown', ...keyboard });
  } catch (err) {
    console.error(`[bot] AI fix error for ticket #${ticketId}:`, err);
    const retryKeyboard = Markup.inlineKeyboard([
      [Markup.button.callback('🔄 Попробовать снова', `ai_fix:${ticketId}`)],
      [Markup.button.callback('📁 Оставить в бэклоге', `approve_manual:${ticketId}`)],
      [Markup.button.callback('↩️ Отозвать тикет', `revoke:${ticketId}`)]
    ]);
    await bot.telegram.editMessageText(
      ctx.chat.id,
      progressMsg.message_id,
      undefined,
      `❌ *Ошибка анализа ИИ:*\n\`\`\`\n${err.message.slice(0, 1000)}\n\`\`\``,
      { parse_mode: 'Markdown', ...retryKeyboard }
    ).catch(() => {
      ctx.reply(`❌ Ошибка анализа ИИ: ${err.message}`, retryKeyboard).catch(() => {});
    });
  }
}

bot.action(/^ai_fix:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.').catch(() => {});
  }
  const ticketId = Number(ctx.match[1]);
  await ctx.answerCbQuery('🤖 Запускаю анализ ИИ...').catch(() => {});
  await runAiFix(ctx, ticketId);
});

bot.action(/^apply_git:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.').catch(() => {});
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket || !ticket.pendingAiFix) {
    return ctx.answerCbQuery('Фикс не найден или уже применен.').catch(() => {});
  }

  await ctx.answerCbQuery('Применяю фикс и пушу в git...').catch(() => {});
  const fix = ticket.pendingAiFix;

  const statusMsg = await ctx.reply(
    `⚙️ *Применяю изменения к кодовой базе и проверяю сборку...*`,
    { parse_mode: 'Markdown' }
  );

  try {
    // 1. Apply and test build
    await aiFixer.applyAndBuild(fix.changes, PROJECT_DIR);

    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ *Тестовая сборка прошла успешно!*\n📦 Делаю коммит и пушу в git (\`makeden-art/dmterm\`)...`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});

    // 2. Commit and push code ONLY (no release yet)
    const { commitMsg } = await aiFixer.commitAndPushFix(ticket, fix.summary, PROJECT_DIR);

    ticket.status = 'READY_FOR_RELEASE';
    ticket.resolvedAt = new Date().toLocaleString('ru-RU');
    ticket.resolvedByAI = true;
    ticket.aiModel = fix.model;
    delete ticket.pendingAiFix;
    saveTickets(tickets);
    syncBacklog(tickets);

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('🔨 Собрать релиз сейчас', 'build_now')]
    ]);

    // Notify admin
    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `🎉 *Фикс тикета #${ticketId} успешно применен и запушен в git!*\n\n` +
      `💬 *Коммит:* \`${commitMsg}\`\n` +
      `📁 *Репозиторий:* \`makeden-art/dmterm\` (ветка \`main\`)\n` +
      `🟢 *Статус:* Готов к релизу (\`READY_FOR_RELEASE\`)\n\n` +
      `_Вы можете исправить еще несколько тикетов. Когда захотите выпустить обновление для пользователей, нажмите «🔨 Собрать релиз»._`,
      { parse_mode: 'Markdown', ...keyboard }
    ).catch(() => {});

    // Notify tester
    if (ticket.chatId) {
      bot.telegram.sendMessage(
        ticket.chatId,
        `✨ *Отличные новости!*\n\n` +
        `Ваш тикет *#${ticketId}* был успешно исправлен в исходном коде!\n` +
        `Изменения приняты в ветку main и войдут в ближайший релиз DMTerm.`,
        { parse_mode: 'Markdown' }
      ).catch(() => {});
    }

    // Broadcast to all users
    const authorTag = ticket.user?.username ? `@${ticket.user.username}` : (ticket.user?.fullName || 'Тестировщик');
    broadcastToAll(
      `✨ *Тикет #${ticketId} исправлен в кодовой базе!*\n` +
      `👤 *Автор:* ${authorTag}\n` +
      `📝 *Суть:* ${fix.summary}\n\n` +
      `Изменения приняты в ветку \`main\` и войдут в ближайший релиз.`,
      { parse_mode: 'Markdown' },
      [ticket.userId, config.adminId]
    ).catch(() => {});
  } catch (err) {
    console.error(`[bot] Apply git error for ticket #${ticketId}:`, err);
    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `❌ *Ошибка применения фикса:*\n\`\`\`\n${err.message.slice(0, 1000)}\n\`\`\`\nКод автоматически возвращен в исходное состояние (git reset).`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  }
});

bot.action(/^apply_ai_fix:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket || !ticket.pendingAiFix) {
    return ctx.answerCbQuery('Фикс не найден или уже применен.');
  }

  await ctx.answerCbQuery('Применяю фикс и запускаю сборку...');
  const fix = ticket.pendingAiFix;

  const statusMsg = await ctx.reply(
    `⚙️ *Применяю изменения к коду и запускаю валидацию сборки...*`,
    { parse_mode: 'Markdown' }
  );

  try {
    // 1. Apply and test build
    await aiFixer.applyAndBuild(fix.changes, PROJECT_DIR);

    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ *Тестовая сборка прошла успешно!*\n📦 Коммичу в git и публикую релиз на GitHub...`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});

    // 2. Commit, push, and release
    const releaseRes = await aiFixer.commitAndRelease(ticket, fix.summary, PROJECT_DIR);

    ticket.status = 'RELEASED';
    ticket.releasedAt = new Date().toLocaleString('ru-RU');
    ticket.resolvedByAI = true;
    ticket.aiModel = fix.model;
    delete ticket.pendingAiFix;
    saveTickets(tickets);
    syncBacklog(tickets);

    // Notify admin
    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `🎉 *Фикс успешно применен и опубликован!*\n\n` +
      `🏷 *Версия:* \`v${releaseRes.newVer}\`\n` +
      `💬 *Коммит:* \`${releaseRes.commitMsg}\`\n` +
      `📥 *Релиз:* ${RELEASES_URL}\n\n` +
      `Тестировщику отправлено уведомление со ссылкой на обновление.`,
      { parse_mode: 'Markdown', disable_web_page_preview: true }
    ).catch(() => {});

    // Notify tester
    if (ticket.chatId) {
      bot.telegram.sendMessage(
        ticket.chatId,
        `🚀 *Отличные новости!*\n\n` +
        `Ваш тикет *#${ticketId}* был успешно исправлен с помощью Gemini и вошел в свежий релиз *v${releaseRes.newVer}*!\n\n` +
        `📥 *Скачать обновление:*\n👉 ${RELEASES_URL}\n\n` +
        `Спасибо за помощь в тестировании!`,
        { parse_mode: 'Markdown', disable_web_page_preview: true }
      ).catch(() => {});
    }

    // Broadcast release to all users
    const authorTag = ticket.user?.username ? `@${ticket.user.username}` : (ticket.user?.fullName || 'Тестировщик');
    broadcastToAll(
      `🚀 *ВЫШЕЛ НОВЫЙ РЕЛИЗ DMTerm!*\n` +
      `🏷 *Версия:* \`v${releaseRes.newVer}\`\n\n` +
      `✨ *Исправлено:* Тикет #${ticketId} (от ${authorTag})\n` +
      `📝 *Суть:* ${fix.summary}\n\n` +
      `📥 *Скачать обновление (.AppImage):*\n👉 ${RELEASES_URL}\n\n` +
      `Спасибо всем за помощь в тестировании!`,
      { parse_mode: 'Markdown', disable_web_page_preview: true },
      [ticket.userId, config.adminId]
    ).catch(() => {});
  } catch (err) {
    console.error(`[bot] Apply fix error for ticket #${ticketId}:`, err);
    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `❌ *Ошибка применения или сборки фикса:*\n\`\`\`\n${err.message.slice(0, 1000)}\n\`\`\`\nКод автоматически возвращен к исходному состоянию (git reset).`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  }
});

bot.action(/^dismiss_ai_fix:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (ticket) {
    delete ticket.pendingAiFix;
    saveTickets(tickets);
  }
  await ctx.answerCbQuery('Фикс отклонен.');
  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n❌ *Фикс отклонен администратором.*`,
      { parse_mode: 'Markdown' }
    );
  } catch {}
});

// Admin commands for AI
bot.command('fix', async (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  const parts = ctx.message.text.trim().split(/\s+/);
  const ticketId = Number(parts[1]);
  if (!ticketId) {
    return ctx.reply('Использование: `/fix <ID тикета>` (например: `/fix 1`)', { parse_mode: 'Markdown' });
  }
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return ctx.reply(`Тикет #${ticketId} не найден.`);

  const progressMsg = await ctx.reply(
    `🤖 *Запущен анализ тикета #${ticketId} через Gemini* (\`${config.aiModel}\`)...\n_Сканирую репозиторий и готовлю патч..._`,
    { parse_mode: 'Markdown' }
  );

  const onProgress = async (text) => {
    try {
      await bot.telegram.editMessageText(
        ctx.chat.id,
        progressMsg.message_id,
        undefined,
        text,
        { parse_mode: 'Markdown' }
      );
    } catch {}
  };

  try {
    const fix = await aiFixer.analyzeAndProposeFix(ticket, PROJECT_DIR, config, onProgress);
    ticket.pendingAiFix = fix;
    saveTickets(tickets);

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback(`🚀 Применить, собрать и выпустить #${ticketId}`, `apply_ai_fix:${ticketId}`)],
      [Markup.button.callback(`❌ Отклонить фикс`, `dismiss_ai_fix:${ticketId}`)]
    ]);

    const diffPreview = fix.diffText.length > 2000 ? fix.diffText.slice(0, 2000) + '\n...[дифф обрезан]' : fix.diffText;

    const fixMessage =
      `🤖 *Gemini (${fix.model}) подготовил решение для тикета #${ticketId}:*\n\n` +
      `📝 *Анализ и суть изменений:*\n${fix.summary}\n\n` +
      `📁 *Затронутые файлы:*\n${fix.files.map(f => `• \`${f}\``).join('\n')}\n\n` +
      `🔍 *Предложенный патч:*\n\`\`\`diff\n${diffPreview}\n\`\`\``;

    await bot.telegram.deleteMessage(ctx.chat.id, progressMsg.message_id).catch(() => {});
    await ctx.reply(fixMessage, { parse_mode: 'Markdown', ...keyboard });
  } catch (err) {
    await bot.telegram.editMessageText(
      ctx.chat.id,
      progressMsg.message_id,
      undefined,
      `❌ *Ошибка анализа ИИ:*\n\`\`\`\n${err.message.slice(0, 1000)}\n\`\`\``,
      { parse_mode: 'Markdown' }
    ).catch(() => {
      ctx.reply(`❌ Ошибка анализа ИИ: ${err.message}`).catch(() => {});
    });
  }
});

bot.command('model', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  const parts = ctx.message.text.trim().split(/\s+/);
  if (parts.length > 1) {
    config.aiModel = parts[1];
    saveConfig(config);
    return ctx.reply(`🤖 Модель ИИ переключена на: \`${config.aiModel}\``, { parse_mode: 'Markdown' });
  }
  ctx.reply(
    `🤖 *Текущая модель ИИ:* \`${config.aiModel}\`\n\n` +
    `Для переключения отправьте: \`/model <название>\`\n\n` +
    `Доступные варианты:\n` +
    `• \`gemini-3.8-flash-tiered\` (Быстрый Gemini, по умолчанию)\n` +
    `• \`claude-sonnet-4-6-thinking\` (Продвинутый Claude Sonnet)\n` +
    `• \`gemini-3.1-flash-lite\` (Ультрабыстрый)`,
    { parse_mode: 'Markdown' }
  );
});

bot.command('aiping', async (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  const t0 = Date.now();
  try {
    const res = await aiFixer.callAI([{ role: 'user', content: 'Ответь словом ОК' }], config);
    const ms = Date.now() - t0;
    ctx.reply(`✅ *AI Proxy в сети!*\nМодель: \`${res.model}\`\nОтвет: ${res.content.trim()}\nВремя: ${ms}ms`, { parse_mode: 'Markdown' });
  } catch (err) {
    ctx.reply(`❌ *AI Proxy недоступен:* ${err.message}`, { parse_mode: 'Markdown' });
  }
});

// Inline action callbacks
bot.action(/^approve:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.').catch(() => {});
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);

  if (!ticket) {
    return ctx.answerCbQuery('Тикет не найден.').catch(() => {});
  }

  ticket.status = 'IN_PROGRESS';
  ticket.approvedAt = new Date().toLocaleString('ru-RU');
  saveTickets(tickets);
  syncBacklog(tickets);

  await ctx.answerCbQuery('✅ Одобрено! Запускаю ИИ...').catch(() => {});

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n🟢 *СТАТУС: ОДОБРЕНО (ИИ готовит решение...)*`,
      { parse_mode: 'Markdown' }
    );
  } catch {}

  // Notify tester
  if (ticket.chatId) {
    bot.telegram.sendMessage(
      ticket.chatId,
      `🎉 *Отличные новости!*\n\nВаш тикет *#${ticketId}* был одобрен администратором и взят в работу. ИИ готовит решение!`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  }

  // Broadcast to all users
  const authorTag = ticket.user?.username ? `@${ticket.user.username}` : (ticket.user?.fullName || 'Тестировщик');
  broadcastToAll(
    `📌 *Тикет #${ticketId} принят в разработку!*\n` +
    `👤 *Автор:* ${authorTag}\n` +
    `📝 *Задача:* ${ticket.text.slice(0, 200)}\n\n` +
    `🟢 *Статус:* В разработке (ИИ готовит решение)`,
    { parse_mode: 'Markdown' },
    [ticket.userId, config.adminId]
  ).catch(() => {});

  // Immediately run AI fix flow!
  await runAiFix(ctx, ticketId);
});

bot.action(/^approve_manual:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.').catch(() => {});
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return ctx.answerCbQuery('Тикет не найден.').catch(() => {});

  ticket.status = 'APPROVED';
  ticket.approvedAt = new Date().toLocaleString('ru-RU');
  delete ticket.pendingAiFix;
  saveTickets(tickets);
  syncBacklog(tickets);

  await ctx.answerCbQuery('Добавлено в бэклог.').catch(() => {});

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback(`🤖 Запустить ИИ фикс #${ticketId}`, `ai_fix:${ticketId}`)],
    [Markup.button.callback(`↩️ Отозвать #${ticketId}`, `revoke:${ticketId}`)]
  ]);

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n📁 *СТАТУС: ДОБАВЛЕНО В БЭКЛОГ (без релиза)*`,
      { parse_mode: 'Markdown', ...keyboard }
    );
  } catch {
    ctx.reply(`📁 Тикет *#${ticketId}* сохранен в бэклоге.`, { parse_mode: 'Markdown', ...keyboard });
  }
});

bot.action(/^revoke:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.').catch(() => {});
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return ctx.answerCbQuery('Тикет не найден.').catch(() => {});

  ticket.status = 'PENDING';
  delete ticket.approvedAt;
  delete ticket.pendingAiFix;
  saveTickets(tickets);
  syncBacklog(tickets);

  await ctx.answerCbQuery(`Тикет #${ticketId} отозван!`).catch(() => {});

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n↩️ *СТАТУС: ОТОЗВАНО ИЗ БЭКЛОГА (переведен в «На проверке»)*`,
      { parse_mode: 'Markdown' }
    );
  } catch {
    ctx.reply(`↩️ Тикет *#${ticketId}* отозван из бэклога и возвращен в статус «На проверке».`, { parse_mode: 'Markdown' });
  }
});

bot.action('revoke_all_backlog', async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.').catch(() => {});
  }
  const tickets = loadTickets();
  const inBacklog = tickets.items.filter(t => t.status === 'APPROVED' || t.status === 'IN_PROGRESS');
  if (inBacklog.length === 0) {
    return ctx.answerCbQuery('В бэклоге нет задач для отзыва.').catch(() => {});
  }
  for (const t of inBacklog) {
    t.status = 'PENDING';
    delete t.approvedAt;
    delete t.pendingAiFix;
  }
  saveTickets(tickets);
  syncBacklog(tickets);

  await ctx.answerCbQuery(`Отозвано ${inBacklog.length} задач!`).catch(() => {});
  ctx.reply(
    `↩️ *Все задачи из бэклога (${inBacklog.length} шт.) успешно отозваны* и возвращены в статус «На проверке»!`,
    { parse_mode: 'Markdown', ...getAdminKeyboard() }
  );
});

bot.action(/^build_ticket:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  await ctx.answerCbQuery('Запускаю сборку релиза...');

  ctx.reply(`🔨 *Запускаю сборку релиза под тикет #${ticketId}...* Это займет 1-2 минуты.`, { parse_mode: 'Markdown' });

  const buildCmd = `cd ${PROJECT_DIR} && (git pull origin main 2>/dev/null || true) && npm run release:publish`;
  exec(buildCmd, async (err, stdout, stderr) => {
    if (err) {
      const errOut = (stderr || stdout || err.message).slice(-1500);
      return ctx.reply(`❌ *Сборка завершилась с ошибкой:*\n\`\`\`\n${errOut}\n\`\`\``, { parse_mode: 'Markdown' });
    }

    const tickets = loadTickets();
    const ticket = tickets.items.find(t => t.id === ticketId);
    if (ticket) {
      ticket.status = 'RELEASED';
      ticket.releasedAt = new Date().toLocaleString('ru-RU');
      saveTickets(tickets);
      syncBacklog(tickets);

      if (ticket.chatId) {
        bot.telegram.sendMessage(
          ticket.chatId,
          `🚀 *Отличные новости!*\n\n` +
          `Ваш тикет *#${ticketId}* успешно исправлен и вошел в свежий релиз DMTerm!\n\n` +
          `📥 *Скачать обновление:*\n👉 ${RELEASES_URL}\n\n` +
          `Спасибо за помощь в тестировании!`,
          { parse_mode: 'Markdown', disable_web_page_preview: true }
        ).catch(() => {});
      }

      // Broadcast to all users
      const authorTag = ticket.user?.username ? `@${ticket.user.username}` : (ticket.user?.fullName || 'Тестировщик');
      broadcastToAll(
        `🚀 *ВЫШЕЛ НОВЫЙ РЕЛИЗ DMTerm!*\n\n` +
        `✨ *Исправлено:* Тикет #${ticketId} (от ${authorTag})\n` +
        `📝 *Проблема:* ${ticket.text.slice(0, 200)}\n\n` +
        `📥 *Скачать обновление (.AppImage):*\n👉 ${RELEASES_URL}\n\n` +
        `Спасибо за помощь в тестировании!`,
        { parse_mode: 'Markdown', disable_web_page_preview: true },
        [ticket.userId, config.adminId]
      ).catch(() => {});
    }

    exec(`ls -lh ${PROJECT_DIR}/release/*.AppImage`, (lsErr, lsOut) => {
      const fileInfo = lsErr ? 'Сборка завершена, но не удалось найти .AppImage' : lsOut.trim();
      ctx.reply(
        `🎉 *Релиз успешно собран и тикет #${ticketId} закрыт!*\n\`\`\`\n${fileInfo}\n\`\`\`\nТестировщику отправлено уведомление со ссылкой на скачивание.`,
        { parse_mode: 'Markdown' }
      );
    });
  });
});

bot.action(/^fixed:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return ctx.answerCbQuery('Тикет не найден.');

  ticket.status = 'ALREADY_FIXED';
  ticket.closedAt = new Date().toLocaleString('ru-RU');
  saveTickets(tickets);

  await ctx.answerCbQuery('Помечено как уже исправлено');

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n✨ *СТАТУС: УЖЕ ИСПРАВЛЕНО В РЕЛИЗЕ*`,
      { parse_mode: 'Markdown' }
    );
  } catch {}

  if (ticket.chatId) {
    bot.telegram.sendMessage(
      ticket.chatId,
      `✨ *Информация по тикету #${ticketId}*\n\n` +
      `Эта проблема уже исправлена в актуальной версии DMTerm!\n\n` +
      `📥 *Скачать актуальный релиз:*\n👉 ${RELEASES_URL}\n\n` +
      `Пожалуйста, обновите приложение и проверьте. Спасибо за помощь!`,
      { parse_mode: 'Markdown', disable_web_page_preview: true }
    ).catch(() => {});
  }
});

bot.action(/^dup:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return ctx.answerCbQuery('Тикет не найден.');

  ticket.status = 'DUPLICATE';
  ticket.closedAt = new Date().toLocaleString('ru-RU');
  saveTickets(tickets);

  await ctx.answerCbQuery('Помечено как дубликат');

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n🔁 *СТАТУС: ДУБЛИКАТ (УЖЕ В РАБОТЕ)*`,
      { parse_mode: 'Markdown' }
    );
  } catch {}

  if (ticket.chatId) {
    bot.telegram.sendMessage(
      ticket.chatId,
      `🔁 *Информация по тикету #${ticketId}*\n\nСпасибо за внимательность! Этот баг уже был зафиксирован ранее и сейчас находится в работе у команды разработки.`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  }
});

bot.action(/^reject:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);

  if (!ticket) {
    return ctx.answerCbQuery('Тикет не найден.');
  }

  ticket.status = 'REJECTED';
  ticket.rejectedAt = new Date().toLocaleString('ru-RU');
  saveTickets(tickets);

  await ctx.answerCbQuery('Тикет отклонен.');

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n❌ *СТАТУС: ОТКЛОНЕНО*`,
      { parse_mode: 'Markdown' }
    );
  } catch {}

  // Notify tester
  if (ticket.chatId) {
    bot.telegram.sendMessage(
      ticket.chatId,
      `ℹ️ *Информация по тикету #${ticketId}*\n\nАдминистратор рассмотрел ваш запрос и отклонил его (возможно дубликат или поведение по дизайну).`,
      { parse_mode: 'Markdown' }
    ).catch(() => {});
  }
});

// Keyboard button handlers & functions
async function showFeed(ctx) {
  const tickets = loadTickets();
  if (tickets.items.length === 0) {
    return ctx.reply('📋 В общей ленте пока нет баг-репортов.', getMainKeyboard(ctx.from.id));
  }
  const last10 = tickets.items.slice(-10).reverse();
  let msg = `📢 *Общая лента багов и задач DMTerm:*\n\n`;
  for (const t of last10) {
    const icon = t.status === 'RELEASED' ? '🚀 В релизе' : t.status === 'READY_FOR_RELEASE' ? '✨ В git (ждет релиза)' : t.status === 'IN_PROGRESS' ? '⚙️ В разработке' : t.status === 'APPROVED' ? '🟢 В бэклоге' : t.status === 'ALREADY_FIXED' ? '✨ Исправлено' : t.status === 'DUPLICATE' ? '🔁 Дубликат' : t.status === 'REJECTED' ? '🔴 Отклонен' : '🟡 На проверке';
    const author = t.user?.username ? `@${t.user.username}` : (t.user?.fullName || 'Тестировщик');
    msg += `*#${t.id}* [${icon}] от ${author} (${t.createdAt})\n`;
    msg += `_${t.text.slice(0, 100).replace(/\n/g, ' ')}${t.text.length > 100 ? '...' : ''}_\n\n`;
  }
  msg += `💡 _Если вы столкнулись с уже описанной проблемой, создавать дубликат не требуется._`;
  ctx.reply(msg, { parse_mode: 'Markdown', ...getMainKeyboard(ctx.from.id) });
}

async function showReleases(ctx) {
  const tickets = loadTickets();
  const released = tickets.items.filter(t => t.status === 'RELEASED');
  let msg = `🚀 *История релизов и закрытых тикетов DMTerm*\n\n`;
  msg += `📥 *Актуальный релиз:* [Скачать на GitHub](${RELEASES_URL})\n\n`;
  if (released.length === 0) {
    msg += `_Пока нет тикетов со статусом релиз._`;
  } else {
    for (const t of released.slice(-10).reverse()) {
      const author = t.user?.username ? `@${t.user.username}` : (t.user?.fullName || 'Тестировщик');
      msg += `• *#${t.id}* от ${author} (${t.releasedAt || t.createdAt})\n`;
      msg += `  ${t.text.slice(0, 80).replace(/\n/g, ' ')}${t.text.length > 80 ? '...' : ''}\n\n`;
    }
  }
  ctx.reply(msg, { parse_mode: 'Markdown', disable_web_page_preview: true, ...getMainKeyboard(ctx.from.id) });
}

async function showMyTickets(ctx) {
  const tickets = loadTickets();
  const my = tickets.items.filter(t => t.userId === ctx.from.id);
  if (my.length === 0) {
    return ctx.reply(
      `📁 *У вас пока нет отправленных тикетов.*\n\n` +
      `Чтобы сообщить о баге, просто напишите в чат сообщение с описанием проблемы и прикрепите скриншот или лог!`,
      { parse_mode: 'Markdown', ...getMainKeyboard(ctx.from.id) }
    );
  }
  let msg = `📁 *Ваши тикеты (${my.length}):*\n\n`;
  for (const t of my.slice().reverse()) {
    const icon = t.status === 'RELEASED' ? '🚀 Исправлено в релизе' : t.status === 'READY_FOR_RELEASE' ? '✨ Исправлено в git (войдет в релиз)' : t.status === 'IN_PROGRESS' ? '⚙️ В разработке у ИИ' : t.status === 'APPROVED' ? '🟢 Одобрено в разработку' : t.status === 'ALREADY_FIXED' ? '✨ Уже было исправлено' : t.status === 'DUPLICATE' ? '🔁 Дубликат' : t.status === 'REJECTED' ? '🔴 Отклонено' : '🟡 На проверке';
    msg += `*#${t.id}* — ${icon}\n`;
    msg += `🕒 _${t.createdAt}_\n`;
    msg += `${t.text.slice(0, 100).replace(/\n/g, ' ')}${t.text.length > 100 ? '...' : ''}\n\n`;
  }
  ctx.reply(msg, { parse_mode: 'Markdown', ...getMainKeyboard(ctx.from.id) });
}

function showDownload(ctx) {
  ctx.reply(
    `📥 *Загрузка актуальной версии DMTerm*\n\n` +
    `Свежий бинарник (.AppImage) для Linux всегда доступен по ссылке:\n` +
    `👉 [GitHub Releases](${RELEASES_URL})\n\n` +
    `*Как запустить в Linux:*\n` +
    `\`chmod +x DMTerm-*.AppImage\`\n` +
    `\`./DMTerm-*.AppImage\``,
    { parse_mode: 'Markdown', disable_web_page_preview: true, ...getMainKeyboard(ctx.from.id) }
  );
}

function showHowToReport(ctx) {
  ctx.reply(
    `🐞 *Как сообщить о баге:*\n\n` +
    `1. Просто отправьте боту текст с описанием проблемы.\n` +
    `2. Прикрепите скриншот, видео или файл с логами.\n` +
    `3. Вы можете отправлять несколько сообщений подряд — бот автоматически сгруппирует их в единый тикет (пауза ${config.debounceSeconds} сек или команда /done).\n` +
    `4. Все сообщения попадут к разработчикам и появятся в общей ленте!`,
    { parse_mode: 'Markdown', ...getMainKeyboard(ctx.from.id) }
  );
}

function showPendingTickets(ctx) {
  if (ctx.from.id !== config.adminId) return;
  const tickets = loadTickets();
  const pending = tickets.items.filter(t => t.status === 'PENDING');
  if (pending.length === 0) {
    return ctx.reply('✅ Нет новых тикетов, ожидающих проверки.', getAdminKeyboard());
  }
  ctx.reply(`📋 *Новых тикетов на проверке: ${pending.length}*`, { parse_mode: 'Markdown' });
  for (const t of pending) {
    const author = t.user?.username ? `@${t.user.username}` : (t.user?.fullName || 'Аноним');
    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('✅ Одобрить и исправить через ИИ', `approve:${t.id}`)],
      [Markup.button.callback('📁 В бэклог (без ИИ)', `approve_manual:${t.id}`)],
      [Markup.button.callback('✨ Уже исправлено', `fixed:${t.id}`), Markup.button.callback('🔁 Дубликат', `dup:${t.id}`)],
      [Markup.button.callback('❌ Отклонить', `reject:${t.id}`)]
    ]);
    ctx.reply(
      `*Тикет #${t.id}* от ${author} (${t.createdAt}):\n\`\`\`\n${t.text}\n\`\`\``,
      { parse_mode: 'Markdown', ...keyboard }
    );
  }
}

function showBacklog(ctx) {
  const tickets = loadTickets();
  const approved = tickets.items.filter(t => t.status === 'APPROVED' || t.status === 'IN_PROGRESS');
  const released = tickets.items.filter(t => t.status === 'RELEASED');

  if (ctx.from.id !== config.adminId) {
    return ctx.reply(
      `📌 *Текущий бэклог задач DMTerm*\n\n` +
      `В разработке: *${approved.length}*\n` +
      `Выпущено в релиз: *${released.length}*\n\n` +
      (approved.length > 0 ? approved.map(t => `• *#${t.id}*: ${t.text.slice(0, 70)}`).join('\n') : '_Очередь задач пуста._'),
      { parse_mode: 'Markdown', ...getMainKeyboard(ctx.from.id) }
    );
  }

  if (approved.length === 0) {
    return ctx.reply(
      `📌 *Бэклог задач пуст.*\nВыпущено в релиз: *${released.length}* тикетов.`,
      getAdminKeyboard()
    );
  }

  ctx.reply(
    `📌 *Управление бэклогом задач (${approved.length} в очереди):*\nВы можете запустить ИИ-исправление, отозвать задачу обратно на рассмотрение или отклонить:`,
    { parse_mode: 'Markdown' }
  );

  for (const t of approved) {
    const author = t.user?.username ? `@${t.user.username}` : (t.user?.fullName || 'Тестировщик');
    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback(`🤖 Запустить ИИ #${t.id}`, `ai_fix:${t.id}`),
        Markup.button.callback(`↩️ Отозвать #${t.id}`, `revoke:${t.id}`)
      ],
      [
        Markup.button.callback(`❌ Отклонить #${t.id}`, `reject:${t.id}`)
      ]
    ]);
    ctx.reply(
      `*Тикет #${t.id}* от ${author} (${t.approvedAt || t.createdAt}):\n\`\`\`\n${t.text}\n\`\`\``,
      { parse_mode: 'Markdown', ...keyboard }
    );
  }

  const allActionsKeyboard = Markup.inlineKeyboard([
    [Markup.button.callback('↩️ Отозвать ВСЕ задачи из бэклога', 'revoke_all_backlog')]
  ]);
  ctx.reply('⚙️ *Массовые действия над бэклогом:*', { parse_mode: 'Markdown', ...allActionsKeyboard });
}

bot.command('revoke', async (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  const arg = ctx.message.text.split(/\s+/)[1]?.trim();
  const tickets = loadTickets();

  if (arg === 'all') {
    const inBacklog = tickets.items.filter(t => t.status === 'APPROVED' || t.status === 'IN_PROGRESS');
    for (const t of inBacklog) {
      t.status = 'PENDING';
      delete t.approvedAt;
      delete t.pendingAiFix;
    }
    saveTickets(tickets);
    syncBacklog(tickets);
    return ctx.reply(`↩️ Все задачи из бэклога (${inBacklog.length} шт.) отозваны в статус «На проверке».`, getAdminKeyboard());
  }

  const ticketId = Number(arg);
  if (!ticketId) {
    return ctx.reply('Использование: `/revoke <id>` (например `/revoke 5`) или `/revoke all`', { parse_mode: 'Markdown' });
  }
  const ticket = tickets.items.find(t => t.id === ticketId);
  if (!ticket) return ctx.reply(`Тикет #${ticketId} не найден.`);

  ticket.status = 'PENDING';
  delete ticket.approvedAt;
  delete ticket.pendingAiFix;
  saveTickets(tickets);
  syncBacklog(tickets);
  ctx.reply(`↩️ Тикет *#${ticketId}* отозван из бэклога и возвращен в статус «На проверке».`, { parse_mode: 'Markdown' });
});

async function showAIStatus(ctx) {
  if (ctx.from.id !== config.adminId) return;
  const t0 = Date.now();
  try {
    const res = await aiFixer.callAI([{ role: 'user', content: 'ping' }], config);
    const ms = Date.now() - t0;
    ctx.reply(
      `🤖 *Статус сервиса ИИ*\n\n` +
      `• Сервер: \`${config.aiBaseUrl}\`\n` +
      `• Модель: \`${config.aiModel}\`\n` +
      `• Статус: 🟢 В сети (пинг: ${ms}ms)\n\n` +
      `Для смены модели: \`/model <name>\``,
      { parse_mode: 'Markdown', ...getAdminKeyboard() }
    );
  } catch (err) {
    ctx.reply(
      `🤖 *Статус сервиса ИИ*\n\n` +
      `• Сервер: \`${config.aiBaseUrl}\`\n` +
      `• Модель: \`${config.aiModel}\`\n` +
      `• Статус: 🔴 Ошибка: ${err.message}`,
      { parse_mode: 'Markdown', ...getAdminKeyboard() }
    );
  }
}

async function runBuild(ctx) {
  if (ctx.from.id !== config.adminId) return;

  const tickets = loadTickets();
  const readyTickets = tickets.items.filter(t => t.status === 'READY_FOR_RELEASE');

  let intro = '🔨 *Запускаю сборку и публикацию релиза DMTerm...*\n_Это займет 1-2 минуты._\n\n';
  if (readyTickets.length > 0) {
    intro += `📦 *В этот релиз войдут исправленные задачи (${readyTickets.length} шт.):*\n` +
      readyTickets.map(t => `• #${t.id}: ${t.text.slice(0, 70)}`).join('\n') + '\n\n';
  } else {
    intro += `ℹ️ _Нет тикетов со статусом READY_FOR_RELEASE. Будет собран срез ветки main._\n\n`;
  }

  const statusMsg = await ctx.reply(intro, { parse_mode: 'Markdown' });

  try {
    const releaseRes = await aiFixer.publishBatchRelease(PROJECT_DIR);

    const now = new Date().toLocaleString('ru-RU');
    for (const t of readyTickets) {
      t.status = 'RELEASED';
      t.releasedAt = now;
      t.releaseVersion = releaseRes.newVer;
    }
    saveTickets(tickets);
    syncBacklog(tickets);

    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `🎉 *Релиз v${releaseRes.newVer} успешно собран и опубликован!*\n\n` +
      `📦 *Включено тикетов:* ${readyTickets.length}\n` +
      `💬 *Коммит:* \`${releaseRes.commitMsg}\`\n` +
      `📥 *Скачать (.AppImage):*\n👉 ${RELEASES_URL}`,
      { parse_mode: 'Markdown', disable_web_page_preview: true, ...getAdminKeyboard() }
    ).catch(() => {});

    // Notify authors of resolved tickets
    for (const t of readyTickets) {
      if (t.chatId) {
        bot.telegram.sendMessage(
          t.chatId,
          `🚀 *Отличные новости!*\n\nВаш тикет *#${t.id}* вошел в официальный релиз *v${releaseRes.newVer}* DMTerm!\n\n` +
          `📥 *Скачать обновление (.AppImage):*\n👉 ${RELEASES_URL}\n\nСпасибо за помощь в тестировании!`,
          { parse_mode: 'Markdown', disable_web_page_preview: true }
        ).catch(() => {});
      }
    }

    // Broadcast to all users
    if (readyTickets.length > 0) {
      let bMsg = `🚀 *ВЫШЕЛ НОВЫЙ РЕЛИЗ DMTerm v${releaseRes.newVer}!*\n\n` +
        `✨ *В релиз вошли исправления (${readyTickets.length}):*\n`;
      for (const t of readyTickets) {
        const author = t.user?.username ? `@${t.user.username}` : (t.user?.fullName || 'Тестировщик');
        bMsg += `• *#${t.id}* (${author}): ${t.text.slice(0, 90)}\n`;
      }
      bMsg += `\n📥 *Скачать обновление (.AppImage):*\n👉 ${RELEASES_URL}\n\nСпасибо всем за тестирование!`;

      broadcastToAll(
        bMsg,
        { parse_mode: 'Markdown', disable_web_page_preview: true },
        [config.adminId]
      ).catch(() => {});
    } else {
      broadcastToAll(
        `🚀 *ВЫШЕЛ НОВЫЙ РЕЛИЗ DMTerm v${releaseRes.newVer}!*\n\n📥 *Скачать обновление (.AppImage):*\n👉 ${RELEASES_URL}`,
        { parse_mode: 'Markdown', disable_web_page_preview: true },
        [config.adminId]
      ).catch(() => {});
    }
  } catch (err) {
    console.error('[bot] Release build error:', err);
    await bot.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `❌ *Ошибка сборки или публикации релиза:*\n\`\`\`\n${(err.stderr || err.stdout || err.message || '').slice(-1500)}\n\`\`\``,
      { parse_mode: 'Markdown', ...getAdminKeyboard() }
    ).catch(() => {});
  }
}

bot.action('build_now', async (ctx) => {
  await ctx.answerCbQuery('Запускаю сборку релиза...').catch(() => {});
  await runBuild(ctx);
});

function showServerStatus(ctx) {
  if (ctx.from.id !== config.adminId) return;
  exec('uptime && free -h && df -h /', (err, stdout) => {
    if (err) return ctx.reply(`Ошибка: ${err.message}`);
    ctx.reply(`📊 *Статус сервера:*\n\`\`\`\n${stdout}\n\`\`\``, { parse_mode: 'Markdown', ...getAdminKeyboard() });
  });
}

// Register keyboard button listeners
bot.hears('📢 Общая лента багов', showFeed);
bot.hears('🚀 Что нового (Релизы)', showReleases);
bot.hears('📁 Мои тикеты', showMyTickets);
bot.hears('📥 Скачать DMTerm', showDownload);
bot.hears('🐞 Как сообщить о баге', showHowToReport);
bot.hears('📋 Новые тикеты', showPendingTickets);
bot.hears('📌 Бэклог задач', showBacklog);
bot.hears('🤖 Статус ИИ', showAIStatus);
bot.hears('🔨 Собрать релиз', runBuild);
bot.hears('📊 Сервер и память', showServerStatus);
bot.hears('👤 Меню тестировщика', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  ctx.reply(
    `👤 *Режим тестировщика активирован:*\nВы видите кнопки так, как их видят обычные пользователи.\nДля возврата в админку нажмите «👑 Панель администратора».`,
    { parse_mode: 'Markdown', ...getUserKeyboard(true) }
  );
});
bot.hears('👑 Панель администратора', (ctx) => {
  if (ctx.from.id !== config.adminId) return;
  ctx.reply(
    `👑 *Панель администратора активирована.*`,
    { parse_mode: 'Markdown', ...getAdminKeyboard() }
  );
});

// Also register aliases commands
bot.command('feed', showFeed);
bot.command('releases', showReleases);
bot.command('mytickets', showMyTickets);
bot.command('download', showDownload);

const MENU_BUTTONS = [
  '📢 Общая лента багов',
  '🚀 Что нового (Релизы)',
  '📁 Мои тикеты',
  '📥 Скачать DMTerm',
  '🐞 Как сообщить о баге',
  '📋 Новые тикеты',
  '📌 Бэклог задач',
  '🤖 Статус ИИ',
  '🔨 Собрать релиз',
  '📊 Сервер и память',
  '👤 Меню тестировщика',
  '👑 Панель администратора'
];

// Message handlers
bot.on('text', (ctx) => {
  const text = ctx.message.text;
  if (text.startsWith('/') || MENU_BUTTONS.includes(text.trim())) return;
  const fwd = extractForwardHeader(ctx.message);
  const fullText = fwd ? `${fwd}\n${text}` : text;
  handleIncomingMessage(ctx, fullText);
});

bot.on('photo', (ctx) => {
  const photos = ctx.message.photo;
  const bestPhoto = photos[photos.length - 1];
  const fwd = extractForwardHeader(ctx.message);
  let caption = ctx.message.caption || null;
  if (fwd) caption = caption ? `${fwd}\n${caption}` : fwd;
  handleIncomingMessage(ctx, caption, bestPhoto.file_id, null);
});

bot.on('document', (ctx) => {
  const doc = ctx.message.document;
  const fwd = extractForwardHeader(ctx.message);
  let caption = ctx.message.caption || null;
  if (fwd) caption = caption ? `${fwd}\n${caption}` : fwd;
  handleIncomingMessage(ctx, caption, null, {
    fileId: doc.file_id,
    fileName: doc.file_name,
    mimeType: doc.mime_type
  });
});

bot.on('video', (ctx) => {
  const video = ctx.message.video;
  const fwd = extractForwardHeader(ctx.message);
  let caption = ctx.message.caption || null;
  if (fwd) caption = caption ? `${fwd}\n${caption}` : fwd;
  handleIncomingMessage(ctx, caption, null, {
    fileId: video.file_id,
    fileName: video.file_name || 'video.mp4',
    mimeType: video.mime_type
  });
});

bot.catch((err, ctx) => {
  console.error(`[bot] Telegraf error for ${ctx.updateType}:`, err);
});

console.log('[bot] Starting Telegram Feedback Bot...');
bot.telegram.deleteMyCommands().catch(() => {});

bot.launch(() => {
  console.log('[bot] Telegram Feedback Bot successfully started and polling!');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
