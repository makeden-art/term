import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const filePath = '/root/feedback-bot/data/tickets.json';
const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

// Resolve ticket 97 and 96
for (const tid of [97, 96]) {
  const t = data.items.find(x => x.id === tid);
  if (t) {
    t.status = 'RELEASED';
    t.resolvedAt = new Date().toLocaleString('ru-RU');
    t.resolvedBy = 'Antigravity (Agent)';
    t.releasedAt = new Date().toLocaleString('ru-RU');
    t.resolutionNote = 'Релиз v0.1.76: 1) Устранено зависание сессии при отсутствии активности (исправлен socket timeout 15с в прокси, добавлен TCP keepalive и фоновый heartbeat); 2) Кнопка «Буфер» переведена в двухпозиционный переключатель (ВКЛ / ВЫКЛ) с полной двусторонней синхронизацией; 3) Реализован проброс общей папки хоста (Shared Folder / Drive Redirection) в настройках сессии и тулбаре активной вкладки.';
    console.log(`Ticket #${tid} marked as RELEASED!`);
  }
}

fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.76 успешно собран и опубликован!* (Закрытие тикета #97)\n\n` +
    `🖥️ *Исправления и новые возможности RDP:*\n\n` +
    `1️⃣ 🛡️ *Устранено зависание сессии при простое:* исправлен таймаут сокета (15с) в локальном прокси, включён постоянный TCP keepalive и фоновый heartbeat, предотвращающий засыпание композитора и сокета.\n\n` +
    `2️⃣ 📋 *Кнопка «Буфер» как переключатель (ВКЛ / ВЫКЛ):*\n` +
    `• *Буфер: ВКЛ* — активна полная двусторонняя синхронизация буфера обмена (клиент ↔ хост RDP) как при копировании, так и при возврате фокуса в окно.\n` +
    `• *Буфер: ВЫКЛ* — буфер обмена полностью изолирован, передачи текста не происходит.\n\n` +
    `3️⃣ 📁 *Проброс общей папки (Drive Redirection):*\n` +
    `• В настройках RDP сессии и верхней панели добавлено поле *«Общая папка»* с кнопкой выбора «Обзор…».\n` +
    `• Локальная папка (например, \`/home/kudryavtsevvg/distr/\` или \`C:\\distr\`) монтируется внутри Windows RDP как сетевой диск.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.76 & Ticket #97 resolved!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
