import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.74 успешно собран и опубликован!*\n\n` +
    `🖥️ *Полностью автоматическая адаптация размера RDP (без кнопок масштабирования):*\n` +
    `• 🚫 *Убраны кнопки масштабирования:* кнопки «Вписать», «Растянуть» и «1:1» полностью удалены за ненадобностью.\n` +
    `• 📐 *Всегда 100% размер окна:* сессия RDP всегда открывается на весь контейнер терминала без каких-либо чёрных рамок по краям.\n` +
    `• 🔄 *Автоматическое изменение разрешения при ресайзе:* при изменении размера окна, перетаскивании сплиттеров или переходе в полноэкранный режим терминал автоматически адаптирует физическое разрешение рабочего стола под текущий размер контейнера.\n` +
    `• 🔑 *Бесшовный реконнект без вылета на логин:* пароль автоматически подтягивается из Vault, предотвращая показ окна входа xrdp.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.74!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
