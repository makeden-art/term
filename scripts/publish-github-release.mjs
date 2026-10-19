import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const REPO = process.env.GITHUB_REPO || 'makeden-art/term';
const TOKEN = process.env.GITHUB_TOKEN || (() => {
  try {
    const cfg = JSON.parse(fs.readFileSync('/root/feedback-bot/config.json', 'utf8'));
    return cfg.githubToken || '';
  } catch {
    return '';
  }
})();

if (!TOKEN) {
  console.error('[publish] GITHUB_TOKEN is not set.');
  process.exit(1);
}

const rootDir = process.cwd();
const version = fs.readFileSync(path.join(rootDir, 'VERSION'), 'utf8').trim();
const tagName = `v${version}`;

const releaseDir = path.join(rootDir, 'release');
const files = fs.readdirSync(releaseDir).filter(f => f.endsWith('.AppImage') && f.includes(version));
if (files.length === 0) {
  console.error(`[publish] No .AppImage found for version ${version} in ${releaseDir}`);
  process.exit(1);
}
const appImageName = files[0];
const appImagePath = path.join(releaseDir, appImageName);

async function request(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(u, options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          resolve({ status: res.statusCode, headers: res.headers, data: json });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function uploadFile(uploadUrl, filePath, fileName) {
  return new Promise((resolve, reject) => {
    const stat = fs.statSync(filePath);
    const u = new URL(uploadUrl.replace(/\{.*?\}$/, '') + `?name=${encodeURIComponent(fileName)}`);
    const options = {
      method: 'POST',
      headers: {
        'Authorization': `token ${TOKEN}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': stat.size,
        'User-Agent': 'dmterm-release-script'
      }
    };
    const req = https.request(u, options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(data); }
      });
    });
    req.on('error', reject);
    fs.createReadStream(filePath).pipe(req);
  });
}

async function main() {
  console.log(`[publish] Creating/finding release for ${tagName} on ${REPO}...`);

  // Check if release exists
  const checkRes = await request(`https://api.github.com/repos/${REPO}/releases/tags/${tagName}`, {
    headers: { 'Authorization': `token ${TOKEN}`, 'User-Agent': 'dmterm-release' }
  });

  let release = null;
  if (checkRes.status === 200) {
    release = checkRes.data;
    console.log(`[publish] Existing release found: ID ${release.id}`);
  } else {
    // Create release
    const createRes = await request(`https://api.github.com/repos/${REPO}/releases`, {
      method: 'POST',
      headers: {
        'Authorization': `token ${TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': 'dmterm-release'
      }
    }, JSON.stringify({
      tag_name: tagName,
      name: tagName,
      draft: false,
      prerelease: false,
      body: `## DMTerm ${tagName}\n\nРелиз собран автоматически.`
    }));
    if (createRes.status !== 201) {
      console.error('[publish] Failed to create release:', createRes.data);
      process.exit(1);
    }
    release = createRes.data;
    console.log(`[publish] Release created: ID ${release.id}`);
  }

  // Check if asset already uploaded
  const existingAsset = (release.assets || []).find(a => a.name === appImageName);
  if (existingAsset) {
    console.log(`[publish] Asset ${appImageName} already uploaded: ${existingAsset.browser_download_url}`);
  } else {
    console.log(`[publish] Uploading ${appImageName} (${(fs.statSync(appImagePath).size / (1024 * 1024)).toFixed(1)} MB)...`);
    const asset = await uploadFile(release.upload_url, appImagePath, appImageName);
    console.log(`[publish] Successfully uploaded! URL: ${asset.browser_download_url || 'OK'}`);
  }

  // Also upload generic DMTerm.AppImage for permanent one-line curl download
  const genericName = 'DMTerm.AppImage';
  const existingGeneric = (release.assets || []).find(a => a.name === genericName);
  if (existingGeneric) {
    console.log(`[publish] Asset ${genericName} already uploaded: ${existingGeneric.browser_download_url}`);
  } else {
    console.log(`[publish] Uploading generic ${genericName}...`);
    const genAsset = await uploadFile(release.upload_url, appImagePath, genericName);
    console.log(`[publish] Successfully uploaded generic! URL: ${genAsset.browser_download_url || 'OK'}`);
  }
}

main().catch(err => {
  console.error('[publish] Error:', err);
  process.exit(1);
});
