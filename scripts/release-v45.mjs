import fs from "node:fs";
import { Telegraf } from "telegraf";
import { HttpsProxyAgent } from "https-proxy-agent";

const CONFIG_PATH = "/root/feedback-bot/config.json";

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, { telegram: { agent } });

async function notify() {
  const msg = 
`🎉 <b>Вышел hotfix-релиз DMTerm v0.1.45!</b>

Дополнительные исправления оформления в светлой теме:

1️⃣ <b>Кнопка «Локальный терминал» в сайдбаре:</b>
• Исправлен цвет названия «Локальный терминал» в светлой теме — теперь отображается чётким тёмным шрифтом с контрастной рамкой и мягкой подсветкой при наведении.

2️⃣ <b>Выпадающие списки (окна выбора):</b>
• Устранена излишняя белизна (засвет) выпадающих списков выбора профилей пользователей (Identities), сессий tmux и метода авторизации.
• Окна выбора теперь аккуратно гармонируют с остальными полями ввода, а открывающиеся списки остаются чистыми и контрастными.

3️⃣ <b>Цветовая гамма терминала в светлой теме:</b>
• Фон терминала переведён на нейтральный мягкий светлый оттенок (#f8fafc) с глубоким тёмным текстом (#0f172a).

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.45-x86_64.AppImage">DMTerm-0.1.45-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.45-x64.exe">DMTerm-0.1.45-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.45-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>`;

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
