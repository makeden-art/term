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

const targetIds = [81];
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (targetIds.includes(t.id)) {
    t.status = "RELEASED";
    t.releaseVersion = "0.1.42";
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), "utf8");
console.log(`Updated tickets: ${updatedTicketIds.join(", ")} to RELEASED v0.1.42`);

async function notify() {
  const msg = 
`🎉 <b>Вышел релиз DMTerm v0.1.42!</b>

Реализованы все пожелания из <b>Тикета #81</b>:

1️⃣ <b>Массовый экспорт логов:</b>
• В окне «Защищённый журнал сессий» добавлена кнопка <b>«📥 Экспорт выбранных (N)»</b> рядом с удалением.
• Позволяет в один клик выгрузить все выбранные журналы в единый структурированный текстовый файл с понятными разделителями и метаданными сессий.

2️⃣ <b>Тёмное оформление выпадающих списков:</b>
• Исправлена контрастность в меню выбора сохранённых профилей (Identities), SSH-ключей и таймаутов в Linux.
• Списки раскрываются в тёмном стиле (<code>#121824</code>) с чётким белым текстом без светло-серых засветов.

3️⃣ <b>Оптимизация ширины верхних меню:</b>
• Меню «Файл», «Настройки», «Вид» и др. приведены к компактному оптимальному размеру (как у контекстного меню веток), без лишней пустой области справа.

4️⃣ <b>Переподключение группы хостов во вкладке:</b>
• В заголовок объединённых вкладок (mux) рядом с иконкой ориентации сетки (<code>⊞</code>) добавлена кнопка <b>«🔄»</b> для быстрого переподключения всех сессий данной группы в один клик.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.42-x86_64.AppImage">DMTerm-0.1.42-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.42-x64.exe">DMTerm-0.1.42-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.42-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>

Спасибо за активное участие в развитии DMTerm!`;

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
