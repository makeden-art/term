import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.71 успешно собран и опубликован!*\n\n` +
    `🤖 *Автоматическая подгонка разрешения RDP под размер окна:*\n` +
    `• 🔄 *Автоматический пересчёт геометрии:* теперь терминал сам адаптирует физическое разрешение сессии xrdp при открытии сплитов или изменении размеров окна (через 800 мс после окончания перемещения разделителя). Чёрные полосы исчезают автоматически без ручных кликов!\n` +
    `• 🔐 *Бесшовный вход без пароля:* пароль автоматически подтягивается из Vault, xrdp не запрашивает логин/пароль повторно.\n` +
    `• 🖱️ *Мгновенная отрисовка рабочего стола:* добавлен синтетический микро-джиттер курсора после переподключения — рабочий стол Xorg/xrdp перерисовывается моментально, больше не нужно водить мышью для появления картинки!\n` +
    `• 🔘 *Кнопка «Авто-размер: ВКЛ/ВЫКЛ»:* можно в любой момент отключить или включить автоматическую адаптацию в один клик.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.71!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
