import fs from 'node:fs';
import path from 'node:path';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { execSync } from 'node:child_process';

const CONFIG_PATH = '/root/feedback-bot/config.json';
const DATA_DIR = '/root/feedback-bot/data';
const TICKETS_FILE = path.resolve(DATA_DIR, 'tickets.json');
const BACKLOG_MD = '/root/dmterm/feedback/backlog.md';
const RELEASES_URL = 'https://github.com/makeden-art/term/releases/latest';

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, { telegram: { agent } });

const tickets = JSON.parse(fs.readFileSync(TICKETS_FILE, 'utf8'));
const now = new Date().toLocaleString('ru-RU');

// Mark tickets #24 to #32 as RELEASED with version 0.1.20
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (t.id >= 24 && t.id <= 32) {
    t.status = 'RELEASED';
    t.releaseVersion = '0.1.20';
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), 'utf8');
console.log(`Updated tickets: ${updatedTicketIds.join(', ')} to RELEASED v0.1.20`);

// Sync backlog.md
const approved = tickets.items.filter(t => t.status === 'APPROVED');
const released = tickets.items.filter(t => t.status === 'RELEASED');

let md = '# Бэклог задач и баг-репортов DMTerm\n\n';
md += `> Автоматически формируется Telegram-ботом обратной связи.\n`;
md += `> Последнее обновление: ${now}\n\n`;

md += '## 🟢 Задачи в очереди на разработку\n\n';
if (approved.length === 0) {
  md += '_Нет задач в очереди на разработку. Все задачи выполнены!_\n\n';
} else {
  for (const t of approved) {
    const author = t.user?.username ? `@${t.user.username}` : (t.user?.first_name || 'Аноним');
    md += `### [#${t.id}] ${author} (${t.createdAt})\n`;
    md += `- **Автор:** ${author} (ID: \`${t.userId}\`)\n`;
    md += `- **Статус:** 🟢 Одобрено\n`;
    md += `\n**Описание:**\n\`\`\`\n${(t.text || '').trim()}\n\`\`\`\n\n---\n\n`;
  }
}

if (released.length > 0) {
  md += '## 🚀 Исправлено и включено в релиз\n\n';
  for (const t of released.sort((a,b) => b.id - a.id)) {
    const author = t.user?.username ? `@${t.user.username}` : (t.user?.first_name || 'Аноним');
    md += `### [#${t.id}] ${author} (Релиз: ${t.releaseVersion || t.releasedAt || t.createdAt})\n`;
    md += `- **Статус:** 🚀 Выпущено в релиз (${t.releaseVersion || 'v0.1.20'})\n`;
    md += `\n**Описание:**\n\`\`\`\n${(t.text || '').trim()}\n\`\`\`\n\n---\n\n`;
  }
}

fs.writeFileSync(BACKLOG_MD, md, 'utf8');
console.log('Backlog updated.');

// Commit & push backlog.md in repo
try {
  execSync('git add feedback/backlog.md && git commit -m "docs(backlog): update backlog for v0.1.20 release" && git push origin main', {
    cwd: '/root/dmterm',
    stdio: 'inherit'
  });
  console.log('Backlog committed and pushed to git.');
} catch (e) {
  console.error('Git push error:', e.message);
}

// Send notifications
async function notify() {
  const testerMsg = 
`🎉 *Вышел релиз DMTerm v0.1.20!*

Все ваши задачи и предложения (#24 — #32) успешно реализованы:

✨ *Что нового:*
• *#24* — Исправлена ошибка создания папки в SFTP (замена prompt на встроенное модальное окно).
• *#25* — Размытие фона (blur) при вводе мастер-пароля. При нажатии «Позже» доступен только локальный терминал, список и дерево серверов скрыты до разблокировки.
• *#26* — Удаление ветки серверов с подтверждением: требуется ввести точное имя удаляемой ветки перед подтверждением удаления.
• *#27* — Переименована «Новая сессия» в «Новый хост», добавлен выбор SSH-ключа из директории пользователя (\`~/.ssh\`).
• *#28* — Новое верхнее меню «Keychain»: просмотр ключей в \`~/.ssh\`, создание нового SSH-ключа (\`ssh-keygen\`), управление пользователями (Identities) и быстрый выбор пользователя/ключа при создании нового хоста.
• *#29* — Новое верхнее меню «Settings»: смена мастер-пароля, автоблокировка экрана по таймеру и немедленная блокировка.
• *#30* — Исправлен Drag & Drop перетаскивания хоста на область терминала для быстрого разделения экрана (справа/снизу).
• *#31* — Значок Broadcast input заменен на значок разветвления потока. Добавлены горячие клавиши: \`Ctrl + Alt + B\` (синхронный ввод) и \`Ctrl + Alt + M\` (Focus Mode) с подсказками в панели.
• *#32* — Исправлен запуск «Мульти режим» из контекстного меню ветки серверов.

📥 *Скачать свежее обновление (.AppImage):*
👉 [GitHub Releases v0.1.20](${RELEASES_URL})

⚡️ *Быстрое обновление в одну строку в терминале Linux (Astra/Debian/Ubuntu):*
\`\`\`bash
curl -fSL https://github.com/makeden-art/term/releases/download/v0.1.20/DMTerm.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &
\`\`\`

Спасибо за ваше тестирование и ценные предложения!`;

  try {
    await bot.telegram.sendMessage(438618252, testerMsg, { parse_mode: 'Markdown', disable_web_page_preview: true });
    console.log('Notification sent to Vladimir (438618252)');
  } catch (e) {
    console.error('Error sending to Vladimir:', e.message);
  }

  if (config.adminId) {
    try {
      await bot.telegram.sendMessage(config.adminId, testerMsg, { parse_mode: 'Markdown', disable_web_page_preview: true });
      console.log('Notification sent to Admin');
    } catch (e) {
      console.error('Error sending to Admin:', e.message);
    }
  }
}

await notify();
console.log('Done.');
process.exit(0);
