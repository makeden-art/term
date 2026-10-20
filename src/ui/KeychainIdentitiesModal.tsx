import { useState } from "react";

type Props = {
  open: boolean;
  onClose: () => void;
  identities: string[];
  onSaveIdentities: (items: string[]) => void;
  setToast?: (msg: string) => void;
};

export function KeychainIdentitiesModal({
  open,
  onClose,
  identities,
  onSaveIdentities,
  setToast
}: Props) {
  const [newUsername, setNewUsername] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const val = newUsername.trim();
    if (!val) return;
    if (identities.includes(val)) {
      setError(`Пользователь «${val}» уже добавлен в список.`);
      return;
    }
    const next = [...identities, val];
    onSaveIdentities(next);
    setNewUsername("");
    setError(null);
    setToast?.(`Пользователь «${val}» добавлен в Identities`);
  };

  const handleRemove = (name: string) => {
    const next = identities.filter((u) => u !== name);
    onSaveIdentities(next);
    setToast?.(`Пользователь «${name}» удален`);
  };

  return (
    <div className="modalOverlay" style={{ zIndex: 12000 }}>
      <div className="modal" style={{ maxWidth: 460 }}>
        <div className="modalTitle">
          <b>Пользователи (Keychain / Identities)</b>
          <span className="muted" style={{ fontSize: 12 }}>
            Список сохраненных имен для быстрого выбора в Новом хосте
          </span>
        </div>

        {error && (
          <div style={{ color: "rgba(255,77,79,0.9)", fontSize: 12, marginBottom: 8 }}>
            {error}
          </div>
        )}

        <form onSubmit={handleAdd} style={{ display: "flex", gap: 8, margin: "12px 0 8px" }}>
          <input
            type="text"
            placeholder="Имя пользователя (например: root, admin, ubuntu)"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            style={{ flex: 1 }}
          />
          <button type="submit" className="btn" disabled={!newUsername.trim()}>
            + Добавить
          </button>
        </form>

        <div style={{ maxHeight: 240, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4, margin: "8px 0" }}>
          {identities.length === 0 ? (
            <div className="muted" style={{ fontSize: 13, padding: "12px 0" }}>
              Список пуст. Добавьте имя пользователя выше.
            </div>
          ) : (
            identities.map((name) => (
              <div
                key={name}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "6px 10px",
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  borderRadius: 6
                }}
              >
                <div style={{ fontWeight: 500, fontSize: 13 }}>👤 {name}</div>
                <button
                  type="button"
                  className="btn icon"
                  style={{ color: "rgba(255,100,100,0.8)", fontSize: 14, padding: "0 6px" }}
                  onClick={() => handleRemove(name)}
                  title="Удалить"
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>

        <div className="modalActions" style={{ marginTop: 12 }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
