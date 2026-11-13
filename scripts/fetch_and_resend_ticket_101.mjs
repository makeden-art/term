import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';
import https from 'node:https';

const config = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, agent ? { telegram: { agent } } : {});

const photoId = 'AgACAgIAAxkBAAIEPGr11TSTPOPbW1yB6kJtesFAnQ4rAAIEJGsb8--wS6oyma19MvMKAQADAgADeQADPQQ';
const outPath = '/root/ticket_101.jpg';

try {
  const link = await bot.telegram.getFileLink(photoId);
  console.log('Downloading', link.href, 'to', outPath);
  await new Promise((resolve, reject) => {
    const file = fs.createWriteStream(outPath);
    https.get(link.href, agent ? { agent } : {}, (res) => {
      res.pipe(file);
      file.on('finish', () => { file.close(); resolve(); });
    }).on('error', reject);
  });
  console.log('Downloaded', outPath);
} catch (err) {
  console.error('Failed to download photo:', err);
}

// Forward/Send ticket 101 to Admin (538572489)
const ticketsData = JSON.parse(fs.readFileSync('/root/feedback-bot/data/tickets.json', 'utf8'));
const t101 = ticketsData.items.find(t => t.id === 101);

if (t101) {
  const adminMsg = 
`🔔 <b>Новый тикет #101</b> от ${t101.user.fullName} (${t101.user.username || 'id: ' + t101.userId}):

📝 <b>Текст:</b>
${t101.text}

📅 <b>Создан:</b> ${t101.createdAt}`;

  try {
    let sent;
    if (fs.existsSync(outPath)) {
      sent = await bot.telegram.sendPhoto(config.adminId, { source: outPath }, {
        caption: adminMsg,
        parse_mode: 'HTML'
      });
    } else {
      sent = await bot.telegram.sendMessage(config.adminId, adminMsg, {
        parse_mode: 'HTML'
      });
    }
    console.log('Sent ticket 101 to Admin, messageId:', sent.message_id);
    t101.adminMessageId = sent.message_id;
    fs.writeFileSync('/root/feedback-bot/data/tickets.json', JSON.stringify(ticketsData, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to notify Admin:', err);
  }
}

process.exit(0);
