# Лицензии сторонних открытых библиотек (Third-Party Licenses)

DMTerm распространяется по свободной лицензии **MIT** (см. [LICENSE](./LICENSE)) и построен на основе открытого программного обеспечения (Open Source) без закрытых проприетарных модулей.

Ниже приведён перечень основных открытых библиотек, используемых в DMTerm, с их версиями и лицензиями.

---

## Runtime / UI / сетевые протоколы

| Библиотека | Версия | Лицензия | Репозиторий / источник |
|---|---|---|---|
| `electron` *(включает Chromium — BSD-3-Clause, Node.js — MIT)* | `45.6.2` | `MIT` | https://github.com/electron/electron |
| `react` | `18.3.1` | `MIT` | https://github.com/facebook/react |
| `react-dom` | `18.3.1` | `MIT` | https://github.com/facebook/react |
| `@xterm/xterm` | `5.5.0` | `MIT` | https://github.com/xtermjs/xterm.js |
| `@xterm/addon-fit` | `0.10.0` | `MIT` | https://github.com/xtermjs/xterm.js |
| `node-pty` | `1.1.0` | `MIT` | https://github.com/microsoft/node-pty |
| `ssh2` | `1.17.0` | `MIT` | https://github.com/mscdex/ssh2 |
| `ssh2-sftp-client` | `11.0.0` | `Apache-2.0` | https://github.com/theophilusx/ssh2-sftp-client |
| `ironrdp-wasm` *(upstream IronRDP: MIT / Apache-2.0)* | `1.3.0` | `MIT` | https://github.com/electerm/ironrdp-wasm |
| `@novnc/novnc` | `1.7.0` | `MPL-2.0` | https://github.com/novnc/noVNC |
| `spice-client` | `1.2.0` | `LGPL-3.0-or-later` | https://github.com/zxdong262/spice-js |
| `ws` | `8.23.1` | `MIT` | https://github.com/websockets/ws |

### Совместимость с `MPL-2.0` и `LGPL-3.0-or-later`
Библиотеки **`@novnc/novnc`** (`MPL-2.0`) и **`spice-client`** (`LGPL-3.0-or-later`) используются как **неизменённые** открытые зависимости. Полный исходный код DMTerm открыт и опубликован в этом репозитории на GitHub, что позволяет свободно изучать, собирать и заменять используемые компоненты.

---

## Инструменты сборки и тестирования (`devDependencies`)

Эти пакеты используются только при разработке, сборке и тестировании и **не включаются** в runtime-сборку `app.asar`:

| Инструмент | Версия | Лицензия |
|---|---|---|
| `vite` | `8.4.2` | `MIT` |
| `typescript` | `5.9.3` | `Apache-2.0` |
| `vitest` | `5.1.2` | `MIT` |
| `electron-builder` | `26.18.1` | `MIT` |

---

## Внешние системные утилиты

Следующие программы **не вшиваются** в дистрибутив DMTerm, а вызываются напрямую из операционной системы пользователя (если установлены):

- **OpenSSH** (`ssh` / `ssh.exe`)
- **FreeRDP** (`xfreerdp`) / **Microsoft Remote Desktop** (`mstsc`)
- **virt-viewer / remote-viewer**
- **tmux**

Права и лицензии на эти утилиты принадлежат их соответствующим авторам и распространяются согласно лицензиям конкретной ОС / пакета.
