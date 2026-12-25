# Отчёт по безопасности DMTerm (v0.1.124)

**Дата проверки:** 2026-12-25  
**Проверяемая версия:** `v0.1.124` (ветка `main`)  
**Область проверки:** исходный код (`electron/`, `src/`, `Dockerfile`, `package-lock.json`) и артефакты сборки (`dist/`, `release2/win-unpacked/resources/app.asar`, `DMTerm-0.1.124-x64.exe`, `DMTerm-0.1.124-x86_64.AppImage`).

---

## Использованные сканеры и инструменты

| Сканер / Методика | Точная версия | Область применения |
|---|---|---|
| **Trivy** (`trivy fs --scanners vuln,secret,misconfig`) | `0.77.0` | Зависимости (`package-lock.json`), секреты и конфигурации (`Dockerfile`), собранные артефакты (`dist/`, `app.asar`, `.exe`) |
| **`npm audit`** (`npm audit --omit=dev` и полный `npm audit`) | `npm 11.17.0` | Runtime-зависимости и полный граф зависимостей (включая build/test toolchain) |
| **3-фазный AI Security Review** (методика `/security-review` по гайду [СмыслоКод](https://smyslokod.ru/guides/security-review-v-claude-code): *Repository Context Research → Comparative Analysis → Vulnerability Assessment*, порог `confidence ≥ 8/10`) | Antigravity (Gemini) | Ручной аудит потоков данных и границ доверия в `electron/` и `src/`, включая все изменения `v0.1.119` → `v0.1.124` |
| **Автотесты и smoke-проверка** (`vitest 5.1.2`, `smoke:electron`) | `vitest 5.1.2`, `electron 45.6.2` | `13/13` файлов, `62/62` тестов (в т.ч. `src/ui/securityFixes.test.ts`, `src/ui/sshAuthPrompt.test.ts`, `src/ui/broadcastTargets.test.ts`), запуск `Electron 45.6.2` (`exit 0`) |

---

## 1. Аудит исходного кода и инфраструктуры (методика `/security-review`)

**Итог по исходному кодy (`electron/`, `src/`) и `Dockerfile`:** `0 HIGH`, `0 MEDIUM`, `0 LOW`, `0` захардкоженных секретов, `0` misconfigurations в `Dockerfile`, `0` вызовов `execSync` в `electron/*.cjs`.

| Проблема (`v0.1.115` → `v0.1.124`) | Severity | Статус | Реализованная защита |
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

### Новые изменения, проверенные в `v0.1.119` → `v0.1.124`
- **`src/ui/broadcastTargets.ts`, `src/ui/broadcastTargets.test.ts`, `src/ui/App.tsx` (`v0.1.124`):** изоляция Broadcast и Focus Mode — переход в режим фокуса автоматически выключает Broadcast и жёстко ограничивает цели ввода с клавиатуры и вставки сохранённых команд только текущей видимой панелью (предотвращение случайного выполнения команд на скрытых серверах).
- **`electron/rdpProxy.cjs` и `electron/tlsTrust.cjs` (`v0.1.120`–`v0.1.121`):** профили совместимости TLS (`tls12-compat`, `tls12-rsa`, `tls13-classic`) для Windows Server 2016/2019 выполняют обязательную пост-handshake TOFU-проверку (`verifyTofuCert`). IPC `rdp:trustCert` валидирует префикс `rdp:` и строгий SHA-256 hex (64 символа).
- **`electron/main.cjs` (`v0.1.121`–`v0.1.123`):** запись конфига и Vault сериализована через `enqueueConfigWrite`; учётные данные SSH/RDP/jump изолированы через `allowedUserHosts()`; диагностический лог `logSshAutoDebug` (лимит 64 КБ) пишет только метаданные и **не** сохраняет пароли или ключи.

---

## 2. Сканирование зависимостей (`Trivy 0.77.0` и `npm audit`)

### Runtime-зависимости и бинарный Electron
- **`Trivy 0.77.0`** (`trivy fs --scanners vuln,secret,misconfig .`, обновлённая база уязвимостей от 2026-12-25):
  - **`package-lock.json`:** **`0` уязвимостей** (`Critical: 0, High: 0, Medium: 0, Low: 0`) — `ws` `8.23.1`.
  - **`electron` (входит в `.exe` / `.AppImage`):** **`45.6.2`** (`0` уязвимостей по `Trivy` и `npm audit`).
  - **`Secrets`:** `0`; **`Dockerfile` misconfigurations:** `0`.
- **`npm audit --omit=dev`** (`npm 11.17.0`): **`found 0 vulnerabilities`**.

### Полный граф с `devDependencies` (инструменты сборки/тестов)
- **`Trivy 0.77.0 --include-dev-deps`:** `27` записей (`0 Critical`, `21 High`, `6 Medium`, `0 Low`):
  - `tar@7.5.24` (`22`), `minimatch@10.2.6` (`2`), `minimatch@9.0.9` (`2`), `semver@7.7.4` (`1`).
- **`npm audit` (полный):** `8` записей (`0 critical`, `1 high` — `tar`, `7 moderate` — `@electron/universal`, `app-builder-lib`, `dmg-builder`, `electron-builder`, `electron-builder-squirrel-windows`, `minimatch`, `semver`; `0 low`).  
  *Примечание: все найденные записи относятся исключительно к dev-цепочке сборки `electron-builder` и **не попадают** в `app.asar` конечного пользователя.*

---

## 3. Сканирование сборки `v0.1.124` (Build Artifacts)

| Артефакт | Размер | SHA-256 | Trivy `secret` / проверка | Примечание |
|---|---|---|---|---|
| `dist/` (`index.html`, `index-DLlJO8s_.js`, `index-BGNpafoY.css`, `rdp_client_bg-Cus49fJ-.wasm`) | ~6.31 МБ | — | `secrets=0` | `.map`-файлов собственного кода и `.env` нет |
| `release2/win-unpacked/resources/app.asar` | — | — | `secrets=0` | Только `node_modules`, `assets`, `dist`, `electron`, `package.json`; подозрительных файлов: `0` |
| `DMTerm-0.1.124-x64.exe` | `114 747 139` байт | `077DD2A50BB09A68B391F51960E421FD15BC61B3C32F3456706FD1C2B751DAB6` | `secrets=0` | Portable Windows x64 (NSIS, Electron `45.6.2`) |
| `DMTerm-0.1.124-x86_64.AppImage` | `133 759 773` байт | `C0464585DE984E427039F15625750ECC9CB8EB6AFDCD9FF00AB9A2536251307B` | — (собрано из тех же исходников на VM 106, `62/62` тестов) | Portable Linux x86_64 (AppImage, Electron `45.6.2`) |
