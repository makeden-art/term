import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';

const config = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const bot = new Telegraf(config.token, {
  telegram: { agent: config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined }
});

const vladimirId = 438618252;
const msg = 
`🎉 <b>Тикеты #98 и #99 решены в релизе v0.1.78!</b>

✨ <b>Что сделано:</b>
1. <b>Тикет #99 (Ошибка подключения RDP [object Object]):</b>
   • Устранена ошибка согласования безопасности (HYBRID_REQUIRED_BY_SERVER) при подключении к серверам Windows с включённым NLA/CredSSP;
   • Улучшена обработка ошибок ironrdp — теперь вместо <code>[object Object]</code> отображается понятное диагностическое сообщение протокола.

2. <b>Тикет #98 (Монтирование общей папки как сетевого диска в Windows):</b>
   • В настройках сессии добавлен переключатель режима: <b>«Нативный клиент (FreeRDP / mstsc)»</b>;
   • При запуске через нативный клиент указанная общая папка автоматически подключается и видна в Проводнике Windows как сетевой диск (<code>\\\\tsclient\\shared</code>);
   • В шапке открытой RDP-сессии добавлена панель с кнопкой <b>«↗️ Подключить диск в Windows (FreeRDP / mstsc)»</b> для быстрого доступа к сетевому диску.

📥 <b>Скачать обновление:</b> http://192.168.88.5:8080/`;

try {
  await bot.telegram.sendMessage(vladimirId, msg, { parse_mode: 'HTML' });
  console.log('Successfully sent notification to Vladimir!');
} catch (err) {
  console.error('Failed to send to Vladimir:', err);
}

process.exit(0);
