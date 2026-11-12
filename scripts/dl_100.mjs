import { Telegraf } from 'telegraf';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';
import https from 'node:https';

const config = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
const agent = config.proxyUrl ? new HttpsProxyAgent(config.proxyUrl) : undefined;
const bot = new Telegraf(config.token, agent ? { telegram: { agent } } : {});

const photos = [
  { id: 'AgACAgIAAxkBAAIEL2r1qis21y-9_JKPPLhkDtlFZB2SAAKIHGsbHNixSxwrW6SDY2JAAQADAgADeQADPQQ', name: '/root/ticket_100_1.jpg' },
  { id: 'AgACAgIAAxkBAAIEMGr1qisVIqwg41ZUYGye8F06b6hKAAKJHGsbHNixS2eKKjxYP6aXAQADAgADeAADPQQ', name: '/root/ticket_100_2.jpg' }
];

for (const p of photos) {
  try {
    const link = await bot.telegram.getFileLink(p.id);
    console.log('Downloading', link.href, 'to', p.name);
    await new Promise((resolve, reject) => {
      const file = fs.createWriteStream(p.name);
      https.get(link.href, agent ? { agent } : {}, (res) => {
        res.pipe(file);
        file.on('finish', () => { file.close(); resolve(); });
      }).on('error', reject);
    });
    console.log('Downloaded', p.name);
  } catch (err) {
    console.error('Failed to download', p.name, err);
  }
}
process.exit(0);
