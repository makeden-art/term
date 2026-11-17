import { useState } from "react";
import type { UserIdentity } from "./models";
import { useI18n } from "./i18n";

type KeyCandidate = {
  path: string;
  name: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  identities: UserIdentity[];
  onSaveIdentities: (items: UserIdentity[]) => void;
  identityCandidates?: KeyCandidate[];
  setToast?: (msg: string) => void;
};

export function KeychainIdentitiesModal({
  open,
  onClose,
  identities,
  onSaveIdentities,
  identityCandidates = [],
  setToast
}: Props) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [identityFile, setIdentityFile] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setUsername("");
    setPassword("");
    setIdentityFile("");
    setShowPassword(false);
    setError(null);
  };

  const startEdit = (item: UserIdentity) => {
    setEditingId(item.id);
    setName(item.name || "");
    setUsername(item.username || "");
    setPassword(item.password || "");
    setIdentityFile(item.identityFile || "");
    setShowPassword(false);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const uName = name.trim();
    const uUser = username.trim();
    if (!uName && !uUser) {
      setError(t("Укажите хотя бы имя профиля или пользователя.", "Specify at least profile name or username."));
      return;
    }

    const finalName = uName || uUser;
    const finalUser = uUser || uName;

    if (identities.some((i) => i.id !== editingId && i.name.toLowerCase() === finalName.toLowerCase())) {
      setError(t(`Профиль «${finalName}» уже существует.`, `Profile "${finalName}" already exists.`));
      return;
    }

    if (editingId) {
      const next = identities.map((i) =>
        i.id === editingId
          ? {
              ...i,
              name: finalName,
              username: finalUser,
              password: password.trim() ? password : undefined,
              identityFile: identityFile.trim() ? identityFile : undefined
            }
          : i
      );
      onSaveIdentities(next);
      resetForm();
      setToast?.(t(`Профиль «${finalName}» обновлён`, `Profile "${finalName}" updated`));
      return;
    }

    const newIdentity: UserIdentity = {
      id: "id_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: finalName,
      username: finalUser,
      password: password.trim() ? password : undefined,
      identityFile: identityFile.trim() ? identityFile : undefined
    };

    const next = [...identities, newIdentity];
    onSaveIdentities(next);
    resetForm();
    setToast?.(t(`Профиль «${finalName}» добавлен в Identities`, `Profile "${finalName}" added to Identities`));
  };

  const handleRemove = (id: string, profileName: string) => {
    const next = identities.filter((u) => u.id !== id);
    onSaveIdentities(next);
    if (editingId === id) resetForm();
    setToast?.(t(`Профиль «${profileName}» удален`, `Profile "${profileName}" removed`));
  };

  return (
    <div className="modalOverlay" style={{ zIndex: 12000 }}>
      <div className="modal" style={{ maxWidth: 480, width: "100%" }}>
        <div className="modalTitle">
          <b>{t("Профили пользователей (Identities)", "User Profiles (Identities)")}</b>
          <span className="muted" style={{ fontSize: 12 }}>
            {t("Сохраненные профили (логин, пароль, SSH ключ) для быстрого выбора", "Saved profiles (login, password, SSH key) for quick selection")}
          </span>
        </div>

        {error && (
          <div style={{ color: "rgba(255,77,79,0.9)", fontSize: 12, margin: "6px 0" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 8, margin: "14px 0" }}>
          {/* 1. Profile Name */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title={t("Имя профиля", "Profile name")}>
              🪪
            </span>
            <input
              type="text"
              placeholder={t("Имя профиля (например: administrator, devops)", "Profile name (e.g. administrator, devops)")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
            />
          </div>

          {/* 2. Username */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title={t("Имя пользователя", "Username")}>
              👤
            </span>
            <input
              type="text"
              placeholder={t("Имя пользователя (username, например: root, admin)", "Username (e.g. root, admin)")}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
            />
          </div>

          {/* 3. Password */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title={t("Пароль", "Password")}>
              💬
            </span>
            <input
              type={showPassword ? "text" : "password"}
              placeholder={t("Пароль (опционально)", "Password (optional)")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
            />
            <button
              type="button"
              className="btn icon"
              onClick={() => setShowPassword((v) => !v)}
              style={{ background: "none", border: "none", cursor: "pointer", opacity: 0.7, padding: "4px" }}
              title={showPassword ? t("Скрыть пароль", "Hide password") : t("Показать пароль", "Show password")}
            >
              {showPassword ? "👁️" : "👁️‍🗨️"}
            </button>
          </div>

          {/* 4. SSH Key Selector */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title={t("SSH ключ", "SSH key")}>
              🔑
            </span>
            <select
              value={identityFile}
              onChange={(e) => setIdentityFile(e.target.value)}
              style={{
                flex: 1,
                background: "transparent",
                border: "none",
                color: "inherit",
                padding: "8px 0",
                outline: "none",
                cursor: "pointer"
              }}
            >
              <option value="" style={{ background: "#1a2233" }}>{t("-- Без SSH ключа --", "-- No SSH key --")}</option>
              {identityCandidates.map((k) => (
                <option key={k.path} value={k.path} style={{ background: "#1a2233" }}>
                  {k.name} ({k.path})
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            <button
              type="submit"
              className="btn"
              style={{ flex: 1 }}
              disabled={!name.trim() && !username.trim()}
            >
              {editingId ? t("💾 Сохранить изменения", "💾 Save changes") : t("+ Добавить профиль", "+ Add profile")}
            </button>
            {editingId && (
              <button
                type="button"
                className="btn secondary"
                onClick={resetForm}
              >
                {t("Отмена", "Cancel")}
              </button>
            )}
          </div>
        </form>

        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
          {t("Сохраненные профили", "Saved profiles")} ({identities.length}):
        </div>

        <div style={{ maxHeight: 220, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
          {identities.length === 0 ? (
            <div className="muted" style={{ fontSize: 13, padding: "12px 0", textAlign: "center" }}>
              {t("Список профилей пуст. Заполните форму выше для добавления.", "Profile list is empty. Fill out the form above to add.")}
            </div>
          ) : (
            identities.map((item) => (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 12px",
                  background: editingId === item.id ? "rgba(78, 161, 255, 0.12)" : "rgba(255,255,255,0.04)",
                  border: editingId === item.id ? "1px solid rgba(78, 161, 255, 0.5)" : "1px solid rgba(255,255,255,0.08)",
                  borderRadius: 8
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                    <span>🪪 {item.name}</span>
                    <span className="muted" style={{ fontWeight: 400, fontSize: 11 }}>({item.username})</span>
                  </div>
                  <div className="muted" style={{ fontSize: 11, display: "flex", gap: 10 }}>
                    <span>{item.password ? t("🔑 Пароль: ••••••••", "🔑 Password: ••••••••") : t("Пароль: нет", "Password: none")}</span>
                    <span>{item.identityFile ? `🗝️ ${t("Ключ", "Key")}: ${item.identityFile.split(/[/\\]/).pop()}` : t("Ключ: нет", "Key: none")}</span>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button
                    type="button"
                    className="btn icon"
                    style={{ fontSize: 13, padding: "2px 6px", opacity: 0.85 }}
                    onClick={() => startEdit(item)}
                    title={t("Редактировать", "Edit")}
                  >
                    ✏️
                  </button>
                  <button
                    type="button"
                    className="btn icon"
                    style={{ color: "rgba(255,100,100,0.8)", fontSize: 14, padding: "0 6px" }}
                    onClick={() => handleRemove(item.id, item.name)}
                    title={t("Удалить", "Delete")}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="modalActions" style={{ marginTop: 14 }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            {t("Закрыть", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
