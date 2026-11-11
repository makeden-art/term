import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.68 успешно собран и опубликован!*\n\n` +
    `⚡ *Полное устранение чёрного экрана при масштабировании RDP:*\n` +
    `• 🛡️ *Защита от сброса холста (Zero Black Screens):* принудительный сброс буфера холста на лету полностью исключён. Теперь при любом изменении размера окна или сплита изображение удалённого экрана масштабируется непрерывно и гладко без черных экранов.\n` +
    `• ↔️ *Режим «Растянуть» (Fill window):* кнопка «↔️ Растянуть» заполняет 100% высоты и ширины сплит-панели без чёрных полос по краям.\n` +
    `• 🔄 *Кнопка «Размер окна»:* позволяет в один клик переподключить RDP-сессию с точным физическим разрешением под текущую геометрию сплита/окна.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.68!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
