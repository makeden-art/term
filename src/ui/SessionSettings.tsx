import React, { useMemo, useState, useEffect } from "react";
import type { Session, UserIdentity } from "./models";
import { useI18n } from "./i18n";

export function SessionSettings({
  isExpanded,
  onToggle,
  activeSession,
  updateActive,
  groups,
  sessions,
  vaultUnlocked,
  targetUserHost,
  effectiveTmuxName,
  setToast,
  identityCandidates,
  chooseIdentity,
  sessionSettingsRef,
  onOpenLogs,
  identities,
  onManageIdentities
}: {
  isExpanded: boolean;
  onToggle: () => void;
  activeSession: Session;
  updateActive: (patch: Partial<Session>) => void;
  groups: string[];
  sessions: Session[];
  vaultUnlocked: boolean;
  targetUserHost: string;
  effectiveTmuxName: string;
  setToast: (m: string) => void;
  identityCandidates: { path: string; name: string }[];
  chooseIdentity: (kind: "target" | string) => Promise<void>;
  sessionSettingsRef: React.RefObject<HTMLDivElement>;
  onOpenLogs?: () => void;
  identities?: UserIdentity[];
  onManageIdentities?: () => void;
}) {
  const { t } = useI18n();
  const jumpCount = activeSession.jumpProxies?.length || 0;
  const fwCount = activeSession.localForwardsList?.length || 0;

  const targetMode = activeSession.authType === "agent" ? "agent" : activeSession.authType === "privateKey" ? "key" : "password";
  const identityOptions = useMemo(() => {
    const list = [...identityCandidates];
    const add = (p?: string) => {
      if (p && !list.find((x) => x.path === p)) list.push({ path: p, name: p.split(/[\\/]/).pop() || p });
    };
    add(activeSession.identityFile);
    activeSession.jumpProxies?.forEach((j) => add(j.identityFile));
    return list;
  }, [identityCandidates, activeSession.identityFile, activeSession.jumpProxies]);

  const [groupInput, setGroupInput] = useState(activeSession.group ?? "");
  const [showJumpAdd, setShowJumpAdd] = useState(false);
  const [jumpSearch, setJumpSearch] = useState("");
  useEffect(() => {
    setGroupInput(activeSession.group ?? "");
  }, [activeSession.id]);

  return (
    <div ref={sessionSettingsRef} className="card sessionSettings" style={!isExpanded ? { padding: "6px 10px", paddingBottom: "7px" } : undefined}>
      <div 
         style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, cursor: "pointer", marginBottom: isExpanded ? 8 : 0, userSelect: "none" }}
         onClick={onToggle}
      >
        <div className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, color: isExpanded ? "var(--muted)" : "rgba(255,255,255,0.7)" }}>
          <span style={{ fontSize: 14 }}>{isExpanded ? "▾" : "▴"}</span> {t("Настройки активной сессии", "Active session settings")} ({activeSession.kind || "ssh"})
        </div>
        {onOpenLogs && (
          <button
            type="button"
            className="btn secondary"
            style={{ fontSize: 11, padding: "2px 8px" }}
            onClick={(e) => {
              e.stopPropagation();
              onOpenLogs();
            }}
            title={t("Открыть защищённый журнал сессий для этого сервера", "Open secure session logs for this server")}
          >
            {t("📜 Логи сессии", "📜 Session logs")}
          </button>
        )}
      </div>
      
      {isExpanded && (
        <>

      <div className="row cols3">
        <div className="field">
          <label>{t("Название", "Name")}</label>
          <input value={activeSession.name ?? ""} onChange={(e) => updateActive({ name: e.target.value })} />
        </div>
        <div className="field">
          <label>{t("Протокол", "Protocol")}</label>
          <select
            value={activeSession.kind || "ssh"}
            onChange={(e) => {
              const k = e.target.value;
              updateActive({
                kind: k,
                port: k === "vnc"
                  ? (activeSession.port === 22 || !activeSession.port ? 5900 : activeSession.port)
                  : k === "spice"
                  ? (activeSession.port === 22 || !activeSession.port ? 5901 : activeSession.port)
                  : k === "rdp"
                  ? (activeSession.port === 22 || !activeSession.port ? 3389 : activeSession.port)
                  : (activeSession.port === 5900 || activeSession.port === 5901 || activeSession.port === 3389 ? 22 : activeSession.port)
              });
            }}
          >
            <option value="ssh">SSH (Терминал)</option>
            <option value="vnc">VNC (Графический стол)</option>
            <option value="spice">SPICE (Proxmox / KVM)</option>
            <option value="rdp">RDP (Windows / Remote Desktop)</option>
          </select>
        </div>
        <div className="field">
          <label>{t("Группа", "Group")}</label>
          <input
            list="groups-list"
            value={groupInput}
            onChange={(e) => {
              setGroupInput(e.target.value);
              updateActive({ group: e.target.value });
            }}
            onBlur={() => setGroupInput(activeSession.group ?? "")}
            placeholder="Proxmox | test | env"
          />
        </div>
      </div>

      {activeSession.kind === "rdp" ? (
        <div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {t("Параметры RDP подключения", "RDP Connection Settings")}
          </div>
          <div className="row cols2">
            <div className="field">
              <label>Host</label>
              <input value={activeSession.host ?? ""} onChange={(e) => updateActive({ host: e.target.value })} placeholder="192.168.1.100" />
            </div>
            <div className="field">
              <label>Port</label>
              <input value={activeSession.port ?? 3389} onChange={(e) => updateActive({ port: Number(e.target.value) || 3389 })} />
            </div>
          </div>
          {identities && identities.length > 0 && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>{t("Профиль (Identity)", "Profile (Identity)")}</label>
              <select
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) return;
                  if (val === "__new__") {
                    onManageIdentities?.();
                    return;
                  }
                  const idObj = identities.find((i) => i.id === val);
                  if (idObj) {
                    updateActive({
                      user: idObj.username,
                      password: idObj.password || activeSession.password,
                    });
                    setToast(t(`Применен профиль «${idObj.name}»`, `Applied profile '${idObj.name}'`));
                  }
                }}
              >
                <option value="">{t("-- Выбрать сохраненный профиль пользователя --", "-- Select saved user profile --")}</option>
                {identities.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.username}){i.password ? ` · [${t("пароль", "password")}]` : ""}
                  </option>
                ))}
                {onManageIdentities && <option value="__new__">{t("+ Создать / изменить профили…", "+ Manage profiles…")}</option>}
              </select>
            </div>
          )}
          <div className="row cols2" style={{ marginTop: 8 }}>
            <div className="field">
              <label>{t("Пользователь (Username)", "Username")}</label>
              <input
                value={activeSession.user ?? ""}
                onChange={(e) => updateActive({ user: e.target.value })}
                placeholder="Administrator"
              />
            </div>
            <div className="field">
              <label>{t("Домен (Domain)", "Domain")}</label>
              <input
                value={(activeSession as any).domain ?? ""}
                onChange={(e) => updateActive({ domain: e.target.value } as any)}
                placeholder="WORKGROUP / CORP"
              />
            </div>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>{t("Пароль RDP", "RDP Password")}</label>
            <input
              type="password"
              value={activeSession.password ?? ""}
              onChange={(e) => updateActive({ password: e.target.value })}
              placeholder={t("Пароль пользователя Windows", "Windows user password")}
            />
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>{t("Общая папка (Shared Folder / Диск)", "Shared Folder (Drive Redirection)")}</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                value={activeSession.sharedFolder ?? ""}
                onChange={(e) => updateActive({ sharedFolder: e.target.value })}
                placeholder="/home/kudryavtsevvg/distr или C:\distr"
                style={{ flex: 1 }}
              />
              <button
                className="btn secondary"
                type="button"
                onClick={async () => {
                  const res = await (window as any).api?.rdpSelectDirectory?.();
                  if (res?.ok && res.path) {
                    updateActive({ sharedFolder: res.path });
                  }
                }}
                title="Выбрать папку на диске"
                style={{ padding: "4px 10px", fontSize: 12 }}
              >
                📁 Обзор…
              </button>
            </div>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>{t("Режим RDP-клиента", "RDP Client Mode")}</label>
            <select
              value={activeSession.rdpClientMode || "auto"}
              onChange={(e) => updateActive({ rdpClientMode: e.target.value as any })}
              style={{ width: "100%", padding: "6px 8px", background: "var(--bg-input, #1e1e1e)", color: "var(--fg, #ccc)", border: "1px solid var(--border, #444)", borderRadius: 4 }}
            >
              <option value="auto">{t("Авто (Нативный при наличии общей папки, иначе во вкладке)", "Auto (Native if shared folder is set, otherwise embedded tab)")}</option>
              <option value="native">{t("Нативный внешний клиент (FreeRDP / mstsc — всегда с пробросом дисков)", "Native client (FreeRDP / mstsc — always with drive redirection)")}</option>
              <option value="embedded">{t("Всегда встроенный во вкладку (WASM-клиент)", "Always embedded in tab (WASM client)")}</option>
            </select>
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              {t("💡 При наличии общей папки автоматически запускается FreeRDP / mstsc для отображения сетевого диска в Проводнике Windows.", "💡 When a shared folder is configured, FreeRDP / mstsc is automatically launched to mount the drive in Windows Explorer.")}
            </div>
          </div>
        </div>
      ) : activeSession.kind === "vnc" || activeSession.kind === "spice" ? (
        <div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {activeSession.kind === "spice" ? t("Параметры SPICE подключения", "SPICE Connection Settings") : t("Параметры VNC подключения", "VNC Connection Settings")}
          </div>
          <div className="row cols2">
            <div className="field">
              <label>Host</label>
              <input value={activeSession.host ?? ""} onChange={(e) => updateActive({ host: e.target.value })} placeholder="192.168.1.50" />
            </div>
            <div className="field">
              <label>Port</label>
              <input value={activeSession.port ?? (activeSession.kind === "spice" ? 5901 : 5900)} onChange={(e) => updateActive({ port: Number(e.target.value) || (activeSession.kind === "spice" ? 5901 : 5900) })} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>{activeSession.kind === "spice" ? t("Пароль / Ticket SPICE", "SPICE Password / Ticket") : t("Пароль VNC", "VNC Password")}</label>
            <input
              type="password"
              value={activeSession.password ?? ""}
              onChange={(e) => updateActive({ password: e.target.value })}
              placeholder={t("Пароль доступа (если требуется)", "Password (if required)")}
            />
          </div>
        </div>
      ) : (
        <>
      <div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>{t("Подключение к целевому хосту", "Target Connection")}</span>
          {onManageIdentities && (
            <span
              style={{ fontSize: 11, color: "var(--accent, #4ea1ff)", cursor: "pointer" }}
              onClick={onManageIdentities}
              title={t("Открыть управление профилями пользователей (Identities)", "Open identities manager")}
            >
              {t("👤 Профили пользователей (Identities)", "👤 Users (Identities)")}
            </span>
          )}
        </div>

        {identities && identities.length > 0 && (
          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 11 }}>{t("Выбрать профиль для заполнения (Identities)", "Select profile to populate (Identities)")}</label>
            <select
              value=""
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                const idObj = identities.find((i) => i.id === val);
                if (idObj) {
                  updateActive({
                    user: idObj.username,
                    password: idObj.password || activeSession.password,
                    identityFile: idObj.identityFile || undefined,
                    authType: (idObj.identityFile ? "privateKey" : (idObj.password ? "password" : activeSession.authType)) as "password" | "privateKey" | "agent"
                  });
                  if (idObj.password && window.api?.vaultSetSessionSecrets) {
                    const uh = `${idObj.username}@${activeSession.host || ""}`;
                    void window.api.vaultSetSessionSecrets({
                      sessionId: activeSession.id,
                      userHost: uh,
                      password: idObj.password
                    });
                  }
                  setToast(t(`Применен профиль «${idObj.name}»`, `Applied identity "${idObj.name}"`));
                }
              }}
            >
              <option value="">{t("-- Выбрать сохраненный профиль пользователя --", "-- Select saved user identity --")}</option>
              {identities.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.username}){i.identityFile ? ` · [${t("SSH ключ", "SSH key")}]` : i.password ? ` · [${t("пароль", "password")}]` : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="row cols3">
          <div className="field">
            <label>Host</label>
            <input value={activeSession.host ?? ""} onChange={(e) => updateActive({ host: e.target.value })} />
          </div>
          <div className="field">
            <label>Port</label>
            <input value={activeSession.port ?? 22} onChange={(e) => updateActive({ port: Number(e.target.value) || 22 })} />
          </div>
          <div className="field">
            <label>User</label>
            <input
              list="session-settings-identities-datalist"
              value={activeSession.user ?? ""}
              onChange={(e) => updateActive({ user: e.target.value })}
              placeholder="root"
            />
            {identities && identities.length > 0 && (
              <datalist id="session-settings-identities-datalist">
                {identities.map((u) => (
                  <option key={u.id} value={u.username}>
                    {u.name}
                  </option>
                ))}
              </datalist>
            )}
          </div>
        </div>

        <div className="row cols2" style={{ marginTop: 8 }}>
          <div className="field">
            <label>tmux</label>
            <select
              value={activeSession.useTmux ? "1" : "0"}
              onChange={(e) => {
                const on = e.target.value === "1";
                if (on && !activeSession.tmuxSession) {
                  updateActive({ useTmux: true, tmuxSession: `dmterm_${activeSession.id.slice(0, 8)}` });
                } else {
                  updateActive({ useTmux: on });
                }
              }}
            >
              <option value="0">{t("нет", "no")}</option>
              <option value="1">{t("да (new -A)", "yes (new -A)")}</option>
            </select>
          </div>
          <div className="field">
            <label>tmux session</label>
            <input
              value={activeSession.tmuxSession ?? ""}
              onChange={(e) => updateActive({ tmuxSession: e.target.value })}
            />
            {activeSession.useTmux && effectiveTmuxName && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
                <span className="muted" style={{ fontSize: 12 }}>{effectiveTmuxName}</span>
                <button className="btn secondary" style={{ padding: "2px 6px" }} onClick={() => navigator.clipboard.writeText(effectiveTmuxName)}>{t("копировать", "copy")}</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{t("Основная аутентификация", "Primary Target Auth")}</div>
        <div className="sshAuthKeyGrid">
          <div className="field">
             <div className="fieldLabelRow tight"><span>{t("Метод", "Method")}</span></div>
             <select
                value={targetMode}
                onChange={(e) => {
                  const v = e.target.value;
                  updateActive({ 
                    authType: v === "agent" ? "agent" : v === "key" ? "privateKey" : "password",
                    // Also attempt to set the first identity file if missing
                    identityFile: v === "password" ? undefined : (activeSession.identityFile || identityOptions[0]?.path) 
                  });
                }}
              >
                <option value="password">{t("Пароль (Vault)", "Password (Vault)")}</option>
                <option value="agent">{t("SSH Agent (системный агент)", "SSH Agent (system agent)")}</option>
                <option value="key">{t("Ключ (-i файл)", "Key (-i file)")}</option>
              </select>
          </div>
          {targetMode === "password" ? (
             <div className="field">
             <div className="fieldLabelRow tight"><span>{t("Пароль", "Target Password")}</span></div>
             <input
               value={vaultUnlocked ? activeSession.password ?? "" : ""}
               onChange={(e) => updateActive({ password: e.target.value })}
               placeholder={vaultUnlocked ? t("пароль", "password") : t("разблокируйте хранилище", "unlock vault")}
               type="password"
               disabled={!vaultUnlocked}
             />
             <button
               className="btn secondary"
               style={{ marginTop: 4, padding: "2px 4px", fontSize: 11 }}
               disabled={!vaultUnlocked || !targetUserHost}
               onClick={() => void window.api.vaultClearCredPassword({ userHost: targetUserHost })}
             >
               {t("Сброс", "Reset")} ({targetUserHost || "..."})
             </button>
           </div>
          ) : targetMode === "agent" ? (
            <div className="field" style={{ gridColumn: "1 / -1", marginTop: 4 }}>
              <div style={{ padding: "8px 12px", background: "rgba(76, 175, 80, 0.1)", border: "1px solid rgba(76, 175, 80, 0.3)", borderRadius: 6, fontSize: 12, color: "inherit" }}>
                🟢 <b>SSH Agent</b>: {t("DMTerm автоматически подхватывает системный ssh-agent (SSH_AUTH_SOCK). Если ключ добавлен через ssh-add, подключение будет выполнено без повторного ввода пароля.", "DMTerm automatically connects to system ssh-agent (SSH_AUTH_SOCK). If a key is added with ssh-add, authentication occurs without password prompt.")}
              </div>
            </div>
          ) : (
            <div className="field">
              <div className="fieldLabelRow tight">
                <span>Identity file (-i)</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn secondary" style={{ padding: "4px 8px" }} onClick={() => void chooseIdentity("target")}>{t("Обзор…", "Browse…")}</button>
                <select
                value={activeSession.identityFile ?? ""}
                onChange={(e) => updateActive({ identityFile: e.target.value || undefined })}
              >
                <option value="">{t("(не выбран)", "(none)")}</option>
                {identityOptions.map((f) => (
                  <option key={f.path} value={f.path}>{f.name}</option>
                ))}
              </select>
              </div>
              <div style={{ marginTop: 8 }}>
                <div className="fieldLabelRow tight"><span title={t("Если ключ зашифрован, пароль используется для SFTP и авто-ответа на prompt", "If key is encrypted, password is used for SFTP and prompt auto-reply")}>{t("Passphrase ключа (Vault, опционально)", "Key passphrase (Vault, optional)")}</span></div>
                <input
                  value={vaultUnlocked ? activeSession.keyPassphrase ?? activeSession.password ?? "" : ""}
                  onChange={(e) => updateActive({ keyPassphrase: e.target.value, password: e.target.value })}
                  placeholder={vaultUnlocked ? t("passphrase ключа (авто-ввод)", "key passphrase (auto-fill)") : t("разблокируйте хранилище", "unlock vault")}
                  type="password"
                  disabled={!vaultUnlocked}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
          <button type="button" style={{ background: "transparent", border: "none", outline: "none", color: "inherit", padding: "0 4px", fontSize: 20, cursor: "pointer" }} onClick={() => { setShowJumpAdd(!showJumpAdd); setJumpSearch(""); }}>+</button>
          <div className="muted" style={{ fontSize: 12 }}>{t("Прокси / Jump-хосты", "Jump / Proxy hosts")}</div>
        </div>
        {showJumpAdd && (
          <div className="card" style={{ padding: 10, background: "rgba(0,0,0,0.2)", marginBottom: 8, border: "1px dashed rgba(255,255,255,0.1)" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <button className="btn secondary" onClick={() => {
                const arr = [...(activeSession.jumpProxies || [])];
                arr.push({ host: "", user: "", port: 22 });
                updateActive({ jumpProxies: arr });
                setShowJumpAdd(false);
              }}>{t("+ Новый хост", "+ New host")}</button>
              <div className="muted" style={{ fontSize: 12 }}>{t("или", "or")}</div>
              <input 
                placeholder={t("Поиск существующего...", "Search existing...")}
                value={jumpSearch} 
                onChange={(e) => setJumpSearch(e.target.value)}
                style={{ flex: 1 }}
                autoFocus
              />
            </div>
            <div style={{ maxHeight: 150, overflowY: "auto", marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
              {sessions.filter(s => s.id !== activeSession.id && (!jumpSearch || (s.name||"").toLowerCase().includes(jumpSearch.toLowerCase()) || (s.host||"").toLowerCase().includes(jumpSearch.toLowerCase()))).map(s => (
                <div 
                  key={s.id} 
                  style={{ padding: "6px 8px", cursor: "pointer", background: "rgba(255,255,255,0.05)", borderRadius: 4, fontSize: 13 }}
                  onMouseEnter={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.1)"}
                  onMouseLeave={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.05)"}
                  onClick={() => {
                    const arr = [...(activeSession.jumpProxies || [])];
                    arr.push({ host: "", user: "", port: 22, linkedSessionId: s.id });
                    updateActive({ jumpProxies: arr });
                    setShowJumpAdd(false);
                    setJumpSearch("");
                  }}
                >
                  {s.name || s.host} <span className="muted" style={{ marginLeft: 6 }}>({s.user ? s.user+"@" : ""}{s.host})</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {(activeSession.jumpProxies || []).map((jump, i) => {
          const authMode = jump.authType === "key" ? "key" : "password";
          const jUh = jump.user ? `${jump.user}@${jump.host}` : jump.host;
          
          if (jump.linkedSessionId) {
             const linkedS = sessions.find(x => x.id === jump.linkedSessionId);
             const linkedName = linkedS ? (linkedS.name || linkedS.host) : t("Удаленный хост", "Remote host");
             return (
               <div key={i} className="row" style={{ marginTop: 8, background: "rgba(255,255,255,0.02)", padding: 8, borderRadius: 4 }}>
                 <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                   <div style={{ fontSize: 13, color: "var(--accent-primary)" }}>{t("Связанный хост", "Linked host")}: {linkedName}</div>
                   <button className="btn icon" style={{ padding: "0 4px", fontSize: 12, opacity: 0.6 }} onClick={() => { const arr = [...activeSession.jumpProxies!]; arr.splice(i, 1); updateActive({ jumpProxies: arr }); }}>✕</button>
                 </div>
               </div>
             );
          }

          return (
          <div key={i} className="row" style={{ marginTop: 8, background: "rgba(255,255,255,0.02)", padding: 8, borderRadius: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <div style={{ fontSize: 11, color: "var(--accent-primary)" }}>Jump {i+1}</div>
              <button className="btn icon" style={{ padding: "0 4px", fontSize: 12, opacity: 0.6 }} onClick={() => { const arr = [...activeSession.jumpProxies!]; arr.splice(i, 1); updateActive({ jumpProxies: arr }); }}>✕</button>
            </div>
            <div className="row cols3">
              <div className="field">
                <label>Host</label>
                <input value={jump.host} onChange={(e) => {
                  const arr = [...activeSession.jumpProxies!];
                  arr[i].host = e.target.value;
                  updateActive({ jumpProxies: arr });
                }} />
              </div>
              <div className="field">
                <label>Port</label>
                <input value={jump.port ?? 22} onChange={(e) => {
                  const arr = [...activeSession.jumpProxies!];
                  arr[i].port = Number(e.target.value);
                  updateActive({ jumpProxies: arr });
                }} />
              </div>
              <div className="field">
                <label>User</label>
                <input value={jump.user ?? ""} onChange={(e) => {
                  const arr = [...activeSession.jumpProxies!];
                  arr[i].user = e.target.value;
                  updateActive({ jumpProxies: arr });
                }} />
              </div>
            </div>
            <div className="sshAuthKeyGrid" style={{ marginTop: 8 }}>
              <div className="field">
                <div className="fieldLabelRow tight"><span>{t("Авторизация", "Authentication")}</span></div>
                <select value={authMode} onChange={(e) => {
                  const v = e.target.value as "password" | "key" | "agent";
                  const arr = [...activeSession.jumpProxies!];
                  arr[i].authType = v;
                  if (v !== "key") delete arr[i].identityFile;
                  else arr[i].identityFile = arr[i].identityFile || identityOptions[0]?.path || "";
                  updateActive({ jumpProxies: arr });
                }}>
                  <option value="password">{t("Пароль (Vault)", "Password (Vault)")}</option>
                  <option value="agent">{t("SSH Agent", "SSH Agent")}</option>
                  <option value="key">{t("Ключ (-i)", "Key (-i)")}</option>
                </select>
              </div>
              
              {authMode === "password" ? (
                <div className="field">
                  <div className="fieldLabelRow tight"><span>{t("Пароль", "Password")}</span></div>
                  <input 
                    type="password" 
                    value={vaultUnlocked ? (jump.password ?? "") : ""}
                    disabled={!vaultUnlocked || !jUh}
                    placeholder={!vaultUnlocked ? t("Разблокируйте хранилище", "Unlock vault") : t("пароль", "password")}
                    onChange={(e) => {
                      const arr = [...activeSession.jumpProxies!];
                      arr[i].password = e.target.value;
                      updateActive({ jumpProxies: arr });
                    }}
                  />
                  <button className="btn secondary" style={{ marginTop: 4, padding: "2px 4px", fontSize: 11 }} disabled={!vaultUnlocked || !jUh} onClick={() => void window.api.vaultClearCredPassword({ userHost: jUh })}>{t("Сброс", "Reset")} ({jUh || "..."})</button>
                </div>
              ) : (
                <div className="field">
                  <div className="fieldLabelRow tight">
                    <span>{t("Ключ", "Key")}</span>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="btn secondary" style={{ padding: "4px 8px" }} onClick={() => chooseIdentity(`jump_${i}`)}>{t("Обзор…", "Browse…")}</button>
                    <select 
                    value={jump.identityFile ?? ""}
                    onChange={(e) => {
                        const arr = [...activeSession.jumpProxies!];
                        arr[i].identityFile = e.target.value;
                        updateActive({ jumpProxies: arr });
                    }}
                  >
                    <option value="">{t("(не выбран)", "(none)")}</option>
                    {identityOptions.map(f => (<option key={f.path} value={f.path}>{f.name}</option>))}
                  </select>
                  </div>
                </div>
              )}
            </div>
          </div>
        )})}
        {(activeSession.jumpProxies?.length || 0) > 0 && (
          <div style={{ display: "flex", justifyContent: "flex-start", marginTop: 8 }}>
            <button type="button" style={{ background: "transparent", border: "none", outline: "none", color: "inherit", padding: "0 4px", fontSize: 20, cursor: "pointer" }} onClick={() => { setShowJumpAdd(true); setJumpSearch(""); }}>+</button>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
          <button type="button" style={{ background: "transparent", border: "none", outline: "none", color: "inherit", padding: "0 4px", fontSize: 20, cursor: "pointer" }} onClick={() => {
            const arr = [...(activeSession.localForwardsList || [])];
            arr.push({ localPort: "", remoteHost: "", remotePort: "" });
            updateActive({ localForwardsList: arr });
          }}>+</button>
          <div className="muted" style={{ fontSize: 12 }}>Forward</div>
        </div>
        {(activeSession.localForwardsList || []).map((fw, i) => (
          <div key={i} className="row cols3" style={{ marginTop: 8, display: "grid", gridTemplateColumns: "1fr 1fr 1fr auto", gap: 8 }}>
            <div className="field">
              <label>Local Port</label>
              <input placeholder="8080" value={fw.localPort} onChange={(e) => {
                  const arr = [...activeSession.localForwardsList!];
                  arr[i].localPort = e.target.value;
                  updateActive({ localForwardsList: arr });
              }} />
            </div>
            <div className="field">
              <label>Remote Host</label>
              <input placeholder="192.168.1.5" value={fw.remoteHost} onChange={(e) => {
                  const arr = [...activeSession.localForwardsList!];
                  arr[i].remoteHost = e.target.value;
                  updateActive({ localForwardsList: arr });
              }} />
            </div>
            <div className="field">
              <label>Remote Port</label>
              <input placeholder="80" value={fw.remotePort} onChange={(e) => {
                  const arr = [...activeSession.localForwardsList!];
                  arr[i].remotePort = e.target.value;
                  updateActive({ localForwardsList: arr });
              }} />
            </div>
            <button className="btn icon" style={{ padding: "0 4px", fontSize: 12, opacity: 0.6, alignSelf: "end", marginBottom: 6 }} onClick={() => {
              const arr = [...activeSession.localForwardsList!];
              arr.splice(i, 1);
              updateActive({ localForwardsList: arr });
            }}>✕</button>
          </div>
        ))}
        {(activeSession.localForwardsList?.length || 0) > 0 && (
          <div style={{ display: "flex", justifyContent: "flex-start", marginTop: 8 }}>
            <button type="button" style={{ background: "transparent", border: "none", outline: "none", color: "inherit", padding: "0 4px", fontSize: 20, cursor: "pointer" }} onClick={() => {
              const arr = [...(activeSession.localForwardsList || [])];
              arr.push({ localPort: "", remoteHost: "", remotePort: "" });
              updateActive({ localForwardsList: arr });
            }}>+</button>
          </div>
        )}
      </div>
      </>
      )}

        </>
      )}
    </div>
  );
}
