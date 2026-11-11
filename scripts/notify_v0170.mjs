import fs from 'node:fs';
import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';

const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = cfg.proxyUrl ? new HttpsProxyAgent(cfg.proxyUrl) : undefined;
const bot = new Telegraf(cfg.token, agent ? { telegram: { agent } } : {});

async function notify() {
  const message = 
    `🎉 *Релиз v0.1.70 успешно собран и опубликован!*\n\n` +
    `🔐 *Исправление передачи пароля в RDP (xrdp) и плавное масштабирование:*\n` +
    `• 🔑 *Автоподстановка пароля из Vault:* при запуске сессии RDP сохранённый пароль автоматически извлекается из зашифрованного хранилища (Vault) и передаётся в ironrdp-wasm. xrdp на Linux больше не запрашивает логин/пароль вручную!\n` +
    `• 🪟 *Плавное масштабирование без разрывов сессии:* отключен автоматический реконнект по таймеру при растягивании окна и перемещении разделителей сплитов. Теперь окно RDP масштабируется плавно и непрерывно в реальном времени через CSS — никаких чёрных экранов, миганий и повторных запросов пароля!\n` +
    `• 🔄 *Кнопка «Размер окна»:* если нужно адаптировать нативное физическое разрешение удалённого стола под текущий размер контейнера, достаточно нажать «🔄 Размер окна» — сессия переподключится с новым точным разрешением, автоматически отправив пароль из Vault.\n` +
    `• ↔️ *Режимы отображения (Вписать / Растянуть / 1:1):* мгновенное переключение геометрии с точным позиционированием мыши.\n\n` +
    `📥 *Скачать обновление:*\n` +
    `• 🐧 [DMTerm.AppImage (Linux)](http://192.168.88.5:8080/DMTerm.AppImage)\n` +
    `• 🪟 [DMTerm.exe (Windows Portable)](http://192.168.88.5:8080/DMTerm.exe)`;

  // Vladimir (438618252)
  await bot.telegram.sendMessage(438618252, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  // Denis (538572489)
  await bot.telegram.sendMessage(538572489, message, { parse_mode: 'Markdown', disable_web_page_preview: true }).catch(console.error);

  console.log('Notified Vladimir & Denis for v0.1.70!');
  process.exit(0);
}

notify().catch(err => {
  console.error(err);
  process.exit(1);
});
