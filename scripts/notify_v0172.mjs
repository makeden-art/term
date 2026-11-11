import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.72 успешно собран и опубликован!*\n\n` +
    `🛡️ *Полное устранение сброса сессии и окна логина xrdp:*\n` +
    `• 🚫 *Запрет фонового реконнекта:* полностью отключен автоматический реконнект при масштабировании, смене режимов и изменении размеров окна. Окно входа xrdp («Login to xrdp») больше никогда не выскакивает при работе со сплитами!\n` +
    `• ↔️ *Плавное масштабирование CSS:* переключение между режимами «Вписать», «Растянуть» и «1:1» происходит мгновенно и чисто на клиенте, сохраняя соединение на 100% стабильным.\n` +
    `• 🔑 *Кнопка «Пароль» в тулбаре:* если пароль для RDP ещё не был сохранён в Vault, прямо в панели RDP добавлена кнопка «🔑 Сохранить пароль». Введите пароль один раз — он надёжно зашифруется в Vault, и при любых подключениях вход будет автоматическим!\n` +
    `• 🔄 *«Размер окна» только по клику:* физическое переподключение виртуального дисплея запускается исключительно вручную пользователем, когда это действительно нужно.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.72!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
