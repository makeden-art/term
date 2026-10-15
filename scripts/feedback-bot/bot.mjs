import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { Telegraf, Markup } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const CONFIG_PATH = process.env.CONFIG_PATH || '/root/feedback-bot/config.json';
const DATA_DIR = process.env.DATA_DIR || '/root/feedback-bot/data';
const TICKETS_FILE = path.resolve(DATA_DIR, 'tickets.json');
const BACKLOG_MD = process.env.BACKLOG_MD || '/root/dmterm/feedback/backlog.md';
const PROJECT_DIR = process.env.PROJECT_DIR || '/root/dmterm';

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
    debounceSeconds: Number(fileConfig.debounceSeconds || process.env.DEBOUNCE_SECONDS || 45)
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
  const now = new Date().toLocaleString('ru-RU');

  let md = '# Бэклог задач и баг-репортов DMTerm\n\n';
  md += `> Автоматически формируется Telegram-ботом обратной связи.\n`;
  md += `> Последнее обновление: ${now}\n\n`;

  if (approved.length === 0) {
    md += '_Нет одобренных задач в очереди._\n';
  } else {
    for (const t of approved) {
      const author = t.user?.username ? `@${t.user.username}` : (t.user?.first_name || 'Аноним');
      md += `### [#${t.id}] Баг-репорт от ${author} (${t.createdAt})\n`;
      md += `- **Автор:** ${author} (ID: \`${t.userId}\`)\n`;
      md += `- **Статус:** 🟢 Одобрено (В очереди на разработку)\n`;
      if (t.mediaSummary) {
        md += `- **Вложения:** ${t.mediaSummary}\n`;
      }
      md += `\n**Описание:**\n\`\`\`\n${t.text.trim()}\n\`\`\`\n\n`;
      md += '---\n\n';
    }
  }

  try {
    fs.writeFileSync(BACKLOG_MD, md, 'utf8');
    console.log(`[bot] Backlog updated: ${approved.length} approved tickets.`);
  } catch (err) {
    console.error('[bot] Failed to write backlog.md:', err.message);
  }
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
          Markup.button.callback('✅ Одобрить в бэклог', `approve:${ticketId}`),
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
  if (!buf.notified && userId !== config.adminId) {
    buf.notified = true;
    ctx.reply(
      `📥 *Сообщение добавлено в черновик тикета.*\n\n` +
      `Вы можете отправить еще скриншоты, логи или комментарии. Бот автоматически объединит всё в один тикет через ${config.debounceSeconds} секунд молчания.\n` +
      `Или отправьте /done, чтобы отправить сразу.`,
      { parse_mode: 'Markdown' }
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
      `Теперь вам будут приходить все тикеты от тестировщиков с кнопками одобрения.\n\n` +
      `*Доступные команды:*\n` +
      `• /tickets — Список последних тикетов\n` +
      `• /backlog — Состояние бэклога\n` +
      `• /build — Собрать свежий релиз DMTerm на этой ВМ\n` +
      `• /status — Состояние сервера и диска`,
      { parse_mode: 'Markdown' }
    );
  }

  if (ctx.from.id === config.adminId) {
    return ctx.reply(
      `👋 *Панель администратора DMTerm*\n\n` +
      `Команды:\n` +
      `• /tickets — Список последних тикетов\n` +
      `• /backlog — Состояние бэклога\n` +
      `• /build — Собрать свежий релиз DMTerm на этой ВМ\n` +
      `• /status — Состояние сервера и диска`,
      { parse_mode: 'Markdown' }
    );
  }

  ctx.reply(
    `👋 *Привет! Это бот сбора обратной связи DMTerm.*\n\n` +
    `Опишите проблему, прикрепите скриншоты, видео или файлы логов.\n` +
    `Вы можете отправить несколько сообщений подряд — бот сгруппирует их в единый тикет (ожидание ${config.debounceSeconds} сек или команда /done).\n\n` +
    `После проверки тикет попадет напрямую к разработчикам!`,
    { parse_mode: 'Markdown' }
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
    const icon = t.status === 'APPROVED' ? '🟢 Одобрен' : t.status === 'REJECTED' ? '🔴 Отклонен' : '🟡 На проверке';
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
  ctx.reply(
    `📌 *Текущий бэклог DMTerm*\n\n` +
    `Одобренных задач в очереди: *${approved.length}*\n` +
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

  const buildCmd = `cd ${PROJECT_DIR} && git pull origin main && npm run release`;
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

// Inline action callbacks
bot.action(/^approve:(\d+)$/, async (ctx) => {
  if (ctx.from.id !== config.adminId) {
    return ctx.answerCbQuery('У вас нет прав для этого действия.');
  }
  const ticketId = Number(ctx.match[1]);
  const tickets = loadTickets();
  const ticket = tickets.items.find(t => t.id === ticketId);

  if (!ticket) {
    return ctx.answerCbQuery('Тикет не найден.');
  }

  ticket.status = 'APPROVED';
  ticket.approvedAt = new Date().toLocaleString('ru-RU');
  saveTickets(tickets);
  syncBacklog(tickets);

  await ctx.answerCbQuery('Тикет одобрен!');

  try {
    await ctx.editMessageText(
      ctx.callbackQuery.message.text + `\n\n✅ *СТАТУС: ОДОБРЕНО И ДОБАВЛЕНО В БЭКЛОГ*`,
      { parse_mode: 'Markdown' }
    );
  } catch {}

  // Notify tester
  if (ticket.chatId) {
    bot.telegram.sendMessage(
      ticket.chatId,
      `🎉 *Отличные новости!*\n\nВаш тикет *#${ticketId}* был одобрен администратором и добавлен в бэклог задач DMTerm.\nСпасибо за помощь в тестировании!`,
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

// Message handlers
bot.on('text', (ctx) => {
  const text = ctx.message.text;
  if (text.startsWith('/')) return; // handled by commands
  handleIncomingMessage(ctx, text);
});

bot.on('photo', (ctx) => {
  const photos = ctx.message.photo;
  const bestPhoto = photos[photos.length - 1];
  const caption = ctx.message.caption || null;
  handleIncomingMessage(ctx, caption, bestPhoto.file_id, null);
});

bot.on('document', (ctx) => {
  const doc = ctx.message.document;
  const caption = ctx.message.caption || null;
  handleIncomingMessage(ctx, caption, null, {
    fileId: doc.file_id,
    fileName: doc.file_name,
    mimeType: doc.mime_type
  });
});

bot.on('video', (ctx) => {
  const video = ctx.message.video;
  const caption = ctx.message.caption || null;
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
bot.launch(() => {
  console.log('[bot] Telegram Feedback Bot successfully started and polling!');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
