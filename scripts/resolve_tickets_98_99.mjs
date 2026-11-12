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

const t98 = ticketsData.items.find(t => t.id === 98);
const t99 = ticketsData.items.find(t => t.id === 99);

const now = new Date().toLocaleString('ru-RU');

if (t98) {
  t98.status = 'RELEASED';
  t98.releasedAt = now;
  t98.resolvedAt = now;
  t98.resolvedBy = 'Antigravity (Agent)';
  t98.releaseVersion = '0.1.78';
  t98.resolutionNote = 'Релиз v0.1.78: Добавлен выбор режима RDP-клиента («Нативный клиент (FreeRDP / mstsc)» и «Встроенный»). В нативном клиенте общая папка хоста автоматически монтируется внутрь Windows Explorer как сетевой диск (\\\\tsclient\\shared). Также в тулбаре активной RDP-вкладки добавлена кнопка мгновенного монтирования диска.';
}

if (t99) {
  t99.status = 'RELEASED';
  t99.releasedAt = now;
  t99.resolvedAt = now;
  t99.resolvedBy = 'Antigravity (Agent)';
  t99.releaseVersion = '0.1.78';
  t99.resolutionNote = 'Релиз v0.1.78: Устранена ошибка [object Object] при подключении к Windows RDP хостам (восстановлен стандартный NLA/CredSSP handshake). Добавлен парсинг ошибок протокола вместо [object Object].';
}

fs.writeFileSync(ticketsPath, JSON.stringify(ticketsData, null, 2), 'utf8');
console.log('Tickets 98 and 99 marked as RELEASED in tickets.json');

const releaseMsgVladimir = 
  `🎉 *Тикеты #98 и #99 решены в релизе v0.1.78!*\n\n` +
  `✨ *Что сделано:*\n` +
  `1. *Тикет #99 (Ошибка подключения RDP [object Object]):*\n` +
  `   • Устранена ошибка согласования безопасности (HYBRID_REQUIRED_BY_SERVER) при подключении к серверам Windows с включённым NLA/CredSSP;\n` +
  `   • Улучшена обработка ошибок ironrdp — теперь вместо \`[object Object]\` отображается понятное диагностическое сообщение протокола.\n\n` +
  `2. *Тикет #98 (Монтирование общей папки как сетевого диска в Windows):*\n` +
  `   • В настройках сессии добавлен переключатель режима: *«Нативный клиент (FreeRDP / mstsc)»*;\n` +
  `   • При запуске через нативный клиент указанная общая папка автоматически подключается и видна в Проводнике Windows как сетевой диск (\`\\\\tsclient\\shared\`);\n` +
  `   • В шапке открытой RDP-сессии добавлена панель с кнопкой *«↗️ Подключить диск в Windows (FreeRDP / mstsc)»* для быстрого доступа к сетевому диску.\n\n` +
  `📥 *Скачать обновление:* http://192.168.88.5:8080/`;

if (t98 && t98.chatId) {
  await bot.telegram.sendMessage(t98.chatId, releaseMsgVladimir, { parse_mode: 'Markdown' })
    .then(() => console.log('Sent notification to Vladimir (chatId: ' + t98.chatId + ')'))
    .catch(console.error);
}

const releaseMsgAdmin =
  `🚀 *Тикеты #98 и #99 успешно решены и выпущены в v0.1.78!*\n\n` +
  `📦 *Сборки обновлены на веб-сервере:*\n` +
  `• \`DMTerm-0.1.78-x64.exe\` (Windows)\n` +
  `• \`DMTerm-0.1.78-x86_64.AppImage\` (Linux)\n` +
  `🌐 http://192.168.88.5:8080/\n\n` +
  `Владимиру отправлено уведомление об успешном решении обеих проблем.`;

await bot.telegram.sendMessage(config.adminId, releaseMsgAdmin, { parse_mode: 'Markdown' })
  .then(() => console.log('Sent notification to Admin (chatId: ' + config.adminId + ')'))
  .catch(console.error);

process.exit(0);
