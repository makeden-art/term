import { useCallback, useEffect, useState } from "react";

export type Language = "ru" | "en";

export const STORAGE_KEY_LANGUAGE = "dmterm:ui:language";

/**
 * Get active language from localStorage or auto-detect from browser locale.
 * Defaults to 'ru'.
 */
export function getLanguage(): Language {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(STORAGE_KEY_LANGUAGE);
      if (saved === "ru" || saved === "en") {
        return saved;
      }
    }
  } catch {}

  if (typeof navigator !== "undefined" && navigator.language) {
    const l = navigator.language.toLowerCase();
    if (l.startsWith("ru") || l.startsWith("be") || l.startsWith("uk") || l.startsWith("kk")) {
      return "ru";
    }
    if (l.startsWith("en")) {
      return "en";
    }
  }

  return "ru";
}

type LanguageListener = (lang: Language) => void;
const listeners = new Set<LanguageListener>();

/**
 * Set current UI language and notify all active components.
 */
export function setLanguage(lang: Language): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY_LANGUAGE, lang);
    }
  } catch {}

  try {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.setAttribute("lang", lang);
    }
  } catch {}

  listeners.forEach((fn) => {
    try {
      fn(lang);
    } catch (e) {
      console.error("[i18n] listener error:", e);
    }
  });
}

/**
 * Subscribe to language changes.
 */
export function subscribeLanguage(fn: LanguageListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Common dictionary for key-based translations if needed */
export const dictionary: Record<Language, Record<string, string>> = {
  ru: {
    // Menu
    "menu.file": "Файл",
    "menu.edit": "Правка",
    "menu.view": "Вид",
    "menu.window": "Окно",
    "menu.keychain": "Связка ключей",
    "menu.settings": "Настройки",
    "menu.help": "Справка",

    // File
    "menu.file.exportConfig": "Экспорт конфигурации (JSON)…",
    "menu.file.importConfig": "Импорт конфигурации (JSON)…",
    "menu.file.importSshConfig": "Импорт файла SSH…",
    "menu.file.importCsv": "Импорт из CSV…",
    "menu.file.exit": "Выход",

    // Edit
    "menu.edit.undo": "Отменить",
    "menu.edit.redo": "Повторить",
    "menu.edit.cut": "Вырезать",
    "menu.edit.copy": "Копировать",
    "menu.edit.paste": "Вставить",
    "menu.edit.selectAll": "Выделить всё",

    // View
    "menu.view.reload": "Перезагрузить",
    "menu.view.forceReload": "Принудительная перезагрузка",
    "menu.view.toggleDevTools": "Инструменты разработчика",
    "menu.view.resetZoom": "Сбросить масштаб",
    "menu.view.zoomIn": "Увеличить масштаб",
    "menu.view.zoomOut": "Уменьшить масштаб",
    "menu.view.toggleFullscreen": "Полноэкранный режим",
    "menu.view.lightTheme": "Светлая тема",
    "menu.view.darkTheme": "Тёмная тема",

    // Window
    "menu.window.minimize": "Свернуть",
    "menu.window.close": "Закрыть",

    // Keychain
    "menu.keychain.keys": "SSH ключи (Keys)…",
    "menu.keychain.identities": "Пользователи (Identities)…",

    // Settings
    "menu.settings.changeMaster": "Сменить мастер-пароль…",
    "menu.settings.screenLock": "Автоблокировка экрана",
    "menu.settings.sessionTimeout": "Таймаут сессии SSH",
    "menu.settings.language": "Язык: Русский (RU)",
    "menu.settings.lockNow": "Заблокировать экран сейчас",

    // Help
    "menu.help.about": "О программе DMTerm",

    // Right dock
    "dock.commands": "Команды",
    "dock.sftp": "SFTP",
    "dock.logs": "Логи",
    "dock.logs.title": "Защищённый журнал сессий (AES-256)",

    // Common actions
    "common.save": "Сохранить",
    "common.cancel": "Отмена",
    "common.delete": "Удалить",
    "common.edit": "Изменить",
    "common.close": "Закрыть",
    "common.connect": "Подключиться",
    "common.settings": "Настройки",
    "common.search": "Поиск…",
    "common.loading": "Загрузка…"
  },
  en: {
    // Menu
    "menu.file": "File",
    "menu.edit": "Edit",
    "menu.view": "View",
    "menu.window": "Window",
    "menu.keychain": "Keychain",
    "menu.settings": "Settings",
    "menu.help": "Help",

    // File
    "menu.file.exportConfig": "Export configuration (JSON)…",
    "menu.file.importConfig": "Import configuration (JSON)…",
    "menu.file.importSshConfig": "Import SSH file…",
    "menu.file.importCsv": "Import from CSV…",
    "menu.file.exit": "Exit",

    // Edit
    "menu.edit.undo": "Undo",
    "menu.edit.redo": "Redo",
    "menu.edit.cut": "Cut",
    "menu.edit.copy": "Copy",
    "menu.edit.paste": "Paste",
    "menu.edit.selectAll": "Select all",

    // View
    "menu.view.reload": "Reload",
    "menu.view.forceReload": "Force reload",
    "menu.view.toggleDevTools": "Toggle DevTools",
    "menu.view.resetZoom": "Reset zoom",
    "menu.view.zoomIn": "Zoom in",
    "menu.view.zoomOut": "Zoom out",
    "menu.view.toggleFullscreen": "Toggle fullscreen",
    "menu.view.lightTheme": "Light theme",
    "menu.view.darkTheme": "Dark theme",

    // Window
    "menu.window.minimize": "Minimize",
    "menu.window.close": "Close",

    // Keychain
    "menu.keychain.keys": "SSH Keys…",
    "menu.keychain.identities": "Users (Identities)…",

    // Settings
    "menu.settings.changeMaster": "Change master password…",
    "menu.settings.screenLock": "Screen auto-lock",
    "menu.settings.sessionTimeout": "SSH session timeout",
    "menu.settings.language": "Language: English (EN)",
    "menu.settings.lockNow": "Lock screen now",

    // Help
    "menu.help.about": "About DMTerm",

    // Right dock
    "dock.commands": "Commands",
    "dock.sftp": "SFTP",
    "dock.logs": "Logs",
    "dock.logs.title": "Secure Session Logs (AES-256)",

    // Common actions
    "common.save": "Save",
    "common.cancel": "Cancel",
    "common.delete": "Delete",
    "common.edit": "Edit",
    "common.close": "Close",
    "common.connect": "Connect",
    "common.settings": "Settings",
    "common.search": "Search…",
    "common.loading": "Loading…"
  }
};

/**
 * Translate a phrase.
 * Can be called with:
 * 1. t(ruText, enText) -> returns enText if language is 'en', ruText otherwise.
 * 2. t(key) -> looks up in dictionary, falls back to key.
 */
export function t(ruOrKey: string, en?: string): string {
  const currentLang = getLanguage();
  if (en !== undefined) {
    return currentLang === "en" ? en : ruOrKey;
  }
  const dict = dictionary[currentLang];
  if (dict && dict[ruOrKey]) {
    return dict[ruOrKey];
  }
  const ruDict = dictionary.ru;
  if (ruDict && ruDict[ruOrKey]) {
    return ruDict[ruOrKey];
  }
  return ruOrKey;
}

/**
 * React hook for reactive i18n support in components.
 */
export function useI18n() {
  const [lang, setLangState] = useState<Language>(getLanguage);

  useEffect(() => {
    return subscribeLanguage((newLang) => {
      setLangState(newLang);
    });
  }, []);

  const translate = useCallback(
    (ruOrKey: string, en?: string): string => {
      if (en !== undefined) {
        return lang === "en" ? en : ruOrKey;
      }
      const dict = dictionary[lang];
      if (dict && dict[ruOrKey]) {
        return dict[ruOrKey];
      }
      const ruDict = dictionary.ru;
      if (ruDict && ruDict[ruOrKey]) {
        return ruDict[ruOrKey];
      }
      return ruOrKey;
    },
    [lang]
  );

  const toggleLanguage = useCallback(() => {
    const nextLang: Language = lang === "ru" ? "en" : "ru";
    setLanguage(nextLang);
  }, [lang]);

  return {
    lang,
    setLang: setLanguage,
    toggleLang: toggleLanguage,
    t: translate,
    isRu: lang === "ru",
    isEn: lang === "en"
  };
}
