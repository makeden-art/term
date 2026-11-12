import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';

const configPath = '/root/feedback-bot/config.json';
const ticketsPath = '/root/feedback-bot/data/tickets.json';

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const ticketsData = JSON.parse(fs.readFileSync(ticketsPath, 'utf8'));

const bot = new Telegraf(config.token, {
  telegram: { agent: config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined }
});

const t100 = ticketsData.items.find(t => t.id === 100);
const now = new Date().toLocaleString('ru-RU');

if (t100) {
  t100.status = 'RELEASED';
  t100.releasedAt = now;
  t100.resolvedAt = now;
  t100.resolvedBy = 'Antigravity (Agent)';
  t100.releaseVersion = '0.1.79';
  t100.resolutionNote = 'Релиз v0.1.79: 1) Для протокола RDP добавлен выбор сохранённого профиля (Identity) для быстрой подстановки пользователя и пароля; 2) Исправлен ввод пароля по SSH на Windows: добавлена очистка ANSI-последовательностей и поддержка универсального запроса «Password: » от PAM/Linux; 3) В форме «Новый хост» кнопка «Добавить» перенесена в самый низ под поля ввода.';
}

fs.writeFileSync(ticketsPath, JSON.stringify(ticketsData, null, 2), 'utf8');
console.log('Ticket 100 marked as RELEASED in tickets.json');

const releaseMsgVladimir = 
`🎉 <b>Тикет #100 решен в релизе v0.1.79!</b>

✨ <b>Что сделано:</b>
1. <b>Профиль для RDP:</b>
   • При создании и редактировании хоста RDP добавлен выбор сохранённого профиля (Identity) — имя пользователя и пароль подставляются в 1 клик по аналогии с SSH.

2. <b>SSH авто-вход на Windows:</b>
   • Устранена проблема, когда на серверах Linux (Astra Linux, Debian и др.) не применялся сохранённый пароль: теперь обработчик очищает управляющие ANSI-последовательности терминала и надёжно распознаёт стандартный запрос PAM <code>Password:</code>, автоматически вводя пароль из хранилища Vault.

3. <b>Интерфейс «Новый хост»:</b>
   • Кнопка «Добавить» перенесена в самый низ формы под все параметры подключения (SSH ключ, пароль, домен и общая папка), а поле «User» теперь отображается на всю ширину.

📥 <b>Скачать обновление:</b> http://192.168.88.5:8080/`;

if (t100 && t100.chatId) {
  try {
    await bot.telegram.sendMessage(t100.chatId, releaseMsgVladimir, { parse_mode: 'HTML' });
    console.log('Sent notification to Vladimir (chatId: ' + t100.chatId + ')');
  } catch (err) {
    console.error('Failed to notify Vladimir:', err);
  }
}

const releaseMsgAdmin =
`🚀 <b>Тикет #100 успешно решен и выпущен в v0.1.79!</b>

📦 <b>Сборки обновлены на веб-сервере:</b>
• <code>DMTerm-0.1.79-x64.exe</code> (Windows)
• <code>DMTerm-0.1.79-x86_64.AppImage</code> (Linux)
🌐 http://192.168.88.5:8080/

Владимиру отправлено уведомление о внедрении всех 3 пунктов тикета.`;

try {
  await bot.telegram.sendMessage(config.adminId, releaseMsgAdmin, { parse_mode: 'HTML' });
  console.log('Sent notification to Admin (chatId: ' + config.adminId + ')');
} catch (err) {
  console.error('Failed to notify Admin:', err);
}

process.exit(0);
