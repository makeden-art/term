# Отчёт по безопасности DMTerm (v0.1.119)

**Дата проверки:** 2026-12-15  
**Проверяемая версия:** `v0.1.119` (ветка `main`)  
**Область проверки:** исходный код (`electron/`, `src/`, `Dockerfile`, `package-lock.json`) и артефакты сборки (`dist/`, распакованный `app.asar`, `DMTerm-0.1.119-x64.exe`, `DMTerm-0.1.119-x86_64.AppImage`).

---

## Использованные сканеры и инструменты

| Сканер / Методика | Точная версия | Область применения |
|---|---|---|
| **Trivy** (`trivy fs --scanners vuln,secret,misconfig`) | `0.77.0` | Зависимости (`package-lock.json`), секреты и конфигурации (`Dockerfile`), собранные артефакты (`dist/`, `app.asar`, `.exe`, `.AppImage`) |
| **`npm audit`** (`npm audit --omit=dev` и полный `npm audit`) | `npm 11.17.0` | Runtime-зависимости и полный граф зависимостей (включая build/test toolchain) |
| **3-фазный AI Security Review** (методика `/security-review` по гайду [СмыслоКод](https://smyslokod.ru/guides/security-review-v-claude-code): *Repository Context Research → Comparative Analysis → Vulnerability Assessment*, порог `confidence ≥ 8/10`) | Antigravity (Gemini 4 Neon) | Ручной 3-фазный аудит потоков данных и границ доверия в `electron/` и `src/` *(локальный `Claude Code CLI 2.1.284` вернул ограничение аккаунта `claude.ai/restricted`)* |
| **Автотесты и smoke-проверка** (`vitest 5.1.2`, `smoke:electron`) | `vitest 5.1.2`, `electron 45.6.2` | `12/12` файлов, `51/51` тест (в т.ч. `src/ui/securityFixes.test.ts` и `src/ui/layoutTree.test.ts`), запуск `Electron 45.6.2` (`exit 0`) |

---

## 1. Аудит исходного кода и инфраструктуры (методика `/security-review`)

**Итог по исходному коду (`electron/`, `src/`) и `Dockerfile`:** `0 HIGH`, `0 MEDIUM`, `0 LOW`, `0` захардкоженных секретов, `0` misconfigurations в `Dockerfile`.

| Проблема (`v0.1.115` → `v0.1.119`) | Severity | Статус | Реализованная защита |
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

---

## 2. Сканирование зависимостей (`Trivy 0.77.0` и `npm audit`)

### Runtime-зависимости и бинарный Electron
- **`Trivy 0.77.0`** (`trivy fs --scanners vuln,secret,misconfig .`):
  - **`package-lock.json`:** **`0` уязвимостей** (`Critical: 0, High: 0, Medium: 0, Low: 0`) — `ws` обновлён до `8.23.1`.
  - **`electron` (входит в `.exe` / `.AppImage`):** обновлён с `34.5.8` до **`45.6.2`** (`0` уязвимостей по `Trivy` и `npm audit`).
  - **`Secrets`:** `0`; **`Dockerfile` misconfigurations:** `0`.
- **`npm audit --omit=dev`** (`npm 11.17.0`): **`found 0 vulnerabilities`**.

### Полный граф с `devDependencies` (инструменты сборки/тестов)
- Обновлены `vite` (`8.4.2`), `@vitejs/plugin-react` (`6.3.1`), `vitest` (`5.1.2`), `electron-builder` (`26.18.1`), `electron` (`45.6.2`).
- **`Trivy 0.77.0 --include-dev-deps`:** `27` записей (`0 Critical`, `21 High` — только сборочный `tar@7.5.24` внутри `electron-builder`, `6 Medium`, `0 Low`).
- **`npm audit` (полный):** `12` записей (`0 critical`, `1 high` — транзитивный `tar` внутри `electron-builder`, `11 moderate` — `glob`/`minimatch` внутри `electron-builder`).  
  *Примечание: `electron-builder` и `tar`/`glob`/`minimatch` работают только во время сборки и **не попадают** в `app.asar` конечного пользователя.*

---

## 3. Сканирование сборки `v0.1.119` (Build Artifacts)

| Артефакт | Размер | SHA-256 | Trivy `vuln` / `secret` | Примечание |
|---|---|---|---|---|
| `dist/` (`index.html`, `index-BcsOFAXY.js`, `index-BGNpafoY.css`, `rdp_client_bg-Cus49fJ-.wasm`) | ~6.31 МБ | — | `vulns=0`, `secrets=0` | `.map`-файлов собственного кода и `.env` нет |
| Распакованный `release/win-unpacked/resources/app.asar` | — | — | `vulns=0`, `secrets=0` | Только `assets/`, `dist/`, `electron/`, `node_modules/`, `package.json` |
| `DMTerm-0.1.119-x64.exe` | `114 746 523` байт | `14844365A9FC66D92D574AD838B15C3CBA36DBFD0AC8CE20E05568ED66D88432` | `vulns=0`, `secrets=0` | Portable Windows x64 (NSIS, Electron `45.6.2`) |
| `DMTerm-0.1.119-x86_64.AppImage` | `133 755 746` байт | `5509D11AEE4C67B4C9C0BCF303160901BA93B70BFAFF0E2A09BAFE8F28153748` | `vulns=0`, `secrets=0` | Portable Linux x86_64 (AppImage, Electron `45.6.2`) |
