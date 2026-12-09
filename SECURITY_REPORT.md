# Отчёт по безопасности DMTerm (v0.1.116)

**Дата проверки:** 2026-12-09  
**Проверяемая версия:** `v0.1.116` (ветка `main`)  
**Область проверки:** исходный код (`electron/`, `src/`, `Dockerfile`, `package-lock.json`) и артефакты сборки (`dist/`, распакованный `app.asar`, `DMTerm-0.1.116-x64.exe`, `DMTerm-0.1.116-x86_64.AppImage`).

---

## Использованные сканеры и инструменты

| Сканер / Методика | Точная версия | Область применения |
|---|---|---|
| **Trivy** (`trivy fs --scanners vuln,secret,misconfig`) | `0.77.0` | Зависимости (`package-lock.json`), секреты и конфигурации (`Dockerfile`), собранные артефакты (`dist/`, `app.asar`, `.exe`, `.AppImage`) |
| **`npm audit`** (`npm audit --omit=dev` и полный `npm audit`) | `npm 11.17.0` | Runtime-зависимости и полный граф зависимостей (включая build/test toolchain) |
| **3-фазный AI Security Review** (методика `/security-review` по гайду [СмыслоКод](https://smyslokod.ru/guides/security-review-v-claude-code): *Repository Context Research → Comparative Analysis → Vulnerability Assessment*, порог `confidence ≥ 8/10`) | Antigravity (Gemini 4 Neon) | Ручной 3-фазный аудит потоков данных и границ доверия в `electron/` и `src/` *(локальный `Claude Code CLI 2.1.284` вернул ограничение аккаунта `claude.ai/restricted`)* |
| **Автотесты (`vitest run`)** | `vitest 3.2.4` | Регрессионные и security-тесты (`12/12` файлов, `51/51` тест пройден, в т.ч. `src/ui/securityFixes.test.ts`) |

---

## 1. Аудит исходного кода (методика `/security-review`)

**Итог по исходному коду (`electron/`, `src/`):** `0 HIGH`, `0 MEDIUM`, `0 LOW`, `0` захардкоженных секретов.  
Все `8` уязвимостей, выявленных на `v0.1.115`, полностью устранены в `v0.1.116`:

| Исходная находка (v0.1.115) | Severity | Категория | Статус (v0.1.116) | Реализованная защита |
|---|---|---|---|---|
| `electron/rdpHandler.cjs` + `electron/spiceHandler.cjs` (`execSync` c shell-интерполяцией) | **HIGH** | `command_injection` | **Исправлено** | Все вызовы `execSync` (`cmdkey`, `subst`, `where`/`which`) заменены на `execFileSync` с передачей аргументов массивом без shell; в `electron/*.cjs` `0` вызовов `execSync`. |
| `electron/rdpHandler.cjs` (пароль FreeRDP в CLI `/p:` и в ответе `command`, `/cert:ignore`) | **MEDIUM** | `insecure_data_handling` | **Исправлено** | На Linux пароль передаётся через `stdin` (`/from-stdin`), `/cert:ignore` заменён на `/cert:tofu`, в ответе `command` возвращается только путь к бинарнику. |
| `electron/rdpProxy.cjs` (локальный WS-сервер RDP-прокси без токена) | **MEDIUM** | `auth_bypass` | **Исправлено** | Добавлен случайный 128-битный `token` (`crypto.randomBytes(16)`); WS-подключения к `127.0.0.1` без валидного `?token=...` отклоняются с кодом `1008` (проверено автотестом). |
| `electron/main.cjs` (`getLogEncryptionKey()` fallback `sha256(path)`) | **MEDIUM** | `crypto_misuse` | **Исправлено** | При заблокированном Vault используется случайный 256-битный ключ (`crypto.randomBytes(32)`), сохраняемый через `electron.safeStorage` (с fallback прав `0600`). |
| `electron/rdpProxy.cjs`, `electron/spiceProxy.cjs` (`rejectUnauthorized: false` без проверки) | **MEDIUM** | `tls_validation` | **Исправлено** | В `spiceProxy.cjs` при наличии `ca` включена строгая проверка `rejectUnauthorized: true`; для self-signed RDP/SPICE внедрена TOFU-проверка отпечатков (`electron/tlsTrust.cjs` → `verifyTofuCert`). |
| `electron/main.cjs` (`ssh2` / `ssh2-sftp-client` без `hostVerifier`) | **MEDIUM** | `auth_bypass` / `tls_validation` | **Исправлено** | Добавлен `hostVerifier` (`electron/tlsTrust.cjs` → `verifySshHostKey`) для SFTP и multi-hop jump-туннелей с приоритетом `~/.ssh/known_hosts` и TOFU для новых хостов. |
| `electron/main.cjs` (`logs:read` без `path.basename` / проверки каталога) | **LOW** | `path_traversal` | **Исправлено** | В `logs:read` добавлена нормализация `path.basename(String(logId))` и проверка префикса `path.resolve(logsDir) + path.sep`. |
| `electron/main.cjs` (`BrowserWindow` без явного `sandbox: true`) | **LOW** | `electron_hardening` | **Исправлено** | В `webPreferences` явно задан `sandbox: true` вместе с `contextIsolation: true` и `nodeIntegration: false`. |

### Проверенные криптографические и архитектурные механизмы
- **Хранилище секретов (Vault):** `AES-256-GCM` со случайным 12-байтным IV (`crypto.randomBytes(12)`) и KDF `scrypt` (`N=32768, r=8, p=1`, 16-байтная случайная соль) — `electron/main.cjs`.
- **Зашифрованный экспорт профилей:** `AES-256-GCM` + `scrypt` + 16-байтная соль и 12-байтный IV.
- **Preload-изоляция:** обмен через `contextBridge.exposeInMainWorld("api", ...)` без прямого экспорта `ipcRenderer` (`electron/preload.cjs`).
- **Локальные VNC / SPICE / RDP WS-прокси:** слушают только `127.0.0.1` и требуют 128-битный случайный `token`.

---

## 2. Сканирование зависимостей (`Trivy 0.77.0` и `npm audit`)

### Runtime-зависимости (попадают в приложение)
- **`Trivy 0.77.0`** (`trivy fs --scanners vuln,secret,misconfig .`):
  - **`package-lock.json`:** **`0` уязвимостей** (`Critical: 0, High: 0, Medium: 0, Low: 0`) — `ws` обновлён с `8.22.0` до `8.23.1` (`CVE-2026-140009` / `GHSA-37g9-w4hg-h9qr` закрыта).
  - **`Secrets` в репозитории:** `0`.
  - **`Misconfigurations` (`Dockerfile`, используется только как опциональный build-контейнер):** `1 HIGH` (`DS-0002` — пользователь `root`), `1 LOW` (`DS-0026` — не задан `HEALTHCHECK`).
- **`npm audit --omit=dev`** (`npm 11.17.0`): **`found 0 vulnerabilities`**.

### Полный граф зависимостей (включая `devDependencies` / инструменты сборки и тестов)
- **`Trivy 0.77.0 --include-dev-deps`** по `package-lock.json`: `202` записи (`6 CRITICAL`, `97 HIGH`, `85 MEDIUM`, `14 LOW`) — преимущественно dev/build toolchain (`electron-builder` / `app-builder-lib`, `tar`, `vite`, `vitest`, `tinypool`, `axios`, `@xmldom/xmldom` и др.), не попадающие в `app.asar`, а также бинарный рантайм `electron@34.5.8` (`12 HIGH` по БД Trivy, обновление запланировано на следующую минорную итерацию с пересборкой `node-pty`).
- **`npm audit`** (полный, `npm 11.17.0`): `44` уязвимости (`6 critical`, `23 high`, `14 moderate`, `1 low`).

---

## 3. Сканирование сборки `v0.1.116` (Build Artifacts)

| Артефакт | Размер | SHA-256 | Trivy `vuln` / `secret` | Примечание |
|---|---|---|---|---|
| `dist/` (`index.html`, `index-CABcfAX7.js`, `index-vkK7p4Cj.css`, `rdp_client_bg-Cus49fJ-.wasm`) | ~6.34 МБ | — | `vulns=0`, `secrets=0` | `.map`-файлов собственного кода и `.env` нет |
| Распакованный `release/win-unpacked/resources/app.asar` | — | — | `vulns=0`, `secrets=0` | Внутри только `assets/`, `dist/`, `electron/`, `node_modules/`, `package.json`; `.env`/`.pem`/`.key` отсутствуют |
| `DMTerm-0.1.116-x64.exe` | `79 283 119` байт | `8229E413E20CA6961E4D763C448D47C87557EE73BAF17DD5E055D62D0CECC466` | `vulns=0`, `secrets=0` | Portable Windows x64 (NSIS) |
| `DMTerm-0.1.116-x86_64.AppImage` | `115 811 993` байт | `921CA1D6C5D0A9A2FD3A009A02E68FC8463E18BF31A871570799C6F7A4B100E5` | `vulns=0`, `secrets=0` | Portable Linux x86_64 (AppImage) |
