import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.66 успешно собран и опубликован!*\n\n` +
    `⚡ *Исправление сплита терминала и отрисовки RDP:*\n` +
    `• 🖥️ *Устранена обрезка окна RDP при сплите:* холст больше не обрезается принудительной сменой внутренних пикселей. Теперь весь рабочий стол (включая правую часть окон и трей ОС) гарантированно пропорционально умещается в сплит-панели без срезания содержимого.\n` +
    `• 🖱️ *Мгновенная отрисовка без движения мышью:* устранён сброс буфера холста и добавлен автоматический опрос/пробуждение удалённого графического композитора RDP (синтетический ping) сразу после изменения размеров окна. Картинка обновляется на лету, водить курсором больше не требуется.\n` +
    `• 📐 *Плавное масштабирование:* при изменении размеров сплита холст масштабируется плавно и бесшовно через CSS без моргания и черных экранов.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.66!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
