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

const targetIds = [82];
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (targetIds.includes(t.id)) {
    t.status = "RELEASED";
    t.releaseVersion = "0.1.43";
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), "utf8");
console.log(`Updated tickets: ${updatedTicketIds.join(", ")} to RELEASED v0.1.43`);

async function notify() {
  const msg = 
`🎉 <b>Вышел hotfix-релиз DMTerm v0.1.43!</b>

Устранена критическая ошибка по <b>Тикету #82</b>:

🔧 <b>Исправление ошибки запуска мультисерверных вкладок и рабочих пространств:</b>
• Устранено исключение <code>Renderer error: Uncaught TypeError: n is not a function</code>, возникавшее при открытии нескольких серверов в одном окне (mux-группы) или при запуске рабочих пространств.
• Ошибка была вызвана конфликтом функции локализации <code>t(...)</code> с переменной итератора вкладок в интерфейсе.
• Теперь запуск нескольких серверов в одном окне, переключение раскладок и запуск рабочих пространств работают стабильно.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.43-x86_64.AppImage">DMTerm-0.1.43-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.43-x64.exe">DMTerm-0.1.43-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.43-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>

Спасибо за оперативный багрепорт!`;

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
