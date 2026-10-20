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

// Mark tickets #46 to #48 as RELEASED with version 0.1.23
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (t.id >= 46 && t.id <= 48) {
    t.status = 'RELEASED';
    t.releaseVersion = '0.1.23';
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), 'utf8');
console.log(`Updated tickets: ${updatedTicketIds.join(', ')} to RELEASED v0.1.23`);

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
    md += `- **Статус:** 🚀 Выпущено в релиз (${t.releaseVersion || 'v0.1.23'})\n`;
    md += `\n**Описание:**\n\`\`\`\n${(t.text || '').trim()}\n\`\`\`\n\n---\n\n`;
  }
}

fs.writeFileSync(BACKLOG_MD, md, 'utf8');
console.log('Backlog updated.');

// Commit & push backlog.md in repo
try {
  execSync('git add feedback/backlog.md && git commit -m "docs(backlog): update backlog for v0.1.23 release" && git push origin main', {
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
`🎉 *Вышел релиз DMTerm v0.1.23!*

Все новые задачи (#46 — #48) успешно реализованы:

✨ *Что нового:*
• *#46* — Исправлен экспорт конфигурации в JSON на Linux: окно сохранения теперь корректно привязывается к главному окну приложения, гарантированно используется абсолютный путь (папка «Загрузки»/домашняя директория) и расширение \`.json\`, добавлено всплывающее уведомление о статусе или ошибке.
• *#47* — Вместо надписи «SSH tabs + SFTP» в сайдбаре добавлено быстрое поле поиска по всем серверам, группам и рабочим пространствам. При вводе поискового запроса найденные группы и ветки серверов автоматически раскрываются.
• *#48* — Полностью исправлен Drag & Drop:
  1. Исправлено перетаскивание хостов из левого сайдбара на терминал (подтягиваются пароли из vault/сессии, терминал корректно разделяется).
  2. Исправлено перетаскивание хостов из сайдбара на вкладки в верхней панели (добавление сервера во вкладку).
  3. Восстановлено привычное перетаскивание и смена порядка вкладок (reorder) в верхнем баре без случайного сплита/объединения.
  4. Перетаскивание вкладки на терминал теперь корректно находит целевую вкладку и выполняет сплит.

📥 *Скачать обновление (.AppImage):*
👉 [GitHub Releases v0.1.23](${RELEASES_URL})

⚡️ *Быстрое обновление в терминале Linux:*
\`\`\`bash
curl -fSL https://github.com/makeden-art/term/releases/download/v0.1.23/DMTerm.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &
\`\`\`

Спасибо за тестирование!`;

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
