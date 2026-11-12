import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.77 успешно собран и опубликован!*\n\n` +
    `🖥️ *Кнопка «📐 Разрешение» и устранение окна логина xrdp:*\n` +
    `• 📐 *Кнопка «Разрешение» в тулбаре:* при изменении размера окна нажмите кнопку «Разрешение» — терминал пересчитает физические пиксели фреймбуфера под текущий размер контейнера.\n` +
    `• 🔑 *Активирован AutoLogon и Standard RDP Security:* устранена причина вылета на синее окно логина xrdp (теперь учетные данные автоматически передаются серверу при пересчёте разрешения без запроса пароля).\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.77!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
