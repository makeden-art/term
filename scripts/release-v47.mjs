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

// Update ticket #84
if (fs.existsSync(TICKETS_FILE)) {
  const data = JSON.parse(fs.readFileSync(TICKETS_FILE, "utf8"));
  const items = Array.isArray(data) ? data : data.items || [];
  const t84 = items.find((t) => t.id === 84);
  if (t84) {
    t84.status = "RELEASED";
    t84.releasedAt = new Date().toISOString();
    t84.releaseVersion = "0.1.47";
    fs.writeFileSync(TICKETS_FILE, JSON.stringify(data, null, 2), "utf8");
    console.log("Ticket #84 marked as RELEASED in tickets.json");
  } else {
    console.warn("Ticket #84 not found in tickets.json");
  }
}

const msg = 
`🎉 <b>Вышел релиз DMTerm v0.1.47!</b>

Исправлена ошибка безопасности и устранены визуальные артефакты интерфейса (Тикет #84):

🔒 <b>Безопасность (Тикет #84):</b>
• <b>Устранена утечка пароля хоста в консоль и историю команд:</b>
  - Логика авто-подстановки паролей SSH переработана: теперь авто-пароль активируется <b>строго</b> во время первоначального SSH-рукопожатия и только на активном приглашении <code>user@host's password:</code> на последней строке вывода.
  - При появлении шелла (системный баннер, <code>Last login</code>, приглашение <code>root@host:~#</code>) авто-пароль навсегда блокируется для сессии. Пароли больше ни при каких условиях не отправляются в открытый шелл и не сохраняются в <code>.bash_history</code>.
  - Устранена циклическая повторная отправка пароля каждые 2 секунды.
  - Подключение к SFTP изолировано и не влияет на открытые PTY-сессии терминала.

🎨 <b>Интерфейс и визуальные артефакты:</b>
• <b>Устранен горизонтальный скроллбар:</b> на уровне CSS полностью заблокировано появление горизонтальной полосы прокрутки для <code>xterm</code> и контейнеров терминала при разделении экранов в светлой и темной темах.
• <b>Панель управления мульти-экранами:</b> для кнопок «Фокус» (<code>Ctrl+Alt+M</code>) и «Broadcast» (<code>Ctrl+Alt+B</code>) добавлены отступы, предотвращающие наложение на терминал.
• <b>Кнопка закрытия сплита (<code>×</code>):</b> сделана полностью скрытой в покое и отображается только при наведении курсора на конкретную панель терминала, устраняя нагромождение элементов в верхнем правом углу.

📥 <b>Скачать обновление:</b>
• <b>Linux AppImage:</b> <a href="http://192.168.88.5:8080/DMTerm-0.1.47-x86_64.AppImage">DMTerm-0.1.47-x86_64.AppImage</a>
• <b>Windows Portable:</b> <a href="http://192.168.88.5:8080/DMTerm-0.1.47-x64.exe">DMTerm-0.1.47-x64.exe</a>
• <b>Каталог файлов:</b> <a href="http://192.168.88.5:8080/">http://192.168.88.5:8080/</a>

⚡️ <b>Быстрое обновление в терминале Linux:</b>
<code>curl -fSL http://192.168.88.5:8080/DMTerm-0.1.47-x86_64.AppImage -o ~/DMTerm.AppImage && chmod +x ~/DMTerm.AppImage && ~/DMTerm.AppImage &</code>

Большое спасибо за найденную уязвимость и помощь в улучшении безопасности терминала!`;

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
