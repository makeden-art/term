import { useState } from "react";
import type { UserIdentity } from "./models";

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
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [identityFile, setIdentityFile] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const uName = name.trim();
    const uUser = username.trim();
    if (!uName && !uUser) {
      setError("Укажите хотя бы имя профиля или пользователя.");
      return;
    }

    const finalName = uName || uUser;
    const finalUser = uUser || uName;

    if (identities.some((i) => i.name.toLowerCase() === finalName.toLowerCase())) {
      setError(`Профиль «${finalName}» уже существует.`);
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
    setName("");
    setUsername("");
    setPassword("");
    setIdentityFile("");
    setError(null);
    setToast?.(`Профиль «${finalName}» добавлен в Identities`);
  };

  const handleRemove = (id: string, profileName: string) => {
    const next = identities.filter((u) => u.id !== id);
    onSaveIdentities(next);
    setToast?.(`Профиль «${profileName}» удален`);
  };

  return (
    <div className="modalOverlay" style={{ zIndex: 12000 }}>
      <div className="modal" style={{ maxWidth: 480, width: "100%" }}>
        <div className="modalTitle">
          <b>Профили пользователей (Identities)</b>
          <span className="muted" style={{ fontSize: 12 }}>
            Сохраненные профили (логин, пароль, SSH ключ) для быстрого выбора
          </span>
        </div>

        {error && (
          <div style={{ color: "rgba(255,77,79,0.9)", fontSize: 12, margin: "6px 0" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleAdd} style={{ display: "flex", flexDirection: "column", gap: 8, margin: "14px 0" }}>
          {/* 1. Profile Name */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title="Имя профиля">
              🪪
            </span>
            <input
              type="text"
              placeholder="Имя профиля (например: administrator, devops)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
            />
          </div>

          {/* 2. Username */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title="Имя пользователя">
              👤
            </span>
            <input
              type="text"
              placeholder="Имя пользователя (username, например: root, admin)"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
            />
          </div>

          {/* 3. Password */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title="Пароль">
              💬
            </span>
            <input
              type={showPassword ? "text" : "password"}
              placeholder="Пароль (опционально)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
            />
            <button
              type="button"
              className="btn icon"
              onClick={() => setShowPassword((v) => !v)}
              style={{ background: "none", border: "none", cursor: "pointer", opacity: 0.7, padding: "4px" }}
              title={showPassword ? "Скрыть пароль" : "Показать пароль"}
            >
              {showPassword ? "👁️" : "👁️‍🗨️"}
            </button>
          </div>

          {/* 4. SSH Key Selector */}
          <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "0 10px" }}>
            <span style={{ fontSize: 16, marginRight: 8, opacity: 0.8 }} title="SSH ключ">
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
              <option value="" style={{ background: "#1a2233" }}>-- Без SSH ключа --</option>
              {identityCandidates.map((k) => (
                <option key={k.path} value={k.path} style={{ background: "#1a2233" }}>
                  {k.name} ({k.path})
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            className="btn"
            style={{ marginTop: 6 }}
            disabled={!name.trim() && !username.trim()}
          >
            + Добавить профиль
          </button>
        </form>

        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
          Сохраненные профили ({identities.length}):
        </div>

        <div style={{ maxHeight: 220, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
          {identities.length === 0 ? (
            <div className="muted" style={{ fontSize: 13, padding: "12px 0", textAlign: "center" }}>
              Список профилей пуст. Заполните форму выше для добавления.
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
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  borderRadius: 8
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                    <span>🪪 {item.name}</span>
                    <span className="muted" style={{ fontWeight: 400, fontSize: 11 }}>({item.username})</span>
                  </div>
                  <div className="muted" style={{ fontSize: 11, display: "flex", gap: 10 }}>
                    <span>{item.password ? "🔑 Пароль: ••••••••" : "Пароль: нет"}</span>
                    <span>{item.identityFile ? `🗝️ Ключ: ${item.identityFile.split(/[/\\]/).pop()}` : "Ключ: нет"}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn icon"
                  style={{ color: "rgba(255,100,100,0.8)", fontSize: 14, padding: "0 6px" }}
                  onClick={() => handleRemove(item.id, item.name)}
                  title="Удалить"
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>

        <div className="modalActions" style={{ marginTop: 14 }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
