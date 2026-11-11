import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.69 успешно собран и опубликован!*\n\n` +
    `⚡ *Автоматическая подгонка физического разрешения RDP при изменении окна:*\n` +
    `• 🔄 *Авто-подгонка без нажатия кнопок:* так как серверы Linux xrdp (Astra Linux) не умеют динамически менять геометрию X11 на лету внутри активного сеанса, при изменении размера окна или сплита теперь срабатывает *бесшовный фоновый реконнект* (через 750 мс после остановки ресайза при разнице >= 40px).\n` +
    `• 🛡️ *Плавный переход без чёрного экрана:* во время автоподгонки старый кадр плавно масштабируется через CSS, а через ~0.5 сек сессия бесшовно обновляется в нативном разрешении без моргания.\n` +
    `• 🖥️ *Тумблер «Авто-размер»:* если вы хотите отключить авто-реконнект и масштабировать только средствами CSS, тумблер \`[ Авто-размер: ВЫКЛ ]\` зафиксирует текущий режим.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.69!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
