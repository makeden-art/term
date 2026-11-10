import React, { useEffect, useRef, useState, useCallback } from "react";
import { SpiceMainConn, sendCtrlAltDel } from "spice-client";
import type { Session } from "./models";

export type SpiceConfig = {
  type: string;
  host: string;
  port?: number;
  tlsPort?: number;
  password?: string;
  title?: string;
  proxy?: string;
  ca?: string;
  fullscreen?: boolean;
  deleteThisFile?: boolean;
  hostSubject?: string;
  toggleFullscreen?: string;
  releaseCursor?: string;
  secureAttention?: string;
  pveVmId?: string;
  pveNode?: string;
  pvePort?: number;
  fileAgeSec?: number;
  isExpiredTicket?: boolean;
  raw?: string;
};

export type SpiceTabProps = {
  paneId?: string;
  filePath?: string;
  config: SpiceConfig;
  launchedNative?: boolean;
  nativeCommand?: string;
  nativeError?: string;
  active: boolean;
  visible: boolean;
  appTheme?: "dark" | "light";
  onClosePane?: () => void;
  onCloseGroup?: () => void;
  onSaveToSessions?: (session: Partial<Session>) => void;
};

export const SpiceTab: React.FC<SpiceTabProps> = ({
  paneId,
  filePath,
  config,
  launchedNative = false,
  nativeCommand,
  nativeError,
  active,
  visible,
  appTheme = "dark",
  onClosePane,
  onSaveToSessions,
}) => {
  const containerId = useRef(`spice-screen-${paneId || Math.random().toString(36).slice(2, 9)}`).current;
  const containerRef = useRef<HTMLDivElement>(null);
  const spiceConnRef = useRef<SpiceMainConn | null>(null);
  const proxyIdRef = useRef<string | null>(null);

  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected" | "error">("connecting");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [scaleMode, setScaleMode] = useState<"fit" | "actual">("fit");
  const [autoResizeGuest, setAutoResizeGuest] = useState(true);
  const [savedToast, setSavedToast] = useState(false);
  const [isLaunchingNative, setIsLaunchingNative] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const applyScaling = useCallback((mode: "fit" | "actual") => {
    const el = containerRef.current;
    if (!el) return;
    el.style.height = "100%";
    el.style.width = "100%";

    const canvases = el.querySelectorAll<HTMLCanvasElement>("canvas");
    canvases.forEach((canvas) => {
      canvas.style.transformOrigin = "center center";
      canvas.style.transform = "translateZ(0)";
      if (mode === "fit") {
        canvas.style.maxWidth = "100%";
        canvas.style.maxHeight = "100%";
        canvas.style.width = "auto";
        canvas.style.height = "auto";
        canvas.style.objectFit = "contain";
        canvas.style.imageRendering = "auto";
      } else {
        canvas.style.maxWidth = "none";
        canvas.style.maxHeight = "none";
        canvas.style.width = "";
        canvas.style.height = "";
        canvas.style.objectFit = "none";
        canvas.style.imageRendering = "pixelated";
      }
    });
  }, []);

  const sendGuestResize = useCallback((w?: number, h?: number) => {
    const sc = spiceConnRef.current;
    if (!sc || typeof sc.resize_window !== "function") return;
    const container = containerRef.current;
    if (!container) return;

    let targetW = Math.floor(w || container.clientWidth);
    let targetH = Math.floor(h || container.clientHeight);

    if (targetW < 320 || targetH < 200) return;

    if (targetW % 8 > 0) targetW -= (targetW % 8);
    if (targetH % 8 > 0) targetH -= (targetH % 8);

    try {
      sc.resize_window(0, targetW, targetH, 32, 0, 0);
    } catch (e) {
      console.warn("[SpiceTab] resize_window error:", e);
    }
  }, []);

  const cleanup = useCallback(() => {
    if (spiceConnRef.current) {
      try {
        spiceConnRef.current.stop();
      } catch {}
      spiceConnRef.current = null;
    }
    if (proxyIdRef.current) {
      const pid = proxyIdRef.current;
      proxyIdRef.current = null;
      try {
        (window as any).api?.spiceStopProxy?.({ proxyId: pid });
      } catch {}
    }
  }, []);

  const connect = useCallback(async () => {
    cleanup();
    setStatus("connecting");
    setErrorMessage("");

    if (config.isExpiredTicket) {
      setStatus("error");
      setErrorMessage(`Срок действия одноразового тикета Proxmox истёк (файл был скачан ${config.fileAgeSec || 35}+ сек. назад, тикет действует ровно 30 секунд). Нажмите «SPICE» в Proxmox заново и откройте новый файл.`);
      return;
    }

    try {
      const api = (window as any).api;
      if (!api?.spiceStartProxy) {
        setStatus("error");
        setErrorMessage("SPICE Proxy API не доступен в Electron.");
        return;
      }

      const proxyRes = await api.spiceStartProxy({
        host: config.host || "127.0.0.1",
        port: config.port,
        tlsPort: config.tlsPort,
        proxy: config.proxy,
        ca: config.ca,
        hostSubject: config.hostSubject
      });

      if (proxyRes.error || !proxyRes.wsPort) {
        setStatus("error");
        setErrorMessage(proxyRes.error || "Не удалось запустить локальный мост SPICE.");
        return;
      }

      proxyIdRef.current = proxyRes.proxyId;

      if (!containerRef.current) return;
      containerRef.current.innerHTML = "";

      const wsUrl = `ws://127.0.0.1:${proxyRes.wsPort}?token=${proxyRes.token}`;

      const sc = new SpiceMainConn({
        uri: wsUrl,
        screen_id: containerId,
        password: config.password || "",
        scale_view: scaleMode === "fit",
        onerror: (err: any) => {
          setStatus("error");
          const rawErr = String(err?.message || err || "Ошибка SPICE подключения");
          if (rawErr.toLowerCase().includes("timed out") && (config.host?.startsWith("pvespiceproxy:") || config.proxy)) {
            setErrorMessage("Превышено время ожидания ответа SPICE (Connection timed out). Одноразовый билет Proxmox действует всего 30 секунд. Если файл был скачан ранее, скачайте свежий SPICE-файл в Proxmox.");
          } else {
            setErrorMessage(rawErr);
          }
        },
        onsuccess: () => {
          setStatus("connected");
          setTimeout(() => {
            applyScaling(scaleMode);
            if (autoResizeGuest) {
              sendGuestResize();
            }
          }, 150);
        }
      });

      (sc as any).onagent = () => {
        if (autoResizeGuest) {
          sendGuestResize();
        }
      };

      sc.on("connection_status", (statusStr: string) => {
        if (statusStr === "connected") {
          setStatus("connected");
        } else if (statusStr === "disconnected") {
          setStatus("disconnected");
        }
      });

      spiceConnRef.current = sc;
    } catch (err: any) {
      setStatus("error");
      setErrorMessage(String(err?.message || err));
    }
  }, [cleanup, config, containerId, scaleMode]);

  useEffect(() => {
    if (visible) {
      void connect();
    }
    return () => {
      cleanup();
    };
  }, [visible, connect, cleanup]);

  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onSpiceProxyError) return;
    const unsub = api.onSpiceProxyError((data: { proxyId: string; error: string }) => {
      if (data?.proxyId === proxyIdRef.current) {
        setStatus("error");
        setErrorMessage(data.error);
      }
    });
    return () => {
      unsub?.();
    };
  }, []);

  // Watch for container size changes to reapply CSS scaling and request guest auto-resize
  useEffect(() => {
    if (!containerRef.current) return;
    let resizeTimer: any = null;
    const observer = new ResizeObserver((entries) => {
      applyScaling(scaleMode);
      if (autoResizeGuest && spiceConnRef.current) {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          sendGuestResize();
        }, 120);
      }
    });
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
    };
  }, [scaleMode, autoResizeGuest, applyScaling, sendGuestResize]);

  // Watch for canvas insertions or spice-client style mutations (e.g. style.height="768px")
  useEffect(() => {
    if (!containerRef.current) return;
    const mutObserver = new MutationObserver(() => {
      if (containerRef.current) {
        if (containerRef.current.style.height !== "100%") {
          containerRef.current.style.height = "100%";
        }
        if (containerRef.current.style.width !== "100%") {
          containerRef.current.style.width = "100%";
        }
      }
      applyScaling(scaleMode);
    });
    mutObserver.observe(containerRef.current, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"]
    });
    return () => {
      mutObserver.disconnect();
    };
  }, [scaleMode, applyScaling]);

  const handleCtrlAltDel = () => {
    if (spiceConnRef.current) {
      try {
        sendCtrlAltDel(spiceConnRef.current);
      } catch {}
    }
  };

  const handleToggleScale = () => {
    const nextMode = scaleMode === "fit" ? "actual" : "fit";
    setScaleMode(nextMode);
    if (spiceConnRef.current) {
      try {
        spiceConnRef.current.scale_view = nextMode === "fit";
      } catch {}
    }
    applyScaling(nextMode);
  };

  const handleFullscreen = () => {
    if (containerRef.current) {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        containerRef.current.requestFullscreen().catch(() => {});
      }
    }
  };

  const handleLaunchNative = async () => {
    if (!filePath) return;
    setIsLaunchingNative(true);
    try {
      await (window as any).api?.spiceLaunchViewer?.({ filePath });
    } catch {} finally {
      setIsLaunchingNative(false);
    }
  };

  const handleSave = () => {
    if (!onSaveToSessions) return;
    const saveHost =
      config.pveNode ||
      (config.host.startsWith("pvespiceproxy:") ? "proxmox-spice" : config.host) ||
      "127.0.0.1";
    onSaveToSessions({
      name: config.title || "SPICE VM",
      host: saveHost,
      port: config.port || config.tlsPort || config.pvePort || 5901,
      kind: "spice",
      group: "Proxmox SPICE",
      password: config.password || undefined,
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  const effectivePort = config.tlsPort || config.port || config.pvePort || (config.proxy ? 3128 : 5901);
  const displayHost = config.host.startsWith("pvespiceproxy:")
    ? (config.pveNode ? `Кластер Proxmox (${config.pveNode})` : "Proxmox SpiceProxy")
    : (config.host || "127.0.0.1");

  return (
    <div
      style={{
        display: visible ? "flex" : "none",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        background: appTheme === "light" ? "#f3f4f6" : "#0a0c10",
        color: appTheme === "light" ? "#111827" : "#e5e7eb",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Top Toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "5px 12px",
          background: appTheme === "light" ? "#e5e7eb" : "#161b22",
          borderBottom: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
          fontSize: "12px",
          userSelect: "none",
          gap: "8px",
          zIndex: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "2px 8px",
              borderRadius: "4px",
              fontWeight: 600,
              fontSize: "11px",
              background:
                status === "connected"
                  ? "rgba(34, 197, 94, 0.2)"
                  : status === "error"
                  ? "rgba(239, 68, 68, 0.2)"
                  : "rgba(234, 179, 8, 0.2)",
              color:
                status === "connected"
                  ? "#22c55e"
                  : status === "error"
                  ? "#ef4444"
                  : "#eab308",
            }}
          >
            ● {status === "connected" ? "SPICE Подключено" : status === "error" ? "Ошибка SPICE" : "Подключение..."}
          </span>

          <span style={{ fontWeight: 600, color: appTheme === "light" ? "#1f2937" : "#f0f6fc" }}>
            🖥️ {config.title || "SPICE Session"}
          </span>
          <span style={{ color: "#8b949e", fontSize: "11px" }}>
            ({displayHost}:{effectivePort})
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {status === "connected" && (
            <>
              <button
                type="button"
                onClick={handleCtrlAltDel}
                style={{
                  padding: "3px 8px",
                  background: appTheme === "light" ? "#ffffff" : "#21262d",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  borderRadius: "4px",
                  cursor: "pointer",
                  color: "inherit",
                  fontSize: "11px",
                  fontWeight: 500,
                }}
                title="Отправить комбинацию Ctrl+Alt+Del в виртуальную машину"
              >
                Ctrl+Alt+Del
              </button>

              <button
                type="button"
                onClick={handleToggleScale}
                style={{
                  padding: "3px 8px",
                  background: appTheme === "light" ? "#ffffff" : "#21262d",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  borderRadius: "4px",
                  cursor: "pointer",
                  color: "inherit",
                  fontSize: "11px",
                }}
                title="Клиентский масштаб: Вписать в размер окна / Исходный 1:1"
              >
                {scaleMode === "fit" ? "🔍 Вписать" : "1:1 Масштаб"}
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !autoResizeGuest;
                  setAutoResizeGuest(next);
                  if (next) sendGuestResize();
                }}
                style={{
                  padding: "3px 8px",
                  background: autoResizeGuest ? (appTheme === "light" ? "#dbeafe" : "#1e3a5f") : (appTheme === "light" ? "#ffffff" : "#21262d"),
                  border: `1px solid ${autoResizeGuest ? "#3b82f6" : (appTheme === "light" ? "#d1d5db" : "#30363d")}`,
                  borderRadius: "4px",
                  cursor: "pointer",
                  color: autoResizeGuest ? (appTheme === "light" ? "#1e40af" : "#93c5fd") : "inherit",
                  fontSize: "11px",
                  fontWeight: autoResizeGuest ? 600 : 400,
                }}
                title="Динамическое автоизменение разрешения виртуальной машины под размер вкладки (SPICE Agent)"
              >
                {autoResizeGuest ? "📐 Авто: ВКЛ" : "📐 Авто: ВЫКЛ"}
              </button>

              <button
                type="button"
                onClick={() => sendGuestResize()}
                style={{
                  padding: "3px 8px",
                  background: appTheme === "light" ? "#ffffff" : "#21262d",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  borderRadius: "4px",
                  cursor: "pointer",
                  color: "inherit",
                  fontSize: "11px",
                }}
                title="Принудительно подогнать разрешение гостевой ОС под текущий размер вкладки"
              >
                🎯 Подогнать
              </button>

              <button
                type="button"
                onClick={handleFullscreen}
                style={{
                  padding: "3px 8px",
                  background: appTheme === "light" ? "#ffffff" : "#21262d",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  borderRadius: "4px",
                  cursor: "pointer",
                  color: "inherit",
                  fontSize: "11px",
                }}
                title="Во весь экран (F11)"
              >
                ⛶
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void connect()}
            style={{
              padding: "3px 8px",
              background: appTheme === "light" ? "#ffffff" : "#21262d",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: "inherit",
              fontSize: "11px",
            }}
            title="Переподключиться"
          >
            🔄
          </button>

          {filePath && (
            <button
              type="button"
              onClick={handleLaunchNative}
              disabled={isLaunchingNative}
              style={{
                padding: "3px 8px",
                background: appTheme === "light" ? "#ffffff" : "#21262d",
                border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                borderRadius: "4px",
                cursor: "pointer",
                color: "inherit",
                fontSize: "11px",
              }}
              title="Открыть в нативном окне remote-viewer (с поддержкой звука и USB)"
            >
              🚀 В окне
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowDetails(!showDetails)}
            style={{
              padding: "3px 8px",
              background: showDetails ? "#2563eb" : (appTheme === "light" ? "#ffffff" : "#21262d"),
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: showDetails ? "#ffffff" : "inherit",
              fontSize: "11px",
            }}
            title="Показать / скрыть параметры подключения"
          >
            ℹ️
          </button>

          {onSaveToSessions && (
            <button
              type="button"
              onClick={handleSave}
              style={{
                padding: "3px 8px",
                background: appTheme === "light" ? "#ffffff" : "#21262d",
                border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                borderRadius: "4px",
                cursor: "pointer",
                color: "inherit",
                fontSize: "11px",
              }}
              title="Сохранить подключение в боковую панель серверов"
            >
              {savedToast ? "✅ Сохранено!" : "💾 В список"}
            </button>
          )}

          {onClosePane && (
            <button
              type="button"
              onClick={onClosePane}
              style={{
                padding: "3px 8px",
                background: "transparent",
                border: "none",
                cursor: "pointer",
                color: "#ef4444",
                fontSize: "13px",
                fontWeight: "bold",
              }}
              title="Закрыть панель"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Optional Details Overlay / Banner */}
      {showDetails && (
        <div
          style={{
            padding: "12px 16px",
            background: appTheme === "light" ? "#f9fafb" : "#161b22",
            borderBottom: `1px solid ${appTheme === "light" ? "#e5e7eb" : "#30363d"}`,
            fontSize: "11px",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: "8px",
            flexShrink: 0,
          }}
        >
          {config.pveVmId && (
            <div>
              <span style={{ color: "#8b949e" }}>VM/CT ID:</span> <b>{config.pveVmId}</b>
            </div>
          )}
          {config.pveNode && (
            <div>
              <span style={{ color: "#8b949e" }}>Кластерная нода:</span> <b>{config.pveNode}</b>
            </div>
          )}
          <div>
            <span style={{ color: "#8b949e" }}>Хост:</span> <b>{config.host}</b>
          </div>
          <div>
            <span style={{ color: "#8b949e" }}>Порт:</span> <b>{effectivePort}</b>
          </div>
          {config.proxy && (
            <div>
              <span style={{ color: "#8b949e" }}>Прокси:</span> <b>{config.proxy}</b>
            </div>
          )}
          {config.hostSubject && (
            <div style={{ gridColumn: "1 / -1" }}>
              <span style={{ color: "#8b949e" }}>Сертификат ноды:</span> <code style={{ fontSize: "10px" }}>{config.hostSubject}</code>
            </div>
          )}
        </div>
      )}

      {/* Main Screen Container */}
      <div
        style={{
          flex: 1,
          position: "relative",
          width: "100%",
          height: "100%",
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          overflow: scaleMode === "fit" ? "hidden" : "auto",
          background: "#000000",
        }}
      >
        {/* The screen_id DOM container where spice-client appends its canvas */}
        <div
          id={containerId}
          ref={containerRef}
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            position: "relative",
            overflow: scaleMode === "fit" ? "hidden" : "visible",
          }}
        />

        {/* Loading / Error States Overlay */}
        {status !== "connected" && (
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              alignItems: "center",
              background: "rgba(10, 12, 16, 0.88)",
              backdropFilter: "blur(6px)",
              zIndex: 5,
              gap: "14px",
              padding: "24px",
              textAlign: "center",
            }}
          >
            {status === "connecting" && (
              <>
                <div style={{ fontSize: "36px" }}>🖥️</div>
                <div style={{ fontSize: "15px", fontWeight: 600, color: "#e5e7eb" }}>
                  Подключение к экрану SPICE…
                </div>
                <div style={{ fontSize: "12px", color: "#8b949e" }}>
                  {displayHost}:{effectivePort}
                </div>
              </>
            )}

            {status === "error" && (
              <>
                <div style={{ fontSize: "36px" }}>⚠️</div>
                <div style={{ fontSize: "15px", fontWeight: 600, color: "#ef4444" }}>
                  Не удалось подключиться к экрану SPICE
                </div>
                {errorMessage && (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#fca5a5",
                      maxWidth: "540px",
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      borderRadius: "6px",
                      padding: "8px 12px",
                      fontFamily: "monospace",
                    }}
                  >
                    {errorMessage}
                  </div>
                )}
                <div style={{ display: "flex", gap: "10px", marginTop: "8px" }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void connect()}
                    style={{
                      padding: "6px 16px",
                      background: "#2563eb",
                      color: "#fff",
                      border: "none",
                      borderRadius: "4px",
                      cursor: "pointer",
                      fontSize: "12px",
                      fontWeight: 600,
                    }}
                  >
                    🔄 Повторить попытку
                  </button>

                  {filePath && (
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={handleLaunchNative}
                      style={{
                        padding: "6px 16px",
                        background: "#21262d",
                        color: "#e5e7eb",
                        border: "1px solid #30363d",
                        borderRadius: "4px",
                        cursor: "pointer",
                        fontSize: "12px",
                      }}
                    >
                      🚀 Открыть в remote-viewer
                    </button>
                  )}
                </div>
              </>
            )}

            {status === "disconnected" && (
              <>
                <div style={{ fontSize: "36px" }}>🔌</div>
                <div style={{ fontSize: "15px", fontWeight: 600, color: "#e5e7eb" }}>
                  SPICE сессия завершена
                </div>
                <button
                  type="button"
                  onClick={() => void connect()}
                  style={{
                    padding: "6px 16px",
                    background: "#2563eb",
                    color: "#fff",
                    border: "none",
                    borderRadius: "4px",
                    cursor: "pointer",
                    fontSize: "12px",
                    fontWeight: 600,
                  }}
                >
                  🔄 Переподключиться
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
