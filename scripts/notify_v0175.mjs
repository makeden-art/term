import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.75 успешно собран и опубликован!*\n\n` +
    `🖥️ *Исправление запроса пароля xrdp при изменении размера:*\n` +
    `• 🔒 *Полное исключение реконнекта на ресайзе:* при изменении размера окна, перемещении сплиттеров или переходе на весь экран физическое RDP-соединение больше НИКОГДА не сбрасывается.\n` +
    `• 🚫 *Забудьте про форму входа xrdp:* сервер xrdp больше не сбрасывает сессию на синий экран логина и никогда не требует повторного ввода пароля.\n` +
    `• ⚡ *Мгновенный аппаратный масштаб:* рабочая область плавно растягивается и занимает ровно 100% контейнера с субпиксельным сохранением координат курсора мыши.\n` +
    `• 🔄 *Поддержка динамического протокола:* для серверов с поддержкой Dynamic Virtual Channel (Windows RDP) разрешение буфера обновляется на лету без прерывания сессии.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.75!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
