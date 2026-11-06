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

const targetIds = [83];
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (targetIds.includes(t.id)) {
    t.status = "RELEASED";
    t.releaseVersion = "0.1.44";
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), "utf8");
console.log(`Updated tickets: ${updatedTicketIds.join(", ")} to RELEASED v0.1.44`);

async function notify() {
  const msg = 
`🎉 <b>Вышел релиз DMTerm v0.1.44!</b>

Реализованы все замечания и улучшения по <b>Тикету #83</b>:

1️⃣ <b>Верхнее меню в светлой теме:</b>
• Исправлен контраст выпадающих меню сверху («Файл», «Правка», «Вид», «Окно», «Связка ключей», «Настройки», «Справка»).
• Текст пунктов меню теперь отображается чётким тёмным цветом на непрозрачном белом фоне с плавной подсветкой при наведении.

2️⃣ <b>Правая боковая панель (SFTP, Логи, Команды):</b>
• Исправлен цвет шрифта вертикальных кнопок («Команды», «SFTP», «Логи») и переключателя темы.
• В светлой теме текст стал тёмным и контрастным, с улучшенным выделением активного состояния.

3️⃣ <b>Светлая тема в защищённом журнале сессий (Логах):</b>
• В светлой теме окно просмотра логов теперь имеет чистый белый фон, а текст вывода терминала отображается глубоким чёрным контрастным шрифтом.
• Список сессий слева оформлен в светлом стиле с отчётливым выделением выбранных записей.

4️⃣ <b>Устранение наложения текста при раскрытии логов на весь экран:</b>
• Окно журнала сессий переведено на непрозрачные подложки во всех режимах (обычный и полноэкранный).
• Ветки с хостами и сайдбар больше не просвечивают и не накладываются на текст логов при разворачивании на весь экран.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.44-x86_64.AppImage">DMTerm-0.1.44-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.44-x64.exe">DMTerm-0.1.44-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.44-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>

Спасибо за подробный багрепорт со скриншотами!`;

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
