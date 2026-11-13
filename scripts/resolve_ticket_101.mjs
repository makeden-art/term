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

const t101 = ticketsData.items.find(t => t.id === 101);
const now = new Date().toLocaleString('ru-RU');

if (t101) {
  t101.status = 'RELEASED';
  t101.releasedAt = now;
  t101.resolvedAt = now;
  t101.resolvedBy = 'Antigravity (Agent)';
  t101.releaseVersion = '0.1.80';
  t101.resolutionNote = 'Релиз v0.1.80: Автоматический запуск сессии через нативный клиент при указании общей папки хоста — сетевой диск гарантированно и сразу монтируется внутрь Windows Explorer (\\\\tsclient\\<папка>). Исправлена нормализация путей и добавлено имя диска по названию папки.';
}

fs.writeFileSync(ticketsPath, JSON.stringify(ticketsData, null, 2), 'utf8');
console.log('Ticket 101 marked as RELEASED in tickets.json');

const releaseMsgVladimir = 
`🎉 <b>Тикет #101 решен в релизе v0.1.80!</b>

✨ <b>Что сделано:</b>
• <b>Автоматический проброс сетевого диска в Windows:</b>
  Теперь при наличии указанной общей папки DMTerm автоматически подключается через клиент с поддержкой файловых каналов RDPDR (FreeRDP на Linux / mstsc на Windows).
• Сетевая папка сразу отображается в Проводнике Windows в разделе <b>«Этот компьютер» → «Устройства и диски»</b> (или <code>\\\\tsclient\\&lt;папка&gt;</code>) без каких-либо дополнительных кликов!
• Исправлена нормализация путей со слэшами на конце (например, <code>/home/kudryavtsevvg/distr/dmterm/</code>) — диск монтируется с понятным именем самой папки (<code>dmterm</code>).
• В настройках сессии режим RDP переведён в статус <b>«Авто»</b> (автоматически использует нативный клиент для монтирования дисков, а для обычных сессий без папок оставляет быструю вкладку).

📥 <b>Скачать обновление:</b> http://192.168.88.5:8080/`;

if (t101 && t101.chatId) {
  try {
    await bot.telegram.sendMessage(t101.chatId, releaseMsgVladimir, { parse_mode: 'HTML' });
    console.log('Sent notification to Vladimir (chatId: ' + t101.chatId + ')');
  } catch (err) {
    console.error('Failed to notify Vladimir:', err);
  }
}

const releaseMsgAdmin =
`🚀 <b>Тикет #101 успешно решен и выпущен в v0.1.80!</b>

📦 <b>Сборки обновлены на веб-сервере:</b>
• <code>DMTerm-0.1.80-x64.exe</code> (Windows)
• <code>DMTerm-0.1.80-x86_64.AppImage</code> (Linux)
🌐 http://192.168.88.5:8080/

Владимиру отправлен отчёт о решении проблемы с монтированием сетевого диска.`;

try {
  await bot.telegram.sendMessage(config.adminId, releaseMsgAdmin, { parse_mode: 'HTML' });
  console.log('Sent notification to Admin (chatId: ' + config.adminId + ')');
} catch (err) {
  console.error('Failed to notify Admin:', err);
}

process.exit(0);
