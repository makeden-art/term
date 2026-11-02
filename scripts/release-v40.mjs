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

const targetIds = [73, 74, 75, 76, 77];
const updatedTicketIds = [];
for (const t of tickets.items) {
  if (targetIds.includes(t.id)) {
    t.status = "RELEASED";
    t.releaseVersion = "0.1.40";
    t.releasedAt = now;
    delete t.pendingAiFix;
    updatedTicketIds.push(t.id);
  }
}
fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), "utf8");
console.log(`Updated tickets: ${updatedTicketIds.join(", ")} to RELEASED v0.1.40`);

async function notify() {
  const msg = 
`🎉 <b>Вышел релиз DMTerm v0.1.40!</b>

В этом выпуске устранены критические ошибки и добавлены новые возможности:

🛡 <b>Критическое исправление сохранения данных (Тикет #74):</b>
• Устранена проблема потери конфигурации и логов при запуске v0.1.39 в Linux AppImage из-за различий путей userData.
• Добавлен интеллектуальный механизм восстановления и миграции конфигураций и зашифрованных журналов из всех предыдущих путей хранения.
• Настроено автоматическое создание резервных копий <code>dmterm.config.json.bak</code> перед каждой перезаписью конфигурации.

📁 <b>Перемещение веток хостов без ограничений (Тикет #77):</b>
• Исправлен баг переноса веток: теперь ветку любого уровня можно перетаскивать на любую позицию снизу вверх (включая перенос на самую первую позицию списка хостов) и сверху вниз без ограничения в 4 позиции.
• Полная поддержка перемещения всей иерархии подгрупп и хостов.

📥 <b>Прогресс и отмена скачивания в SFTP (Тикет #73):</b>
• В SFTP-файловом менеджере добавлен информативный индикатор скачивания: отображаются текущая скорость передачи (КБ/с или МБ/с), ориентировочное оставшееся время (ETA), прогресс-бар и переданный объем.
• Добавлена кнопка отмены скачивания <b>«✕ Отмена / Cancel»</b> с безопасным удалением незавершенного файла.

🌐 <b>Полная английская локализация (Тикеты #75, #76):</b>
• Переведена боковая панель создания хоста («New Host», имена полей, подсказки и кнопки).
• Полностью локализовано окно <b>«Журнал сессий / Session Logs»</b> (заголовок, бейдж шифрования AES, фильтры, поиск, кнопки экспорта/очистки/копирования и форматирование дат/длительности).
• В стартовое модальное окно Master Password добавлена кнопка «Later / Позже».

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.40-x86_64.AppImage">DMTerm-0.1.40-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.3:8080/DMTerm-0.1.40-x64.exe">DMTerm-0.1.40-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.3:8080/">http://192.168.88.3:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.3:8080/DMTerm-0.1.40-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &amp;</code>

Спасибо за обратную связь и помощь в улучшении DMTerm!`;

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
