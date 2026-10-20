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

// Mark ticket #49 as RELEASED with version 0.1.24
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (t.id === 49) {
    t.status = 'RELEASED';
    t.releaseVersion = '0.1.24';
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), 'utf8');
console.log(`Updated tickets: ${updatedTicketIds.join(', ')} to RELEASED v0.1.24`);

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
    md += `- **Статус:** 🚀 Выпущено в релиз (${t.releaseVersion || 'v0.1.24'})\n`;
    md += `\n**Описание:**\n\`\`\`\n${(t.text || '').trim()}\n\`\`\`\n\n---\n\n`;
  }
}

fs.writeFileSync(BACKLOG_MD, md, 'utf8');
console.log('Backlog updated.');

// Commit & push backlog.md in repo
try {
  execSync('git add feedback/backlog.md && git commit -m "docs(backlog): update backlog for v0.1.24 release" && git push origin main', {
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
`🎉 *Вышел хотфикс DMTerm v0.1.24!*

✨ *Что исправлено:*
• *#49* — Устранена критическая ошибка инициализации приложения (\`Uncaught ReferenceError: Cannot access 'Ur' before initialization\`), возникавшая из-за порядка объявления состояния рабочих пространств в блоке поиска. Приложение снова запускается штатно.

📥 *Скачать обновление (.AppImage):*
👉 [GitHub Releases v0.1.24](${RELEASES_URL})

⚡️ *Быстрое обновление в терминале Linux:*
\`\`\`bash
curl -fSL https://github.com/makeden-art/term/releases/download/v0.1.24/DMTerm.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &
\`\`\`

Спасибо за оперативный баг-репорт!`;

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
