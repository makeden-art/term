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

// Update ticket #85
if (fs.existsSync(TICKETS_FILE)) {
  const data = JSON.parse(fs.readFileSync(TICKETS_FILE, "utf8"));
  const items = Array.isArray(data) ? data : data.items || [];
  const t85 = items.find((t) => t.id === 85);
  if (t85) {
    t85.status = "RELEASED";
    t85.releasedAt = new Date().toISOString();
    t85.releaseVersion = "0.1.48";
    fs.writeFileSync(TICKETS_FILE, JSON.stringify(data, null, 2), "utf8");
    console.log("Ticket #85 marked as RELEASED in tickets.json");
  } else {
    console.warn("Ticket #85 not found in tickets.json");
  }
}

const msg = 
`🎉 <b>Вышел хотфикс DMTerm v0.1.48!</b>

Исправлена критическая ошибка отображения экрана терминала (Тикет #85):

⚡️ <b>Исправление терминала (Тикет #85):</b>
• <b>Восстановлен вывод на экран:</b> устранено преждевременное прерывание обработчика потока PTY данных при активном шелле. Ранее из-за раннего выхода данные поступали во внутренний журнал логов сессии, но не передавались на отрисовку в XTerm UI, приводя к черному экрану.
• Теперь весь входящий поток данных терминала гарантированно и непрерывно доставляется в графический интерфейс при любом статусе авторизации.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.5:8080/DMTerm-0.1.48-x86_64.AppImage">DMTerm-0.1.48-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.5:8080/DMTerm-0.1.48-x64.exe">DMTerm-0.1.48-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.5:8080/">http://192.168.88.5:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.5:8080/DMTerm-0.1.48-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &</code>

Спасибо за оперативный репорт!`;

async function notify() {
  try {
    await bot.telegram.sendMessage(438618252, msg, { parse_mode: "HTML", disable_web_page_preview: true });
    console.log("Notification sent to Vladimir (438618252)");
  } catch (e) {
    console.error("Error sending to Vladimir:", e.message);
  }

  if (config.adminId) {
    try {
      await bot.telegram.sendMessage(config.adminId, msg, { parse_mode: "HTML", disable_web_page_preview: true });
      console.log("Notification sent to Admin (" + config.adminId + ")");
    } catch (e) {
      console.error("Error sending to Admin:", e.message);
    }
  }
}

await notify();
console.log("Done.");
process.exit(0);
