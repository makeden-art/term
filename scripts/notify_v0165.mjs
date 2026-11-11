import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.65 успешно собран и опубликован!*\n\n` +
    `⚡ *Автоматическая подгонка разрешения RDP под размер окна:*\n` +
    `• 🔄 *Авто-разрешение без кнопок:* теперь физическое разрешение удалённого рабочего стола изменяется *автоматически* сразу же, как только меняется размер терминала, открывается сплит, разворачивается окно или скрывается боковая панель (через RDP Display Update с умным дебаунсом 200 мс).\n` +
    `• 📐 *Устранение обрезки панели задач:* исправлена высота области просмотра (viewport) с учётом высоты верхнего тулбара — нижняя панель задач ОС Astra/Windows больше не обрезается и видна полностью.\n` +
    `• 🎛️ *Удобный тумблер в тулбаре:* добавлен переключатель \`[ 🖥️ Авто-размер: ВКЛ / ВЫКЛ ]\` и сегментированные кнопки режимов \`[ 📐 Вписать | ↔️ Растянуть | 🔍 1:1 ]\` с понятной подсветкой активного режима.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.65!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
