import { useEffect, useState } from "react";
import { useI18n } from "./i18n";

type KeyItem = {
  path: string;
  name: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onKeysChanged?: () => void;
  setToast?: (msg: string) => void;
};

export function KeychainKeysModal({ open, onClose, onKeysChanged, setToast }: Props) {
  const { t } = useI18n();
  const [keys, setKeys] = useState<KeyItem[]>([]);
  const [sshDir, setSshDir] = useState<string>("~/.ssh");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New key generator state
  const [showGen, setShowGen] = useState(false);
  const [genName, setGenName] = useState("");
  const [genType, setGenType] = useState<"ed25519" | "rsa">("ed25519");
  const [genPassphrase, setGenPassphrase] = useState("");
  const [genLoading, setGenLoading] = useState(false);

  // Public key view/copy state
  const [viewPub, setViewPub] = useState<{ name: string; content: string } | null>(null);

  const loadKeys = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.api.sshListIdentityFiles();
      if (res.ok && res.files) {
        setKeys(res.files);
        if (res.dir) setSshDir(res.dir);
      } else {
        setError(res.error || t("Не удалось загрузить список ключей", "Failed to load keys list"));
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadKeys();
      setShowGen(false);
      setViewPub(null);
    }
  }, [open]);

  if (!open) return null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenLoading(true);
    setError(null);
    try {
      const res = await window.api.sshGenerateKey({
        keyName: genName.trim() || `id_${genType}_dmterm`,
        keyType: genType,
        passphrase: genPassphrase
      });
      if (res.ok) {
        setToast?.(t(`SSH ключ «${res.name}» успешно создан`, `SSH key "${res.name}" successfully created`));
        setShowGen(false);
        setGenName("");
        setGenPassphrase("");
        await loadKeys();
        onKeysChanged?.();
      } else {
        setError(res.error || t("Ошибка генерации ключа", "Key generation error"));
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGenLoading(false);
    }
  };

  const handleReadPub = async (k: KeyItem) => {
    try {
      const res = await window.api.sshReadPublicKey({ keyPath: k.path });
      if (res.ok && res.content) {
        setViewPub({ name: k.name, content: res.content });
      } else {
        setToast?.(res.error || t("Файл открытого ключа (.pub) отсутствует", "Public key (.pub) file not found"));
      }
    } catch (e: any) {
      setToast?.(e.message);
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setToast?.(t("Открытый ключ скопирован в буфер обмена!", "Public key copied to clipboard!"));
  };

  return (
    <div className="modalOverlay" style={{ zIndex: 12000 }}>
      <div className="modal" style={{ maxWidth: 540 }}>
        <div className="modalTitle">
          <b>{t("SSH Ключи (Keychain / Keys)", "SSH Keys (Keychain / Keys)")}</b>
          <span className="muted" style={{ fontSize: 12 }}>
            {t("Каталог", "Directory")}: {sshDir}
          </span>
        </div>

        {error && (
          <div style={{ color: "rgba(255,77,79,0.9)", fontSize: 12, marginBottom: 8 }}>
            {error}
          </div>
        )}

        {!showGen ? (
          <>
            <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, margin: "8px 0" }}>
              {loading ? (
                <div className="muted" style={{ fontSize: 13, padding: 12 }}>{t("Чтение ключей…", "Reading keys…")}</div>
              ) : keys.length === 0 ? (
                <div className="muted" style={{ fontSize: 13, padding: 12 }}>{t("В каталоге ~/.ssh нет приватных ключей.", "No private keys found in ~/.ssh directory.")}</div>
              ) : (
                keys.map((k) => (
                  <div
                    key={k.path}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "8px 10px",
                      background: "rgba(255,255,255,0.04)",
                      border: "1px solid rgba(255,255,255,0.08)",
                      borderRadius: 6
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>🔑 {k.name}</div>
                      <div className="muted" style={{ fontSize: 11 }}>{k.path}</div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ fontSize: 11, padding: "2px 8px" }}
                        onClick={() => void handleReadPub(k)}
                        title={t("Просмотреть открытый ключ (.pub)", "View public key (.pub)")}
                      >
                        .pub
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {viewPub && (
              <div style={{ marginTop: 8, padding: 8, background: "rgba(0,0,0,0.3)", borderRadius: 6, border: "1px solid rgba(255,255,255,0.08)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Открытый ключ", "Public key")} ({viewPub.name}.pub):</span>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ fontSize: 10, padding: "2px 6px" }}
                    onClick={() => void handleCopy(viewPub.content)}
                  >
                    {t("Копировать", "Copy")}
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={3}
                  value={viewPub.content}
                  style={{ width: "100%", fontSize: 11, fontFamily: "monospace", resize: "none" }}
                  onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                />
              </div>
            )}

            <div className="modalActions" style={{ marginTop: 12 }}>
              <button type="button" className="btn secondary" onClick={onClose}>
                {t("Закрыть", "Close")}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setShowGen(true);
                  setError(null);
                }}
              >
                {t("+ Создать новый SSH ключ", "+ Create new SSH key")}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleGenerate}>
            <div className="row" style={{ marginTop: 8 }}>
              <div className="field">
                <label>{t("Тип ключа", "Key type")}</label>
                <select
                  value={genType}
                  onChange={(e) => setGenType(e.target.value as "ed25519" | "rsa")}
                >
                  <option value="ed25519">Ed25519 ({t("Рекомендуется, быстрый и современный", "Recommended, fast & modern")})</option>
                  <option value="rsa">RSA 3072-bit ({t("Совместимость со старыми системами", "Legacy compatibility")})</option>
                </select>
              </div>

              <div className="field">
                <label>{t("Имя файла ключа", "Key file name")}</label>
                <input
                  type="text"
                  placeholder={t(`например: id_${genType}_dmterm`, `e.g. id_${genType}_dmterm`)}
                  value={genName}
                  onChange={(e) => setGenName(e.target.value)}
                />
              </div>

              <div className="field">
                <label>{t("Пароль ключа / Passphrase (опционально)", "Key passphrase (optional)")}</label>
                <input
                  type="password"
                  placeholder={t("Оставьте пустым для ключа без пароля", "Leave empty for key without password")}
                  value={genPassphrase}
                  onChange={(e) => setGenPassphrase(e.target.value)}
                />
              </div>

              <div className="modalActions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={genLoading}
                  onClick={() => setShowGen(false)}
                >
                  {t("Назад", "Back")}
                </button>
                <button type="submit" className="btn" disabled={genLoading}>
                  {genLoading ? t("Генерация…", "Generating…") : t("Сгенерировать (ssh-keygen)", "Generate (ssh-keygen)")}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
