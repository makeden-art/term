import fs from "node:fs";
import path from "node:path";
import { Telegraf } from "telegraf";
import { HttpsProxyAgent } from "https-proxy-agent";

const CONFIG_PATH = "/root/feedback-bot/config.json";

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, { telegram: { agent } });

async function notify() {
  const msg = 
`🎉 <b>Вышел релиз DMTerm v0.1.39!</b>

🇷🇺/🇬🇧 <b>Двуязычный интерфейс (Русский и English):</b>
• <b>Быстрое переключение:</b> в правой части верхнего меню добавлена кнопка <b>«🇷🇺 RU / 🇬🇧 EN»</b> — язык интерфейса переключается мгновенно в один клик без перезапуска приложения.
• Также выбор языка доступен в меню <b>«Настройки» → «Язык / Language»</b>.
• <b>Полная локализация:</b> переведены верхнее меню, боковая панель, контекстные меню хостов и веток, настройки активной сессии, модальные окна ключей и профилей (Identities), панель команд и логи.
• Языковые предпочтения автоматически сохраняются при перезапусках.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.39-x86_64.AppImage">DMTerm-0.1.39-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.39-x64.exe">DMTerm-0.1.39-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.39-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>`;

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
