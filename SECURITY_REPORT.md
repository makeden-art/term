# Отчёт по безопасности DMTerm (v0.1.115)

**Дата проверки:** 2026-12-09  
**Проверяемая версия:** `v0.1.115` (ветка `main`)  
**Область проверки:** исходный код (`electron/`, `src/`, `Dockerfile`, `package-lock.json`) и артефакты сборки (`dist/`, распакованный `app.asar`, `DMTerm-0.1.115-x64.exe`, `DMTerm-0.1.115-x86_64.AppImage`).

---

## Использованные сканеры и инструменты

| Сканер / Методика | Точная версия | Область применения |
|---|---|---|
| **Trivy** (`trivy fs --scanners vuln,secret,misconfig`) | `0.77.0` | Зависимости (`package-lock.json`), секреты и конфигурации (`Dockerfile`), собранные артефакты (`dist/`, `release/win-unpacked`, `app.asar`, `.exe`, `.AppImage`) |
| **`npm audit`** (`npm audit --omit=dev` и полный `npm audit`) | `npm 11.17.0` | Runtime-зависимости и полный граф зависимостей (включая build/test toolchain) |
| **3-фазный AI Security Review** (методика `/security-review` по гайду [СмыслоКод](https://smyslokod.ru/guides/security-review-v-claude-code): *Repository Context Research → Comparative Analysis → Vulnerability Assessment*, порог `confidence ≥ 8/10`) | Antigravity (Gemini 4 Neon) | Ручной 3-фазный аудит потоков данных и границ доверия в `electron/` и `src/` *(локальный `Claude Code CLI 2.1.284` вернул ограничение аккаунта `claude.ai/restricted`)* |

---

## 1. Аудит исходного кода (методика `/security-review`)

В отчёт включены только подтверждённые находки с уверенностью `≥ 8/10`. Ложные срабатывания (например, `innerHTML = ""` для очистки контейнеров в `SpiceTab.tsx:171` / `VncTab.tsx:78` или переменная `tn` в `main.cjs:2193-2197`, очищаемая через `sanitizeTmuxName`) отфильтрованы.

| Файл и строка | Severity | Категория | Confidence | Описание | Exploit Scenario | Рекомендация |
|---|---|---|---|---|---|---|
| `electron/rdpHandler.cjs:179`, `:193`, `:208` | **HIGH** | `command_injection` | 9/10 | Прямая строковая интерполяция `targetHost`, `userArg`, `config.password` и `cleanPath` в `execSync("cmdkey ...")` и `execSync("subst ...")`, что вызывает `cmd.exe`. | Злонамеренный `.rdp`-файл или значения со спецсимволами (`"`, `&`, `\|`, `%`) выполняют произвольные команды ОС на Windows при запуске внешнего RDP-клиента. | Заменить `execSync(...)` на `execFileSync("cmdkey", [...], { shell: false })` и `execFileSync("subst", [...], { shell: false })` с передачей параметров массивом. |
| `electron/rdpHandler.cjs:240`, `:243`, `:261` | **MEDIUM** | `insecure_data_handling` | 9/10 | На Linux пароль RDP передаётся аргументом CLI `/p:${config.password}` в `xfreerdp`, возвращается в поле `command` IPC-ответа и используется флаг `/cert:ignore`. | Локальный пользователь/процесс на той же системе может прочитать пароль через `ps` / `/proc/<pid>/cmdline`, а также возможен MITM при отключённой проверке сертификата RDP. | Передавать пароль через stdin (`/from-stdin`) или защищённый временный файл с правами `0600`, исключить пароль из поля `command` в ответе. |
| `electron/rdpProxy.cjs:622-632` | **MEDIUM** | `auth_bypass` | 9/10 | Локальный WebSocket-сервер RDP-прокси (`127.0.0.1:0`) не проверяет токен или `Origin` при подключении (в отличие от `vncProxy.cjs:13,27` и `spiceProxy.cjs:248,266`, где проверяется 128-битный случайный `token`). | Пока активна RDP-сессия во встроенном окне, другой локальный процесс (или вредоносная локальная страница без проверки Origin) может подключиться к порту прокси. | Добавить обязательный 128-битный random `token` в query-параметре (как в `vncProxy.cjs` / `spiceProxy.cjs`) и закрывать неавторизованные подключения с кодом `1008`. |
| `electron/main.cjs:308-312` | **MEDIUM** | `crypto_misuse` | 9/10 | `getLogEncryptionKey()` при заблокированном Vault (`!vaultState.key`) детерминированно вычисляет ключ шифрования логов как `sha256(path.join(userData, "dmterm_log_secret_v1"))`. | Любой скрипт или злоумышленник, знающий стандартный путь к профилю пользователя, может расшифровать `.dmterm_log`, записанные до разблокировки Vault. | Генерировать и хранить случайный 256-битный ключ (или использовать системный keychain / `electron.safeStorage`) вместо детерминированного хэша пути. |
| `electron/rdpProxy.cjs:382`, `electron/spiceProxy.cjs:138-139,176-177` | **MEDIUM** | `tls_validation` | 8/10 | Принудительно отключена проверка TLS-сертификатов (`rejectUnauthorized: false` и `checkServerIdentity: () => undefined`), в том числе когда в SPICE передан `ca`. | На недоверенной сети злоумышленник может провести MITM-атаку на TLS-соединение RDP/SPICE без предупреждения пользователя. | Проверять сертификаты при наличии доверенного CA или использовать модель TOFU (Trust On First Use) с показом отпечатка сертификата пользователю. |
| `electron/main.cjs:2673-2715`, `:2747-2758` | **MEDIUM** | `auth_bypass` / `tls_validation` | 8/10 | Подключения `ssh2` / `ssh2-sftp-client` для SFTP и multi-hop jump-туннелей (SFTP/RDP) не задают `hostVerifier`, принимая любой SSH-ключ сервера. | В отличие от системного `ssh` (который проверяет `~/.ssh/known_hosts`), SFTP- и jump-туннели на `ssh2` не детектируют подмену ключа хоста (MITM). | Реализовать `hostVerifier` со сверкой отпечатков по `~/.ssh/known_hosts` и запросом подтверждения у пользователя при изменении ключа. |
| `electron/main.cjs:3314-3318` | **LOW** | `path_traversal` | 8/10 | Обработчик `logs:read` формирует путь `path.join(logsDir, `${logId}.dmterm_log`)` без `path.basename` (в отличие от `logs:delete` на `:3336`). | Если рендерер будет скомпрометирован, через IPC можно указать `../` в `logId` (вектор ограничен суффиксом `.dmterm_log` и расшифровкой JSON). | Применять `path.basename(String(logId))` и проверку `resolved.startsWith(logsDir)` аналогично `logs:delete`. |
| `electron/main.cjs:1168-1172` | **LOW** | `electron_hardening` | 8/10 | В `webPreferences` заданы `contextIsolation: true` и `nodeIntegration: false`, но `sandbox: true` не указан явно. | При изменении версии Electron или конфигурации preload без явного `sandbox: true` увеличивается поверхность атаки при XSS в окне рендерера. | Явно задать `sandbox: true` в `webPreferences` (убедившись, что `preload.cjs` использует только разрешённые API). |

### Что проверено и защищено корректно
- **Хранилище секретов (Vault):** `AES-256-GCM` со случайным 12-байтным IV (`crypto.randomBytes(12)`) и выработкой ключа через `scrypt` (`N=32768, r=8, p=1`, 16-байтная случайная соль) — `electron/main.cjs:655-686,702-710`.
- **Зашифрованный экспорт профилей:** `AES-256-GCM` + `scrypt` + 16-байтная соль и 12-байтный IV — `electron/main.cjs:1624-1640,1690-1708`.
- **Preload-изоляция:** весь обмен идёт через `contextBridge.exposeInMainWorld("api", ...)` без прямого экспорта `ipcRenderer` — `electron/preload.cjs:1-119`.
- **Санитизация имён tmux:** `sanitizeTmuxName()` (`electron/main.cjs:1024-1029`) допускает только `[a-zA-Z0-9_-]`.
- **Локальные VNC / SPICE прокси:** слушают только `127.0.0.1` и требуют 128-битный случайный `token` — `electron/vncProxy.cjs:13,27`, `electron/spiceProxy.cjs:248,266`.

---

## 2. Сканирование зависимостей (`Trivy 0.77.0` и `npm audit`)

### Runtime-зависимости (попадают в приложение)
- **`Trivy 0.77.0`** (`trivy fs --scanners vuln,secret,misconfig .`):
  - **1 HIGH:** `ws@8.22.0` — `CVE-2026-140009` (`ws` DoS из-за неограниченных автоматических pong-ответов), исправлено в `ws >= 8.23.0`.
  - Critical: `0`, Medium: `0`, Low: `0`.
  - Secrets в репозитории: `0`.
  - Misconfigurations (`Dockerfile`, используется только как опциональный build-контейнер): `1 HIGH` (`DS-0002` — пользователь по умолчанию `root`), `1 LOW` (`DS-0026` — не задан `HEALTHCHECK`).
- **`npm audit --omit=dev`** (`npm 11.17.0`):
  - **1 HIGH:** `ws 8.0.0 - 8.22.2` (`GHSA-37g9-w4hg-h9qr`).

### Полный граф зависимостей (включая `devDependencies` / инструменты сборки и тестов)
- **`Trivy 0.77.0 --include-dev-deps`** по `package-lock.json`: `203` записи (`6 CRITICAL`, `98 HIGH`, `85 MEDIUM`, `14 LOW`), основные затронутые пакеты:
  - Входит в бинарную сборку Electron runtime: **`electron@34.5.8`** (`12 HIGH` по БД Trivy, рекомендуется обновление до актуальной ветки Electron).
  - Только build/test toolchain (не попадают в `app.asar` конечного пользователя): `electron-builder` / `app-builder-lib@26.8.1`, `tar@7.5.13`, `vite@6.4.1`, `vitest@3.2.4`, `tinypool@1.1.1`, `axios@1.14.0`, `@xmldom/xmldom@0.8.12`, `cross-spawn@7.0.6`, `shell-quote@1.8.3`, `tmp@0.2.5`.
- **`npm audit`** (полный, `npm 11.17.0`): `45` уязвимостей (`6 critical`, `24 high`, `14 moderate`, `1 low`).

---

## 3. Сканирование сборки `v0.1.115` (Build Artifacts)

Проверены собранные артефакты версии `0.1.115` (фронтенд-бандл `dist/`, распакованный `release/win-unpacked/resources/app.asar`, портативный `.exe` и `.AppImage`):

| Артефакт | Размер | SHA-256 | Trivy `vuln` / `secret` | Примечание |
|---|---|---|---|---|
| `dist/` (`index.html`, `index-CABcfAX7.js`, `index-vkK7p4Cj.css`, `rdp_client_bg-Cus49fJ-.wasm`) | ~6.34 МБ | — | `0` секретов, `0` уязвимостей | `.map`-файлов собственного кода и `.env` нет |
| `release/win-unpacked` + распакованный `app.asar` | `23.56 МБ` (`app.asar`) | — | `0` секретов (из `node_modules` в рантайм включены `ws@8.22.0` и бинарник Electron `34.5.8`) | Только `assets/`, `dist/`, `electron/`, `node_modules/`, `package.json`; `.env`/`.pem`/`.key` отсутствуют |
| `DMTerm-0.1.115-x64.exe` | `79 276 757` байт | `14320E1D3F68092443A99845285F2E4415F92DFB108F5E6910A48015CC82B3DE` | `0` секретов (внутри упакован Electron `34.5.8` + `ws@8.22.0`) | Portable Windows x64 (NSIS) |
| `DMTerm-0.1.115-x86_64.AppImage` | `115 808 084` байт | `C46B36B9CDF8DA1ECCB30EC288E6D495E728D62E669B9EE729B1C90357D1DFB7` | `0` секретов (внутри упакован Electron `34.5.8` + `ws@8.22.0`) | Portable Linux x86_64 (AppImage) |

---

## Приоритетный план исправлений на следующий релиз
1. Обновить `ws` до `>= 8.23.0` (`npm audit fix`) и запланировать обновление `electron` (`^34.2.0` → актуальная поддерживаемая версия).
2. Убрать `execSync` в `electron/rdpHandler.cjs` (заменить на `execFileSync` с `shell: false`) и убрать передачу пароля FreeRDP через CLI-аргумент `/p:...` на Linux.
3. Добавить random `token`-авторизацию в локальный WebSocket-прокси RDP (`electron/rdpProxy.cjs`) по аналогии с `vncProxy.cjs` / `spiceProxy.cjs`.
4. Заменить fallback-ключ `getLogEncryptionKey()` в `electron/main.cjs:308-312` на криптостойкий случайный ключ (`safeStorage` / keychain) и добавить `hostVerifier` в `ssh2`/`ssh2-sftp-client`.
