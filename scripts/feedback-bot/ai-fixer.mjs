import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export async function callAI(messages, config, modelOverride = null) {
  const baseUrl = (config.aiBaseUrl || 'http://192.168.88.14:8045/v1').replace(/\/+$/, '');
  const apiKey = config.aiApiKey || 'sk-ec6c5bbf52f840f9b353da7295a4b7d9';
  const preferredModel = modelOverride || config.aiModel || 'gemini-3.8-flash-tiered';

  const candidateModels = [
    preferredModel,
    'gemini-3.5-flash-high',
    'claude-sonnet-4-6-thinking'
  ].filter((v, i, a) => a.indexOf(v) === i);

  let lastError = null;
  for (const model of candidateModels) {
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          tools: [],
          max_tokens: 8000,
          temperature: 0.2
        })
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`AI API error ${res.status}: ${errText}`);
      }

      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error(`AI API returned empty response: ${JSON.stringify(data)}`);
      }
      if (content.includes('The model could not complete a tool call')) {
        throw new Error(`AI model tool call error: ${content}`);
      }
      return { content, model: data.model || model };
    } catch (err) {
      console.warn(`[ai-fixer] Model ${model} failed (${err.message}). Trying fallback model...`);
      lastError = err;
    }
  }
  throw lastError;
}

export function getProjectFiles(projectDir) {
  const files = [];
  const scanDirs = ['src', 'electron'];

  for (const dir of scanDirs) {
    const fullDir = path.join(projectDir, dir);
    if (!fs.existsSync(fullDir)) continue;

    function walk(cur) {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        const rel = path.relative(projectDir, full);
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && entry.name !== 'dist' && !entry.name.startsWith('.')) {
            walk(full);
          }
        } else if (entry.isFile() && /\.(tsx?|jsx?|cjs|mjs|css|json)$/.test(entry.name)) {
          files.push(rel);
        }
      }
    }
    walk(fullDir);
  }
  return files;
}

export function extractJSON(text) {
  if (!text) return null;
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (codeBlockMatch && codeBlockMatch[1]) {
    try {
      return JSON.parse(codeBlockMatch[1].trim());
    } catch {}
  }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    } catch {}
  }
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    try {
      return JSON.parse(text.slice(firstBracket, lastBracket + 1));
    } catch {}
  }
  return JSON.parse(text.trim());
}

export async function analyzeAndProposeFix(ticket, projectDir, config, onProgress = () => {}) {
  const allFiles = getProjectFiles(projectDir);

  await onProgress('⏳ *[Шаг 1/2]* Сканирую проект и определяю нужные файлы...');

  // Step 1: Identify relevant files
  const fileSelectPrompt = [
    {
      role: 'system',
      content: 'Ты старший инженер DMTerm (Electron + React + TypeScript + PTY/SSH терминал). Твоя задача — по описанию бага определить от 1 до 4 файлов в репозитории, в которых скорее всего находится проблема или которые требуют изменений. Верни ТОЛЬКО JSON список путей к файлам.'
    },
    {
      role: 'user',
      content: `Баг-репорт #${ticket.id}:
Текст: ${ticket.text}

Список файлов в репозитории:
${allFiles.join('\n')}

Верни JSON массив релевантных файлов, например: ["src/ui/SessionSettings.tsx", "electron/main.cjs"]`
    }
  ];

  let selectRes = await callAI(fileSelectPrompt, config);

  let selectedFiles = [];
  try {
    const parsed = extractJSON(selectRes.content);
    if (Array.isArray(parsed)) selectedFiles = parsed;
    else if (parsed && Array.isArray(parsed.files)) selectedFiles = parsed.files;
  } catch {
    selectedFiles = allFiles.filter(f => selectRes.content.includes(f));
  }

  // Filter to only existing files, max 3
  selectedFiles = selectedFiles.filter(f => fs.existsSync(path.join(projectDir, f))).slice(0, 3);
  if (selectedFiles.length === 0) {
    selectedFiles = ['electron/main.cjs', 'src/ui/SessionSettings.tsx'];
  }

  await onProgress(`🔍 *[Шаг 2/2]* Изучаю ${selectedFiles.length} файла(ов) и генерирую исправление...\nФайлы: ${selectedFiles.map(f => `\`${f}\``).join(', ')}`);

  // Step 2: Read contents of selected files
  const fileContexts = selectedFiles.map(f => {
    const full = path.join(projectDir, f);
    const content = fs.readFileSync(full, 'utf8');
    const sliced = content.length > 40000 ? content.slice(0, 40000) + '\n...[truncated]' : content;
    return `### Файл: ${f}\n\`\`\`typescript\n${sliced}\n\`\`\``;
  }).join('\n\n');

  // Step 3: Generate patch
  const fixPrompt = [
    {
      role: 'system',
      content: `Ты опытный Full-Stack разработчик DMTerm.
Тебе предоставлен баг-репорт и исходный код релевантных файлов.
Твоя задача — исправить баг, предложив точные замены блоков кода (find and replace).

ТРЕБОВАНИЯ К ОТВЕТУ:
Верни СТРОГО валидный JSON без лишнего текста вокруг:
{
  "summary": "Краткое объяснение на русском, в чем была причина и что именно изменено",
  "changes": [
    {
      "file": "путь к файлу из переданных",
      "find": "ТОЧНЫЙ существующий блок текста из файла, который нужно заменить (с сохранением отступов)",
      "replace": "новый блок текста на замену"
    }
  ]
}
КРИТИЧНО: Поле "find" ОБЯЗАНО абсолютно точно посимвольно совпадать с фрагментом в файле, иначе замена не применится!`
    },
    {
      role: 'user',
      content: `Баг-репорт #${ticket.id}:
${ticket.text}

Исходный код:
${fileContexts}`
    }
  ];

  let fixRes = await callAI(fixPrompt, config);

  let fixData;
  try {
    fixData = extractJSON(fixRes.content);
  } catch (err) {
    throw new Error(`Не удалось распарсить JSON от ИИ (${fixRes.model}): ${err.message}\nОтвет ИИ: ${fixRes.content.slice(0, 300)}`);
  }

  if (!fixData || !fixData.changes || !Array.isArray(fixData.changes) || fixData.changes.length === 0) {
    throw new Error(`ИИ не предложил изменений в коде (${fixRes.model}). Ответ: ${(fixData?.summary || fixRes.content).slice(0, 200)}`);
  }

  // Validate that all "find" strings exist
  const validatedChanges = [];
  for (const c of fixData.changes) {
    const full = path.join(projectDir, c.file);
    if (!fs.existsSync(full)) {
      throw new Error(`Файл ${c.file} не найден в проекте.`);
    }
    const currentCode = fs.readFileSync(full, 'utf8');
    if (!currentCode.includes(c.find)) {
      throw new Error(`Блок кода для замены в файле ${c.file} не найден в текущей версии (несовпадение find).`);
    }
    validatedChanges.push(c);
  }

  // Format diff preview
  let diffPreview = '';
  for (const c of validatedChanges) {
    diffPreview += `--- a/${c.file}\n+++ b/${c.file}\n`;
    const findLines = c.find.split('\n').map(l => `- ${l}`).join('\n');
    const replLines = c.replace.split('\n').map(l => `+ ${l}`).join('\n');
    diffPreview += `${findLines}\n${replLines}\n\n`;
  }

  return {
    model: fixRes.model,
    summary: fixData.summary || 'Автоматическое исправление бага',
    files: Array.from(new Set(validatedChanges.map(c => c.file))),
    changes: validatedChanges,
    diffText: diffPreview.trim()
  };
}

export async function applyAndBuild(changes, projectDir) {
  // Check git status before applying
  const { stdout: statusBefore } = await execAsync('git status --porcelain', { cwd: projectDir });
  if (statusBefore.trim().length > 0) {
    // Stash or reset working changes to have a clean state
    await execAsync('git reset --hard HEAD', { cwd: projectDir });
  }

  // Apply changes
  for (const c of changes) {
    const full = path.join(projectDir, c.file);
    const content = fs.readFileSync(full, 'utf8');
    if (!content.includes(c.find)) {
      throw new Error(`Текст для замены не найден в ${c.file}`);
    }
    const updated = content.replace(c.find, c.replace);
    fs.writeFileSync(full, updated, 'utf8');
  }

  // Run build test
  try {
    const { stdout, stderr } = await execAsync('npm run build', { cwd: projectDir, timeout: 120000 });
    return { ok: true, buildLog: stdout || stderr };
  } catch (err) {
    // Revert on failure
    await execAsync('git reset --hard HEAD', { cwd: projectDir }).catch(() => {});
    throw new Error(`Сборка с фиксом упала: ${err.message}\n${(err.stderr || err.stdout || '').slice(-1000)}`);
  }
}

export function bumpPatchVersion(projectDir) {
  const versionFile = path.join(projectDir, 'VERSION');
  const pkgFile = path.join(projectDir, 'package.json');

  let curVer = '0.1.10';
  if (fs.existsSync(versionFile)) {
    curVer = fs.readFileSync(versionFile, 'utf8').trim();
  }

  const parts = curVer.split('.').map(Number);
  if (parts.length === 3 && !isNaN(parts[2])) {
    parts[2] += 1;
  } else {
    parts[parts.length - 1] += 1;
  }
  const nextVer = parts.join('.');

  fs.writeFileSync(versionFile, nextVer + '\n', 'utf8');

  if (fs.existsSync(pkgFile)) {
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    pkg.version = nextVer;
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }

  return nextVer;
}

export async function commitAndPushFix(ticket, summary, projectDir) {
  const commitMsg = `fix(#${ticket.id}): ${summary.replace(/"/g, "'")}`;
  await execAsync(`git add -A && git commit -m "${commitMsg}"`, { cwd: projectDir });
  await execAsync('git push origin main', { cwd: projectDir, timeout: 60000 });
  return { commitMsg };
}

export async function publishBatchRelease(projectDir) {
  const newVer = bumpPatchVersion(projectDir);
  const commitMsg = `chore(release): v${newVer}`;
  await execAsync(`git add VERSION package.json && git commit -m "${commitMsg}"`, { cwd: projectDir });
  await execAsync('git push origin main', { cwd: projectDir, timeout: 60000 });
  const { stdout, stderr } = await execAsync('npm run release:publish', { cwd: projectDir, timeout: 300000 });
  return {
    newVer,
    commitMsg,
    log: stdout || stderr
  };
}

export async function commitAndRelease(ticket, summary, projectDir) {
  // Bump version
  const newVer = bumpPatchVersion(projectDir);

  // Commit
  const commitMsg = `fix(#${ticket.id}): ${summary.replace(/"/g, "'")}`;
  await execAsync(`git add -A && git commit -m "${commitMsg}"`, { cwd: projectDir });

  // Push to main
  await execAsync('git push origin main', { cwd: projectDir, timeout: 60000 });

  // Publish release via npm script
  const { stdout, stderr } = await execAsync('npm run release:publish', { cwd: projectDir, timeout: 300000 });

  return {
    newVer,
    commitMsg,
    log: stdout || stderr
  };
}
