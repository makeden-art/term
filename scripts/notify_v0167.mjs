import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.67 успешно собран и опубликован!*\n\n` +
    `⚡ *Полноразмерное активное масштабирование RDP:*\n` +
    `• 🖥️ *Восстановлена динамическая подгонка под окно:* физическое разрешение удалённого рабочего стола и буфер холста теперь корректно перенастраиваются под точный размер области окна/сплит-панели (без чёрных полей по краям).\n` +
    `• 🖱️ *Мгновенный отклик перерисовки (авто-пинг):* композитор RDP автоматически опрашивается серией синтетических событий (50, 150, 300, 600, 1000 мс) сразу после изменения геометрии, поэтому новый кадр отображается мгновенно без необходимости водить мышкой.\n` +
    `• ↔️ *Поддержка режимов растягивания:* кнопки «Вписать» и «Растянуть» теперь корректно применяют \`object-fit\` для полного заполнения экрана.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.67!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
