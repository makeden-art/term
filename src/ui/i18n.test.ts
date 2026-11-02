import { describe, it, expect, beforeEach } from "vitest";
import { getLanguage, setLanguage, t, dictionary, STORAGE_KEY_LANGUAGE } from "./i18n";

describe("i18n module", () => {
  beforeEach(() => {
    let store: Record<string, string> = {};
    const mockStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
      clear: () => {
        store = {};
      }
    };
    (globalThis as any).localStorage = mockStorage;
  });

  it("defaults to ru if no language is set in localStorage", () => {
    expect(getLanguage()).toBe("ru");
  });

  it("persists language changes to localStorage", () => {
    setLanguage("en");
    expect(localStorage.getItem(STORAGE_KEY_LANGUAGE)).toBe("en");
    expect(getLanguage()).toBe("en");

    setLanguage("ru");
    expect(localStorage.getItem(STORAGE_KEY_LANGUAGE)).toBe("ru");
    expect(getLanguage()).toBe("ru");
  });

  it("translates inline dual phrases t(ru, en)", () => {
    setLanguage("ru");
    expect(t("Привет", "Hello")).toBe("Привет");

    setLanguage("en");
    expect(t("Привет", "Hello")).toBe("Hello");
  });

  it("translates dictionary keys", () => {
    setLanguage("ru");
    expect(t("menu.file")).toBe("Файл");
    expect(t("common.save")).toBe("Сохранить");

    setLanguage("en");
    expect(t("menu.file")).toBe("File");
    expect(t("common.save")).toBe("Save");
  });

  it("falls back to Russian dictionary or key if translation is missing", () => {
    setLanguage("en");
    expect(t("unknown.key")).toBe("unknown.key");
  });
});
