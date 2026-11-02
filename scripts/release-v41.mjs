import fs from "node:fs";
import path from "node:path";
import { Telegraf } from "telegraf";
import { HttpsProxyAgent } from "https-proxy-agent";

const CONFIG_PATH = "/root/feedback-bot/config.json";
const DATA_DIR = "/root/feedback-bot/data";
const TICKETS_FILE = path.resolve(DATA_DIR, "tickets.json");

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, { telegram: { agent } });

const tickets = JSON.parse(fs.readFileSync(TICKETS_FILE, "utf8"));
const now = new Date().toLocaleString("ru-RU");

const targetIds = [78];
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (targetIds.includes(t.id)) {
    t.status = "RELEASED";
    t.releaseVersion = "0.1.41";
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), "utf8");
console.log(`Updated tickets: ${updatedTicketIds.join(", ")} to RELEASED v0.1.41`);

async function notify() {
  const msg = 
`🎉 <b>Вышел релиз DMTerm v0.1.41!</b>

В этом обновлении устранены проблемы из <b>Тикета #78</b>:

🛡 <b>Исправление загрузки существующей конфигурации и входа в приложение:</b>
• Устранена ошибка чтения файлов при запуске (<code>Cannot read properties of undefined</code>), из-за которой приложение не видело существующий конфиг и ошибочно запрашивало создание нового мастер-пароля.
• Существующая конфигурация, все группы хостов, сессии, воркспейсы и мастер-пароль теперь считываются корректно при первом старте.
• Расширен поиск сохранённых данных: сканируются все возможные пути хранения и резервные копии (<code>.bak</code>, <code>.backup-*</code>) из предыдущих версий.
• Исправлена блокировка <code>vault exists</code>: создание и разблокировка хранилища работают штатно.

🪟 <b>Устранено дублирование окна и цифра «&lt;2&gt;» в заголовке:</b>
• Внедрён механизм Single Instance Lock: приложение контролирует единственный экземпляр. При повторном клике фокус переводится на уже открытое окно, исключая появление второго процесса и суффикса <code>&lt;2&gt;</code> от оконного менеджера.
• Реализовано корректное закрытие всех фоновых процессов терминала при выходе из программы.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.41-x86_64.AppImage">DMTerm-0.1.41-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.41-x64.exe">DMTerm-0.1.41-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.41-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>

Спасибо за оперативное сообщение о проблеме!`;

  const recipients = [438618252, config.adminId].filter(Boolean);
  for (const chatId of recipients) {
    try {
      await bot.telegram.sendMessage(chatId, msg, { parse_mode: "HTML", disable_web_page_preview: true });
      console.log(`Notification sent to ${chatId}`);
    } catch (e) {
      console.error(`Error sending to ${chatId}:`, e.message);
    }
  }
}

await notify();
console.log("Done.");
process.exit(0);
