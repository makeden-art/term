import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.73 успешно собран и опубликован!*\n\n` +
    `📐 *Кнопка «Вписать» теперь физически меняет разрешение удалённого экрана:*\n` +
    `• 🖥️ *Адаптация геометрии RDP:* при нажатии кнопки «📐 Вписать» терминал точно рассчитывает текущие размеры контейнера/сплита и переподключает сессию под точное разрешение без искажения пропорций и без чёрных полос!\n` +
    `• 🔑 *Бесшовный вход без запроса пароля:* пароль автоматически подтягивается из защищённого Vault; сессия подключается напрямую в систему.\n` +
    `• ⏱️ *Безопасный перерыв:* добавлена пауза перед повторным входом, чтобы менеджер сессий xrdp/Xorg успел корректно освободить предыдущий сокет без вылета на окно логина.\n` +
    `• 💾 *Сохранение в существующую сессию:* обновление пароля через окно RDP теперь корректно привязывается к текущему сохранённому хосту в списке сессий.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.73!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
