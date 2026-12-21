# Отчёт по безопасности DMTerm (v0.1.123)

**Дата проверки:** 2026-12-21  
**Проверяемая версия:** `v0.1.123` (ветка `main`)  
**Область проверки:** исходный код (`electron/`, `src/`, `Dockerfile`, `package-lock.json`) и артефакты сборки (`dist/`, `release2/win-unpacked/resources/app.asar`, `DMTerm-0.1.123-x64.exe`, `DMTerm-0.1.123-x86_64.AppImage`).

---

## Использованные сканеры и инструменты

| Сканер / Методика | Точная версия | Область применения |
|---|---|---|
| **Trivy** (`trivy fs --scanners vuln,secret,misconfig`) | `0.77.0` | Зависимости (`package-lock.json`), секреты и конфигурации (`Dockerfile`), собранные артефакты (`dist/`, `app.asar`, `.exe`) |
| **`npm audit`** (`npm audit --omit=dev` и полный `npm audit`) | `npm 11.17.0` | Runtime-зависимости и полный граф зависимостей (включая build/test toolchain) |
| **3-фазный AI Security Review** (методика `/security-review` по гайду [СмыслоКод](https://smyslokod.ru/guides/security-review-v-claude-code): *Repository Context Research → Comparative Analysis → Vulnerability Assessment*, порог `confidence ≥ 8/10`) | Antigravity (Gemini) | Ручной аудит потоков данных и границ доверия в `electron/` и `src/`, включая все изменения `v0.1.119` → `v0.1.123` |
| **Автотесты и smoke-проверка** (`vitest 5.1.2`, `smoke:electron`) | `vitest 5.1.2`, `electron 45.6.2` | `12/12` файлов, `57/57` тестов (в т.ч. `src/ui/securityFixes.test.ts` и `src/ui/sshAuthPrompt.test.ts`), запуск `Electron 45.6.2` (`exit 0`) |

---

## 1. Аудит исходного кода и инфраструктуры (методика `/security-review`)

**Итог по исходному коду (`electron/`, `src/`) и `Dockerfile`:** `0 HIGH`, `0 MEDIUM`, `0 LOW`, `0` захардкоженных секретов, `0` misconfigurations в `Dockerfile`, `0` вызовов `execSync` в `electron/*.cjs`.

| Проблема (`v0.1.115` → `v0.1.123`) | Severity | Статус | Реализованная защита |
|---|---|---|---|
| `electron/rdpHandler.cjs`, `spiceHandler.cjs` (`execSync` c shell) | **HIGH** | **Исправлено** | Все вызовы `execSync` (`cmdkey`, `subst`, `where`/`which`) заменены на `execFileSync` без shell (`0` вызовов `execSync` в `electron/*.cjs`). |
| `electron/rdpHandler.cjs` (пароль `xfreerdp` в `/p:`, ответ `command`, `/cert:ignore`) | **MEDIUM** | **Исправлено** | Пароль на Linux передаётся через `stdin` (`/from-stdin`), включён `/cert:tofu`, ответ `command` содержит только путь к бинарнику. |
| `electron/rdpProxy.cjs` (локальный WS-сервер без токена) | **MEDIUM** | **Исправлено** | Обязательный 128-битный `token` в query (`?token=...`); неавторизованные подключения отклоняются с кодом `1008`. |
| `electron/main.cjs` (`getLogEncryptionKey()` fallback `sha256(path)`) | **MEDIUM** | **Исправлено** | Случайный 256-битный ключ (`crypto.randomBytes(32)`), защищённый через `electron.safeStorage` (с fallback прав `0600`). |
| `electron/rdpProxy.cjs`, `spiceProxy.cjs` (`rejectUnauthorized: false`) | **MEDIUM** | **Исправлено** | Строгая проверка при наличии `ca` (`rejectUnauthorized: true`) и TOFU-пиннинг для self-signed RDP/SPICE (`electron/tlsTrust.cjs` → `verifyTofuCert`). |
| `electron/main.cjs` (`ssh2` / `ssh2-sftp-client` без `hostVerifier`) | **MEDIUM** | **Исправлено** | Добавлен `hostVerifier` (`electron/tlsTrust.cjs` → `verifySshHostKey`) по `~/.ssh/known_hosts` с TOFU для новых хостов. |
| `electron/main.cjs` (`logs:read` без `path.basename`) | **LOW** | **Исправлено** | Нормализация `path.basename` и проверка префикса каталога `logsDir`. |
| `electron/main.cjs` (`BrowserWindow` без явного `sandbox: true`) | **LOW** | **Исправлено** | Явно задан `sandbox: true` в `webPreferences` вместе с `contextIsolation: true` и `nodeIntegration: false`. |
| `Dockerfile` (`DS-0002` `root`, `DS-0026` нет `HEALTHCHECK`) | **HIGH / LOW** | **Исправлено** | Добавлен непривилегированный пользователь `dmterm` (`USER dmterm`) и `HEALTHCHECK`; `trivy fs --scanners misconfig Dockerfile` → `0`. |

### Новые изменения, проверенные в `v0.1.119` → `v0.1.123`
- **`electron/rdpProxy.cjs` и `electron/tlsTrust.cjs`:** профили совместимости TLS (`tls12-compat`, `tls12-rsa`, `tls13-classic`) для Windows Server 2016/2019 выполняют обязательную пост-handshake TOFU-проверку (`verifyTofuCert`). IPC `rdp:trustCert` валидирует префикс `rdp:` и строгий SHA-256 hex (64 символа).
- **`electron/main.cjs`:** запись конфига и Vault сериализована через `enqueueConfigWrite`; учётные данные SSH/RDP/jump изолированы через `allowedUserHosts()`; диагностический лог `logSshAutoDebug` (лимит 64 КБ) пишет только метаданные (`ts`, `event`, `sessionId`, `promptLine`, `userHost`, `isTargetPrompt`, `hasPw`, `source`, `attempts`, `hasJump`, `jumpAuthed`, `sent`) и **не** сохраняет пароли или ключи.

---

## 2. Сканирование зависимостей (`Trivy 0.77.0` и `npm audit`)

### Runtime-зависимости и бинарный Electron
- **`Trivy 0.77.0`** (`trivy fs --scanners vuln,secret,misconfig .`, обновлённая база уязвимостей от 2026-12-21):
  - **`package-lock.json`:** **`0` уязвимостей** (`Critical: 0, High: 0, Medium: 0, Low: 0`) — `ws` `8.23.1`.
  - **`electron` (входит в `.exe` / `.AppImage`):** **`45.6.2`** (`0` уязвимостей по `Trivy` и `npm audit`).
  - **`Secrets`:** `0`; **`Dockerfile` misconfigurations:** `0`.
- **`npm audit --omit=dev`** (`npm 11.17.0`): **`found 0 vulnerabilities`**.

### Полный граф с `devDependencies` (инструменты сборки/тестов)
- **`Trivy 0.77.0 --include-dev-deps`:** `28` записей (`0 Critical`, `21 High`, `7 Medium`, `0 Low`):
  - `tar@7.5.24` (`22`), `minimatch@10.2.6` (`2`), `minimatch@9.0.9` (`2`), `glob@7.2.3` (`1`), `semver@7.7.4` (`1`).
- **`npm audit` (полный):** `13` записей (`0 critical`, `1 high` — `tar`, `12 moderate` — `electron-builder`, `app-builder-lib`, `@electron/asar`, `@electron/universal`, `dmg-builder`, `electron-builder-squirrel-windows`, `electron-winstaller`, `glob`, `minimatch`, `rimraf`, `semver`, `temp`; `0 low`).  
  *Примечание: все найденные записи относятся исключительно к dev-цепочке сборки `electron-builder` и **не попадают** в `app.asar` конечного пользователя.*

---

## 3. Сканирование сборки `v0.1.123` (Build Artifacts)

| Артефакт | Размер | SHA-256 | Trivy `secret` / проверка | Примечание |
|---|---|---|---|---|
| `dist/` (`index.html`, `index-D7mhFfYo.js`, `index-BGNpafoY.css`, `rdp_client_bg-Cus49fJ-.wasm`) | ~6.31 МБ | — | `secrets=0` | `.map`-файлов собственного кода и `.env` нет |
| `release2/win-unpacked/resources/app.asar` | — | — | `secrets=0` | Только `node_modules`, `assets`, `dist`, `electron`, `package.json`; подозрительных файлов: `0` |
| `DMTerm-0.1.123-x64.exe` | `114 750 805` байт | `F35C03D1C282221428F7F0418352788D295C33B44EC33F6795AF503F1134FE4C` | `secrets=0` | Portable Windows x64 (NSIS, Electron `45.6.2`) |
| `DMTerm-0.1.123-x86_64.AppImage` | `133 760 159` байт | `6E8EA2A4E64B6E0D020FFCB1F50B9C007653D4AFDC4A397C3A731D35F5530C67` | — (собрано из тех же исходников на VM 106, `57/57` тестов) | Portable Linux x86_64 (AppImage, Electron `45.6.2`) |
