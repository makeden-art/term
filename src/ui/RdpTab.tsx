import React, { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "./models";
import type { RdpConfig } from "./rdpParser";
import init, {
  SessionBuilder,
  DesktopSize,
  Extension,
  DeviceEvent,
  InputTransaction,
  ClipboardData,
  setup,
} from "ironrdp-wasm";

export type RdpTabProps = {
  paneId?: string;
  sessionId?: string;
  session?: Session;
  filePath?: string;
  config: RdpConfig;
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

const SCANCODE_MAP: Record<string, number> = {
  Escape: 0x01,
  Digit1: 0x02,
  Digit2: 0x03,
  Digit3: 0x04,
  Digit4: 0x05,
  Digit5: 0x06,
  Digit6: 0x07,
  Digit7: 0x08,
  Digit8: 0x09,
  Digit9: 0x0a,
  Digit0: 0x0b,
  Minus: 0x0c,
  Equal: 0x0d,
  Backspace: 0x0e,
  Tab: 0x0f,
  KeyQ: 0x10,
  KeyW: 0x11,
  KeyE: 0x12,
  KeyR: 0x13,
  KeyT: 0x14,
  KeyY: 0x15,
  KeyU: 0x16,
  KeyI: 0x17,
  KeyO: 0x18,
  KeyP: 0x19,
  BracketLeft: 0x1a,
  BracketRight: 0x1b,
  Enter: 0x1c,
  ControlLeft: 0x1d,
  KeyA: 0x1e,
  KeyS: 0x1f,
  KeyD: 0x20,
  KeyF: 0x21,
  KeyG: 0x22,
  KeyH: 0x23,
  KeyJ: 0x24,
  KeyK: 0x25,
  KeyL: 0x26,
  Semicolon: 0x27,
  Quote: 0x28,
  Backquote: 0x29,
  ShiftLeft: 0x2a,
  Backslash: 0x2b,
  KeyZ: 0x2c,
  KeyX: 0x2d,
  KeyC: 0x2e,
  KeyV: 0x2f,
  KeyB: 0x30,
  KeyN: 0x31,
  KeyM: 0x32,
  Comma: 0x33,
  Period: 0x34,
  Slash: 0x35,
  ShiftRight: 0x36,
  NumpadMultiply: 0x37,
  AltLeft: 0x38,
  Space: 0x39,
  CapsLock: 0x3a,
  F1: 0x3b,
  F2: 0x3c,
  F3: 0x3d,
  F4: 0x3e,
  F5: 0x3f,
  F6: 0x40,
  F7: 0x41,
  F8: 0x42,
  F9: 0x43,
  F10: 0x44,
  NumLock: 0x45,
  ScrollLock: 0x46,
  Numpad7: 0x47,
  Numpad8: 0x48,
  Numpad9: 0x49,
  NumpadSubtract: 0x4a,
  Numpad4: 0x4b,
  Numpad5: 0x4c,
  Numpad6: 0x4d,
  NumpadAdd: 0x4e,
  Numpad1: 0x4f,
  Numpad2: 0x50,
  Numpad3: 0x51,
  Numpad0: 0x52,
  NumpadDecimal: 0x53,
  F11: 0x57,
  F12: 0x58,
  NumpadEnter: 0xe01c,
  ControlRight: 0xe01d,
  NumpadDivide: 0xe035,
  PrintScreen: 0xe037,
  AltRight: 0xe038,
  Home: 0xe047,
  ArrowUp: 0xe048,
  PageUp: 0xe049,
  ArrowLeft: 0xe04b,
  ArrowRight: 0xe04d,
  End: 0xe04f,
  ArrowDown: 0xe050,
  PageDown: 0xe051,
  Insert: 0xe052,
  Delete: 0xe053,
  MetaLeft: 0xe05b,
  MetaRight: 0xe05c,
  ContextMenu: 0xe05d,
  Pause: 0xe11d45,
};

function formatRdpError(err: any): string {
  if (!err) return "Неизвестная ошибка протокола RDP";
  if (typeof err === "string") return err;
  try {
    if (typeof err.to_string === "function") {
      const s = err.to_string();
      if (s && typeof s === "string") return s;
    }
  } catch (_) {}
  try {
    if (typeof err.backtrace === "function") {
      const bt = err.backtrace();
      if (bt && typeof bt === "string") return bt;
    }
  } catch (_) {}
  try {
    if (typeof err.kind === "function") {
      const k = err.kind();
      const kinds = [
        "Общая ошибка (General)",
        "Неверный пароль (WrongPassword)",
        "Ошибка авторизации (LogonFailure)",
        "Доступ запрещен (AccessDenied)",
        "Ошибка прокси RDCleanPath (RDCleanPath)",
        "Не удалось подключиться к прокси (ProxyConnect)",
        "Ошибка согласования протокола безопасности (NegotiationFailure)",
      ];
      if (kinds[k]) return kinds[k];
      if (k != null) return `Код ошибки протокола: ${k}`;
    }
  } catch (_) {}
  if (err.message && typeof err.message === "string") return err.message;
  if (err.description && typeof err.description === "string") return err.description;
  if (err.reason && typeof err.reason === "string") return err.reason;
  if (typeof err.reason === "function") {
    try {
      const r = err.reason();
      if (r && typeof r === "string") return r;
    } catch (_) {}
  }
  try {
    const s = JSON.stringify(err, Object.getOwnPropertyNames(err));
    if (s && s !== "{}" && s !== "[]" && s !== '""') return s;
  } catch (_) {}
  try {
    const s = String(err);
    if (s && s !== "[object Object]" && s !== "undefined") return s;
  } catch (_) {}
  return "Ошибка согласования протокола безопасности или авторизации NLA/CredSSP";
}

let wasmInitialized = false;

export const RdpTab: React.FC<RdpTabProps> = ({
  paneId,
  sessionId,
  session,
  filePath,
  config,
  active,
  visible,
  appTheme = "dark",
  onClosePane,
  onCloseGroup,
  onSaveToSessions,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<any>(null);
  const proxyIdRef = useRef<string | null>(null);

  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected" | "error">("connecting");
  const [errorMessage, setErrorMessage] = useState("");
  const [isAdapting, setIsAdapting] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [inputPassword, setInputPassword] = useState("");
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({ width: 1280, height: 720 });
  const lastMousePosRef = useRef<{ x: number; y: number }>({ x: 200, y: 200 });
  const [savedToast, setSavedToast] = useState(false);
  const [isLaunchingExternal, setIsLaunchingExternal] = useState(false);
  const isReconnectingRef = useRef(false);
  const lastAutoReconnectAtRef = useRef(0);
  const connectedAtRef = useRef<number>(0);
  const pendingResizeRef = useRef<{ width: number; height: number } | null>(null);
  const pendingResizeTimerRef = useRef<any>(null);

  // Bidirectional clipboard sync toggle
  const [isClipboardSyncEnabled, setIsClipboardSyncEnabled] = useState(true);
  const clipboardSyncRef = useRef(true);
  clipboardSyncRef.current = isClipboardSyncEnabled;
  const lastSyncedClipboardRef = useRef<string>("");
  const activeRef = useRef(active);
  activeRef.current = active;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const pressedScancodesRef = useRef<Set<number>>(new Set());
  const usedCredSspRef = useRef<boolean | null>(null);
  const proxyErrorRef = useRef<{
    message: string;
    code?: string;
    certInfo?: { key: string; host: string; port: number; expected: string; actual: string } | null;
  } | null>(null);
  const [certMismatchInfo, setCertMismatchInfo] = useState<{
    key: string;
    host: string;
    port: number;
    expected: string;
    actual: string;
  } | null>(null);

  const releaseAllPressedKeys = useCallback(() => {
    if (!sessionRef.current || pressedScancodesRef.current.size === 0) {
      pressedScancodesRef.current.clear();
      return;
    }
    try {
      const tx = new InputTransaction();
      for (const sc of pressedScancodesRef.current) {
        tx.addEvent(DeviceEvent.keyReleased(sc));
      }
      sessionRef.current.applyInputs(tx);
    } catch (_) {}
    pressedScancodesRef.current.clear();
  }, []);

  const readLocalClipboardText = useCallback(async (): Promise<string> => {
    try {
      const api = (window as any).api;
      if (api?.clipboardReadText) {
        const res = await api.clipboardReadText();
        if (res?.ok && typeof res.text === "string") return res.text;
      }
    } catch (_) {}
    try {
      return await navigator.clipboard.readText();
    } catch (_) {
      return "";
    }
  }, []);

  const writeLocalClipboardText = useCallback(async (text: string): Promise<void> => {
    try {
      const api = (window as any).api;
      if (api?.clipboardWriteText) {
        const res = await api.clipboardWriteText(text);
        if (res?.ok) return;
      }
    } catch (_) {}
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {}
  }, []);

  // Inactivity tracking for keepalive heartbeat
  const lastActivityTimeRef = useRef<number>(Date.now());
  const markUserActivity = useCallback(() => {
    lastActivityTimeRef.current = Date.now();
  }, []);

  // Parse destination from config
  const fullAddr = config.fullAddress || "";
  let host = fullAddr;
  let port = 3389;
  if (fullAddr.includes(":")) {
    const parts = fullAddr.split(":");
    host = parts[0] || "127.0.0.1";
    port = parseInt(parts[1], 10) || 3389;
  }
  let username = config.username || "";
  if (host.includes("@")) {
    const atIdx = host.lastIndexOf("@");
    if (!username) username = host.slice(0, atIdx);
    host = host.slice(atIdx + 1);
  }
  const password = config.password || "";
  const domain = config.domain || "";
  const title = config.title || fullAddr || "RDP Desktop";
  const destination = `${host}:${port}`;

  const activePasswordRef = useRef<string>(config.password || "");
  const currentDimensionsRef = useRef<{ width: number; height: number }>({
    width: dimensions.width,
    height: dimensions.height,
  });

  // Helper to get password from config, ref, or vault
  const resolvePassword = useCallback(async (): Promise<string> => {
    if (activePasswordRef.current) return activePasswordRef.current;
    if (config.password) {
      activePasswordRef.current = config.password;
      return config.password;
    }
    const api = (window as any).api;
    if (api?.vaultGetSessionSecrets) {
      try {
        const targetUH = username && host ? `rdp:${username}@${host}`.trim() : "";
        const secRes = await api.vaultGetSessionSecrets({
          sessionId: sessionId || undefined,
          targetUserHost: targetUH || undefined,
        });
        if (secRes?.ok && secRes.secrets?.password) {
          activePasswordRef.current = secRes.secrets.password;
          return secRes.secrets.password;
        }
      } catch (err) {
        console.warn("[RDP] Failed to resolve vault password:", err);
      }
    }
    return "";
  }, [config.password, sessionId, username, host]);

  // Synthetic mouse input ping to wake up remote compositor and trigger redraw
  // without user having to physically wiggle mouse
  const pingRemoteRepaint = useCallback(() => {
    if (!sessionRef.current) return;
    try {
      const pos = lastMousePosRef.current || { x: 200, y: 200 };
      const jitterX = pos.x > 5 ? pos.x - 1 : pos.x + 1;
      const event1 = DeviceEvent.mouseMove(jitterX, pos.y);
      const tx1 = new InputTransaction();
      tx1.addEvent(event1);
      sessionRef.current.applyInputs(tx1);

      const event2 = DeviceEvent.mouseMove(pos.x, pos.y);
      const tx2 = new InputTransaction();
      tx2.addEvent(event2);
      sessionRef.current.applyInputs(tx2);
    } catch (_) {}
  }, []);

  // Send guest physical resize command via RDP Display Update channel.
  // NEVER clears canvas.width/height optimistically (doing so causes a permanent black screen
  // if the server ignores MS-RDPEDISP!). Only canvasResizedCallback resizes the canvas.
  const sendGuestResize = useCallback(
    (w?: number, h?: number, onUnsupported?: (tw: number, th: number) => void) => {
      if (!sessionRef.current || !viewportRef.current) return;
      let targetW = Math.floor(w || viewportRef.current.clientWidth);
      let targetH = Math.floor(h || viewportRef.current.clientHeight);

      if (targetW < 480 || targetH < 320) return;

      if (targetW % 4 > 0) targetW -= targetW % 4;
      if (targetH % 4 > 0) targetH -= targetH % 4;

      if (pendingResizeTimerRef.current) {
        clearTimeout(pendingResizeTimerRef.current);
        pendingResizeTimerRef.current = null;
      }

      try {
        console.log(`[RDP] Requesting remote desktop resize to ${targetW}x${targetH}...`);
        pendingResizeRef.current = { width: targetW, height: targetH };
        sessionRef.current.resize(targetW, targetH);

        // If server does not confirm via canvasResizedCallback within 700ms,
        // assume MS-RDPEDISP is unsupported (e.g. Astra Linux xrdp) and invoke fallback.
        pendingResizeTimerRef.current = setTimeout(() => {
          pendingResizeTimerRef.current = null;
          if (pendingResizeRef.current) {
            pendingResizeRef.current = null;
            console.log(`[RDP] Server did not confirm dynamic resize to ${targetW}x${targetH}`);
            onUnsupported?.(targetW, targetH);
          }
        }, 700);
      } catch (err) {
        pendingResizeRef.current = null;
        console.warn("[RDP] Remote dynamic resize unsupported/failed:", err);
        onUnsupported?.(targetW, targetH);
      }
    },
    []
  );

  const triggerSeamlessReconnectResize = useCallback(
    (targetW: number, targetH: number) => {
      if (isReconnectingRef.current) return;
      const hasPw = Boolean(activePasswordRef.current || config.password);
      const now = Date.now();
      if (hasPw && now - lastAutoReconnectAtRef.current > 3500) {
        lastAutoReconnectAtRef.current = now;
        console.log(`[RDP] Auto-reconnecting at ${targetW}x${targetH} to adapt remote resolution`);
        void connectRdp(true, targetW, targetH);
      }
    },
    [config.password]
  );

  // Dynamically adapt resolution when the pane/window resizes:
  // 1) Try MS-RDPEDISP dynamic resize first (zero-flicker on Windows RDP / newer xrdp).
  // 2) If server ignores MS-RDPEDISP, seamlessly reconnect with the new resolution
  //    when a password is saved (auto-login will re-enter the existing session automatically).
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    let resizeTimer: any = null;

    const ro = new ResizeObserver(() => {
      if (sessionRef.current && status === "connected" && !isReconnectingRef.current) {
        if (Date.now() - connectedAtRef.current < 2500) return;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (!viewportRef.current || !sessionRef.current || isReconnectingRef.current) return;
          const contW = viewportRef.current.clientWidth;
          const contH = viewportRef.current.clientHeight;
          if (contW < 480 || contH < 320) return;

          let targetW = contW;
          let targetH = contH;
          if (targetW % 4 > 0) targetW -= targetW % 4;
          if (targetH % 4 > 0) targetH -= targetH % 4;

          const curW = currentDimensionsRef.current.width;
          const curH = currentDimensionsRef.current.height;
          const diffW = Math.abs(targetW - curW);
          const diffH = Math.abs(targetH - curH);

          if (diffW >= 24 || diffH >= 24) {
            console.log(`[RDP] Viewport resized: ${curW}x${curH} -> ${targetW}x${targetH}`);
            sendGuestResize(targetW, targetH, triggerSeamlessReconnectResize);
          }
        }, 600);
      }
    });

    ro.observe(el);
    return () => {
      ro.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
    };
  }, [status, sendGuestResize, triggerSeamlessReconnectResize]);

  const cleanupSession = () => {
    pendingResizeRef.current = null;
    if (pendingResizeTimerRef.current) {
      clearTimeout(pendingResizeTimerRef.current);
      pendingResizeTimerRef.current = null;
    }
    if (sessionRef.current) {
      try {
        sessionRef.current.shutdown();
      } catch (_) {}
      sessionRef.current = null;
    }
    if (proxyIdRef.current) {
      const pid = proxyIdRef.current;
      proxyIdRef.current = null;
      (window as any).api?.rdpStopProxy?.({ proxyId: pid }).catch(() => {});
    }
  };

  const connectRdp = async (isSeamless = false, customW?: number, customH?: number) => {
    if (isReconnectingRef.current) return;
    isReconnectingRef.current = true;

    try {
      proxyErrorRef.current = null;
      setCertMismatchInfo(null);
      if (isSeamless) {
        setIsAdapting(true);
      } else {
        setStatus("connecting");
        setErrorMessage("");
      }
      cleanupSession();
      if (isSeamless) {
        // Wait briefly for remote xrdp/server to cleanly unbind previous session
        await new Promise((r) => setTimeout(r, 600));
      }
      const api = (window as any).api;
      if (!api?.rdpStartProxy) {
        throw new Error("RDP Proxy API недоступен в Electron");
      }

      usedCredSspRef.current = null;
      // 1. Start local proxy (tunneling through SSH jump hosts if configured)
      const proxyRes = await api.rdpStartProxy(
        session
          ? {
              session: {
                id: session.id,
                host,
                port,
                user: username,
                jumpProxy: session.jumpProxy,
                jumpIdentityFile: session.jumpIdentityFile,
                jumpProxies: session.jumpProxies,
              },
            }
          : undefined
      );
      if (!proxyRes?.ok || !proxyRes?.proxyUrl) {
        throw new Error(proxyRes?.error || "Не удалось запустить локальный RDP-прокси");
      }
      proxyIdRef.current = proxyRes.proxyId;

      // 2. Initialize WASM module
      if (!wasmInitialized) {
        await init();
        try {
          setup("info");
        } catch (_) {}
        wasmInitialized = true;
      }

      if (!canvasRef.current) {
        throw new Error("Canvas элемент не готов");
      }

      // 3. Determine resolution: custom or container size
      const contW = viewportRef.current?.clientWidth || containerRef.current?.clientWidth || 1280;
      const contH = viewportRef.current?.clientHeight || (containerRef.current ? Math.max(320, containerRef.current.clientHeight - 38) : 720);
      let targetW = customW || contW;
      let targetH = customH || contH;
      if (targetW % 4 > 0) targetW -= targetW % 4;
      if (targetH % 4 > 0) targetH -= targetH % 4;

      setDimensions({ width: targetW, height: targetH });

      // Resolve password from config, cache, or Vault
      const effectivePassword = await resolvePassword();
      if (!effectivePassword) {
        setInputPassword("");
        setShowPasswordModal(true);
        setStatus("disconnected");
        setIsAdapting(false);
        isReconnectingRef.current = false;
        return;
      }

      // 4. Configure SessionBuilder
      const desktopSize = new DesktopSize(targetW, targetH);
      const enableCredssp = new Extension("enable_credssp", true);
      const enableTls = new Extension("enable_tls", true);
      const enableAutoLogon = new Extension("autologon", true);
      const enableDvc = new Extension("support_dyn_vc_gfx_protocol", true);
      const enableSurface = new Extension("enable_surface_commands", true);

      const builder = new SessionBuilder();
      builder.username(username || "Administrator");
      builder.password(effectivePassword || "");
      if (domain) {
        builder.serverDomain(domain);
      }
      builder.destination(destination);
      builder.proxyAddress(proxyRes.proxyUrl);
      builder.authToken("none");
      builder.desktopSize(desktopSize);
      builder.renderCanvas(canvasRef.current);
      builder.extension(enableCredssp);
      builder.extension(enableTls);
      builder.extension(enableAutoLogon);
      builder.extension(enableDvc);
      builder.extension(enableSurface);

      // Handle dynamic server desktop resize notifications
      try {
        builder.canvasResizedCallback((w: any, h: any) => {
          const rw = Number(w);
          const rh = Number(h);
          if (rw > 0 && rh > 0) {
            console.log(`[RDP] Remote server confirmed resize to ${rw}x${rh}`);
            pendingResizeRef.current = null;
            if (pendingResizeTimerRef.current) {
              clearTimeout(pendingResizeTimerRef.current);
              pendingResizeTimerRef.current = null;
            }
            currentDimensionsRef.current = { width: rw, height: rh };
            setDimensions({ width: rw, height: rh });
            if (canvasRef.current && (canvasRef.current.width !== rw || canvasRef.current.height !== rh)) {
              canvasRef.current.width = rw;
              canvasRef.current.height = rh;
            }
            setTimeout(pingRemoteRepaint, 50);
            setTimeout(pingRemoteRepaint, 200);
          }
        });
      } catch (_) {}

      // Mouse cursor styling callback
      builder.setCursorStyleCallbackContext(canvasRef.current);
      builder.setCursorStyleCallback((style: string) => {
        if (canvasRef.current) {
          canvasRef.current.style.cursor = style || "default";
        }
      });

      // Remote clipboard callback
      builder.remoteClipboardChangedCallback((clipboardData: any) => {
        if (!clipboardSyncRef.current) return;
        try {
          if (!clipboardData.isEmpty()) {
            const items = clipboardData.items();
            for (const it of items) {
              const mime = String(it.mimeType?.() || "").toLowerCase();
              if (mime.startsWith("text/plain")) {
                const rawVal = it.value();
                const textVal =
                  typeof rawVal === "string"
                    ? rawVal
                    : rawVal instanceof Uint8Array
                    ? new TextDecoder().decode(rawVal)
                    : "";
                if (textVal.length > 0) {
                  lastSyncedClipboardRef.current = textVal;
                  void writeLocalClipboardText(textVal);
                  break;
                }
              }
            }
          }
        } catch (_) {}
      });

      // Force clipboard update from local to remote
      builder.forceClipboardUpdateCallback(async () => {
        if (!clipboardSyncRef.current) return;
        try {
          const text = await readLocalClipboardText();
          const data = new ClipboardData();
          if (text) {
            lastSyncedClipboardRef.current = text;
            data.addText("text/plain", text);
          }
          await sessionRef.current?.onClipboardPaste?.(data);
        } catch (_) {
          const data = new ClipboardData();
          await sessionRef.current?.onClipboardPaste?.(data);
        }
      });

      // 5. Connect to RDP session
      const rdpSession = await builder.connect();
      sessionRef.current = rdpSession;

      const ds = rdpSession.desktopSize();
      currentDimensionsRef.current = { width: ds.width, height: ds.height };
      setDimensions({ width: ds.width, height: ds.height });
      canvasRef.current.width = ds.width;
      canvasRef.current.height = ds.height;
      canvasRef.current.focus();

      connectedAtRef.current = Date.now();
      setStatus("connected");

      // If this was a seamless reconnect (status was already "connected") on non-CredSSP Linux xrdp with opt-in auto-type
      if (isSeamless && effectivePassword && session?.rdpAutoTypePassword && usedCredSspRef.current === false) {
        setTimeout(() => {
          autoTypePassword(effectivePassword);
          setTimeout(pingRemoteRepaint, 400);
        }, 1200);
      }

      // Auto-ping remote compositor to render dirty rects immediately without needing mouse wiggles
      setTimeout(pingRemoteRepaint, 100);
      setTimeout(pingRemoteRepaint, 250);
      setTimeout(pingRemoteRepaint, 500);
      setTimeout(pingRemoteRepaint, 1000);

      // 6. Run the session loop in background
      rdpSession
        .run()
        .then((info: any) => {
          console.log("RDP session ended:", info?.reason?.());
          cleanupSession();
          if (!isReconnectingRef.current) {
            setStatus("disconnected");
          }
        })
        .catch((err: any) => {
          console.error("RDP session run error:", err);
          cleanupSession();
          if (!isReconnectingRef.current) {
            setStatus("error");
            setErrorMessage(formatRdpError(err));
          }
        });
    } catch (err: any) {
      console.error("RDP connection failure:", err);
      if (!proxyErrorRef.current) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const proxyErr = proxyErrorRef.current;
      cleanupSession();
      setStatus("error");
      const baseMsg = formatRdpError(err);
      if (proxyErr?.code === "TLS_CERT_MISMATCH" && proxyErr?.certInfo) {
        setCertMismatchInfo(proxyErr.certInfo);
        const expShort = String(proxyErr.certInfo.expected || "").slice(0, 16);
        const actShort = String(proxyErr.certInfo.actual || "").slice(0, 16);
        setErrorMessage(
          `TLS-сертификат сервера ${proxyErr.certInfo.host}:${proxyErr.certInfo.port} изменился (ожидался ${expShort}…, получен ${actShort}…). Возможно, сервер обновил самоподписанный сертификат RDP.`
        );
      } else if (proxyErr?.message) {
        setErrorMessage(
          !baseMsg || /RDCleanPath|502/i.test(baseMsg)
            ? proxyErr.message
            : `${proxyErr.message}\n(${baseMsg})`
        );
      } else {
        setErrorMessage(baseMsg);
      }
    } finally {
      setIsAdapting(false);
      isReconnectingRef.current = false;
    }
  };

  useEffect(() => {
    void connectRdp();
    return () => {
      cleanupSession();
    };
  }, [fullAddr, username, password, domain]);

  // Hook canvas inputs with precise scale mapping
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!activeRef.current || !visibleRef.current) return;
      markUserActivity();
      e.preventDefault();
      e.stopPropagation();
      if (!sessionRef.current) return;
      const scancode = SCANCODE_MAP[e.code] ?? null;
      if (scancode === null) return;
      pressedScancodesRef.current.add(scancode);
      try {
        const event = DeviceEvent.keyPressed(scancode);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!activeRef.current || !visibleRef.current) return;
      markUserActivity();
      e.preventDefault();
      e.stopPropagation();
      if (!sessionRef.current) return;
      const scancode = SCANCODE_MAP[e.code] ?? null;
      if (scancode === null) return;
      pressedScancodesRef.current.delete(scancode);
      try {
        const event = DeviceEvent.keyReleased(scancode);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleBlur = () => {
      releaseAllPressedKeys();
    };

    const handleMouseMove = (e: MouseEvent) => {
      markUserActivity();
      if (!sessionRef.current) return;
      try {
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const x = Math.round((e.clientX - rect.left) * scaleX);
        const y = Math.round((e.clientY - rect.top) * scaleY);
        lastMousePosRef.current = { x, y };
        const event = DeviceEvent.mouseMove(x, y);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleMouseDown = (e: MouseEvent) => {
      markUserActivity();
      e.preventDefault();
      canvas.focus();
      if (!sessionRef.current) return;
      try {
        const event = DeviceEvent.mouseButtonPressed(e.button);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleMouseUp = (e: MouseEvent) => {
      markUserActivity();
      e.preventDefault();
      if (!sessionRef.current) return;
      try {
        const event = DeviceEvent.mouseButtonReleased(e.button);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleWheel = (e: WheelEvent) => {
      markUserActivity();
      e.preventDefault();
      if (!sessionRef.current) return;
      try {
        if (e.deltaY !== 0) {
          const amount = e.deltaY > 0 ? -1 : 1;
          const event = DeviceEvent.wheelRotations(true, amount, 1);
          const tx = new InputTransaction();
          tx.addEvent(event);
          sessionRef.current.applyInputs(tx);
        }
        if (e.deltaX !== 0) {
          const amount = e.deltaX > 0 ? -1 : 1;
          const event = DeviceEvent.wheelRotations(false, amount, 1);
          const tx = new InputTransaction();
          tx.addEvent(event);
          sessionRef.current.applyInputs(tx);
        }
      } catch (_) {}
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    canvas.addEventListener("keydown", handleKeyDown);
    canvas.addEventListener("keyup", handleKeyUp);
    canvas.addEventListener("blur", handleBlur);
    canvas.addEventListener("mousemove", handleMouseMove);
    canvas.addEventListener("mousedown", handleMouseDown);
    canvas.addEventListener("mouseup", handleMouseUp);
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    canvas.addEventListener("contextmenu", handleContextMenu);

    return () => {
      canvas.removeEventListener("keydown", handleKeyDown);
      canvas.removeEventListener("keyup", handleKeyUp);
      canvas.removeEventListener("blur", handleBlur);
      canvas.removeEventListener("mousemove", handleMouseMove);
      canvas.removeEventListener("mousedown", handleMouseDown);
      canvas.removeEventListener("mouseup", handleMouseUp);
      canvas.removeEventListener("wheel", handleWheel);
      canvas.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [releaseAllPressedKeys]);

  useEffect(() => {
    if (active && visible && status === "connected") {
      try {
        canvasRef.current?.focus();
      } catch (_) {}
    } else {
      releaseAllPressedKeys();
    }
  }, [active, visible, status, releaseAllPressedKeys]);

  // Periodic heartbeat / ping to keep remote compositor & TCP connection alive during idle periods
  useEffect(() => {
    if (status !== "connected" || !active || !visible) return;
    const timer = setInterval(() => {
      const idleMs = Date.now() - lastActivityTimeRef.current;
      // If idle for >= 8 seconds, send synthetic micro-jitter ping to prevent freezing
      if (idleMs >= 8000) {
        pingRemoteRepaint();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [status, active, visible, pingRemoteRepaint]);

  const sendCtrlAltDel = () => {
    if (!sessionRef.current) return;
    try {
      const tx = new InputTransaction();
      tx.addEvent(DeviceEvent.keyPressed(0x1d)); // Ctrl
      tx.addEvent(DeviceEvent.keyPressed(0x38)); // Alt
      tx.addEvent(DeviceEvent.keyPressed(0xe053)); // Delete
      tx.addEvent(DeviceEvent.keyReleased(0xe053));
      tx.addEvent(DeviceEvent.keyReleased(0x38));
      tx.addEvent(DeviceEvent.keyReleased(0x1d));
      sessionRef.current.applyInputs(tx);
    } catch (_) {}
  };

const CHAR_SCANCODE_MAP: Record<string, { code: number; shift?: boolean }> = {
  a: { code: 0x1e }, b: { code: 0x30 }, c: { code: 0x2e }, d: { code: 0x20 }, e: { code: 0x12 },
  f: { code: 0x21 }, g: { code: 0x22 }, h: { code: 0x23 }, i: { code: 0x17 }, j: { code: 0x24 },
  k: { code: 0x25 }, l: { code: 0x26 }, m: { code: 0x32 }, n: { code: 0x31 }, o: { code: 0x18 },
  p: { code: 0x19 }, q: { code: 0x10 }, r: { code: 0x13 }, s: { code: 0x1f }, t: { code: 0x14 },
  u: { code: 0x16 }, v: { code: 0x2f }, w: { code: 0x11 }, x: { code: 0x2d }, y: { code: 0x15 },
  z: { code: 0x2c },
  "1": { code: 0x02 }, "2": { code: 0x03 }, "3": { code: 0x04 }, "4": { code: 0x05 }, "5": { code: 0x06 },
  "6": { code: 0x07 }, "7": { code: 0x08 }, "8": { code: 0x09 }, "9": { code: 0x0a }, "0": { code: 0x0b },
  "!": { code: 0x02, shift: true }, "@": { code: 0x03, shift: true }, "#": { code: 0x04, shift: true },
  "$": { code: 0x05, shift: true }, "%": { code: 0x06, shift: true }, "^": { code: 0x07, shift: true },
  "&": { code: 0x08, shift: true }, "*": { code: 0x09, shift: true }, "(": { code: 0x0a, shift: true },
  ")": { code: 0x0b, shift: true },
  "-": { code: 0x0c }, "_": { code: 0x0c, shift: true },
  "=": { code: 0x0d }, "+": { code: 0x0d, shift: true },
  "[": { code: 0x1a }, "{": { code: 0x1a, shift: true },
  "]": { code: 0x1b }, "}": { code: 0x1b, shift: true },
  ";": { code: 0x27 }, ":": { code: 0x27, shift: true },
  "'": { code: 0x28 }, '"': { code: 0x28, shift: true },
  "`": { code: 0x29 }, "~": { code: 0x29, shift: true },
  "\\": { code: 0x2b }, "|": { code: 0x2b, shift: true },
  ",": { code: 0x33 }, "<": { code: 0x33, shift: true },
  ".": { code: 0x34 }, ">": { code: 0x34, shift: true },
  "/": { code: 0x35 }, "?": { code: 0x35, shift: true },
  " ": { code: 0x39 },
};

function getRdpScancodeForChar(ch: string): { code: number; shift: boolean } | null {
  if (CHAR_SCANCODE_MAP[ch]) {
    const entry = CHAR_SCANCODE_MAP[ch];
    return { code: entry.code, shift: Boolean(entry.shift) };
  }
  const lower = ch.toLowerCase();
  if (lower !== ch && CHAR_SCANCODE_MAP[lower]) {
    return { code: CHAR_SCANCODE_MAP[lower].code, shift: true };
  }
  return null;
}

  const autoTypePassword = useCallback((customPw?: string) => {
    const pw = customPw || activePasswordRef.current || config.password;
    if (!pw || !sessionRef.current) return;
    try {
      console.log("[RDP] Auto-typing password to remote desktop/xrdp via scancodes...");
      const tx = new InputTransaction();
      for (const char of pw) {
        const sc = getRdpScancodeForChar(char);
        if (sc) {
          if (sc.shift) tx.addEvent(DeviceEvent.keyPressed(0x2a));
          tx.addEvent(DeviceEvent.keyPressed(sc.code));
          tx.addEvent(DeviceEvent.keyReleased(sc.code));
          if (sc.shift) tx.addEvent(DeviceEvent.keyReleased(0x2a));
        } else {
          tx.addEvent(DeviceEvent.unicodePressed(char));
          tx.addEvent(DeviceEvent.unicodeReleased(char));
        }
      }
      // Enter key (scancode 0x1c)
      tx.addEvent(DeviceEvent.keyPressed(0x1c));
      tx.addEvent(DeviceEvent.keyReleased(0x1c));
      sessionRef.current.applyInputs(tx);
    } catch (err) {
      console.warn("[RDP] Auto-type password error:", err);
    }
  }, [config.password]);

  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onRdpNegotiated) return;
    const unsub = api.onRdpNegotiated((data: { proxyId?: string; usedCredSsp: boolean }) => {
      if (data?.proxyId && proxyIdRef.current && data.proxyId !== proxyIdRef.current) return;
      usedCredSspRef.current = Boolean(data?.usedCredSsp);
    });
    return () => unsub?.();
  }, []);

  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onRdpProxyError) return;
    const unsub = api.onRdpProxyError(
      (data: {
        proxyId?: string;
        message: string;
        code?: string;
        certInfo?: { key: string; host: string; port: number; expected: string; actual: string } | null;
      }) => {
        if (data?.proxyId && proxyIdRef.current && data.proxyId !== proxyIdRef.current) return;
        proxyErrorRef.current = data;
        if (data?.code === "TLS_CERT_MISMATCH" && data?.certInfo) {
          setCertMismatchInfo(data.certInfo);
        }
      }
    );
    return () => unsub?.();
  }, []);

  // Automatically submit password ONLY when explicitly enabled for Linux/xrdp AND server did not use CredSSP/NLA
  useEffect(() => {
    if (status !== "connected") return;
    if (!session?.rdpAutoTypePassword || usedCredSspRef.current !== false) return;
    const pw = activePasswordRef.current || config.password;
    if (pw) {
      const timer = setTimeout(() => {
        if (!session?.rdpAutoTypePassword || usedCredSspRef.current !== false) return;
        autoTypePassword(pw);
        setTimeout(pingRemoteRepaint, 400);
      }, 1200);
      return () => clearTimeout(timer);
    }
  }, [status, session?.rdpAutoTypePassword, autoTypePassword, pingRemoteRepaint, config.password]);

  const syncClipboardToRemote = useCallback(async (force = false) => {
    if (!sessionRef.current || !clipboardSyncRef.current) return;
    try {
      const text = await readLocalClipboardText();
      if (text && (force || text !== lastSyncedClipboardRef.current)) {
        lastSyncedClipboardRef.current = text;
        const data = new ClipboardData();
        data.addText("text/plain", text);
        await sessionRef.current.onClipboardPaste(data);
      }
    } catch (e) {
      console.warn("Clipboard sync error:", e);
    }
  }, [readLocalClipboardText]);

  const toggleClipboardSync = useCallback(async () => {
    const nextState = !clipboardSyncRef.current;
    clipboardSyncRef.current = nextState;
    setIsClipboardSyncEnabled(nextState);
    if (nextState) {
      await syncClipboardToRemote(true);
    }
  }, [syncClipboardToRemote]);

  // Synchronize local clipboard to remote on connect, window focus, and lightweight polling while active
  useEffect(() => {
    if (status !== "connected" || !active || !visible) return;
    void syncClipboardToRemote(true);

    const onWindowFocus = () => {
      if (active && visible && clipboardSyncRef.current) {
        void syncClipboardToRemote();
      }
    };
    window.addEventListener("focus", onWindowFocus);

    const interval = setInterval(() => {
      if (active && visible && clipboardSyncRef.current) {
        void syncClipboardToRemote();
      }
    }, 800);

    return () => {
      window.removeEventListener("focus", onWindowFocus);
      clearInterval(interval);
    };
  }, [status, active, visible, syncClipboardToRemote]);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleLaunchExternal = async () => {
    setIsLaunchingExternal(true);
    try {
      const effectivePw = await resolvePassword();
      const api = (window as any).api;
      if (api?.rdpLaunchViewer) {
        const res = await api.rdpLaunchViewer({
          filePath,
          config: {
            ...config,
            host,
            port,
            user: username,
            password: effectivePw,
            domain,
            sharedFolder: (config.sharedFolder || "").trim(),
            title,
          }
        });
        if (res && !res.launched && res.error) {
          alert(`Не удалось запустить внешний RDP-клиент:\n${res.error}`);
        }
      }
    } finally {
      setIsLaunchingExternal(false);
    }
  };

  const handleAdaptResolution = useCallback(() => {
    if (!viewportRef.current) return;
    let targetW = Math.floor(viewportRef.current.clientWidth);
    let targetH = Math.floor(viewportRef.current.clientHeight);
    if (targetW < 480 || targetH < 320) return;
    if (targetW % 4 > 0) targetW -= targetW % 4;
    if (targetH % 4 > 0) targetH -= targetH % 4;

    console.log(`[RDP] User requested dynamic resolution adaptation to ${targetW}x${targetH}`);
    if (sessionRef.current && status === "connected") {
      sendGuestResize(targetW, targetH, (tw, th) => {
        void connectRdp(true, tw, th);
      });
    } else {
      void connectRdp(true, targetW, targetH);
    }
  }, [status, sendGuestResize]);

  const handleSaveHost = () => {
    if (!onSaveToSessions) return;
    const effPw = activePasswordRef.current || password;
    onSaveToSessions({
      name: title,
      host,
      port,
      user: username,
      kind: "rdp",
      domain,
      password: effPw,
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 3000);
  };

  const handleSavePassword = async () => {
    if (!inputPassword) return;
    const pw = inputPassword;
    activePasswordRef.current = pw;
    setShowPasswordModal(false);
    setInputPassword("");

    // Save to Vault
    const api = (window as any).api;
    if (api?.vaultSetSessionSecrets) {
      try {
        const targetUH = username && host ? `rdp:${username}@${host}`.trim() : "";
        await api.vaultSetSessionSecrets({
          sessionId: sessionId || undefined,
          targetUserHost: targetUH || undefined,
          password: pw,
        });
      } catch (err) {
        console.warn("[RDP] Failed to save password to vault:", err);
      }
    }

    // Save to session list
    if (onSaveToSessions) {
      onSaveToSessions({
        name: title,
        host,
        port,
        user: username,
        kind: "rdp",
        domain,
        password: pw,
      });
    }

    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 3000);

    // If session is already connected (e.g. showing xrdp login dialog), auto-type password directly!
    if (status === "connected" && sessionRef.current) {
      autoTypePassword(pw);
      setTimeout(pingRemoteRepaint, 500);
    } else {
      void connectRdp(false);
    }
  };

  const isDark = appTheme !== "light";

  return (
    <div
      ref={containerRef}
      style={{
        display: visible ? "flex" : "none",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        backgroundColor: isDark ? "#0d1117" : "#f6f8fa",
        color: isDark ? "#c9d1d9" : "#24292f",
        overflow: "hidden",
        position: "relative",
      }}
    >
      {/* Top Toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "6px 10px",
          padding: "5px 10px",
          minHeight: 36,
          boxSizing: "border-box",
          flexShrink: 0,
          backgroundColor: isDark ? "rgba(22, 27, 34, 0.95)" : "rgba(255, 255, 255, 0.95)",
          borderBottom: isDark ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
          fontSize: 12,
          userSelect: "none",
          zIndex: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
            flex: "1 1 180px",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: 8,
              height: 8,
              flexShrink: 0,
              borderRadius: "50%",
              backgroundColor:
                status === "connected"
                  ? "#2ea44f"
                  : status === "connecting"
                  ? "#d29922"
                  : "#cf222e",
              boxShadow:
                status === "connected"
                  ? "0 0 8px #2ea44f"
                  : status === "connecting"
                  ? "0 0 8px #d29922"
                  : "0 0 8px #cf222e",
            }}
          />
          <span style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {title}
          </span>
          <span style={{ opacity: 0.65, fontSize: 11, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {username ? `${username}@` : ""}
            {host}:{port} {domain ? `(${domain})` : ""}
          </span>
          {status === "connected" && (
            <span style={{ fontSize: 11, opacity: 0.6, display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0, whiteSpace: "nowrap" }}>
              {isAdapting && (
                <span style={{ animation: "spin 0.8s linear infinite", display: "inline-block" }}>🔄</span>
              )}
              <span>[{dimensions.width}×{dimensions.height}]</span>
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
          {status === "connected" && (
            <>
              <button
                className="btn btn-sm"
                onClick={sendCtrlAltDel}
                title="Отправить комбинацию клавиш Ctrl+Alt+Del"
                style={{ padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.2 }}
              >
                ⌨️ Ctrl+Alt+Del
              </button>

              <button
                className="btn btn-sm"
                onClick={() => {
                  const pw = activePasswordRef.current || config.password;
                  if (pw) {
                    autoTypePassword(pw);
                    setTimeout(pingRemoteRepaint, 300);
                  } else {
                    setInputPassword("");
                    setShowPasswordModal(true);
                  }
                }}
                title="Автоматически отправить сохранённый пароль и нажать Enter для входа в xrdp (Astra Linux)"
                style={{
                  padding: "3px 8px",
                  fontSize: 11,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  lineHeight: 1.2,
                  backgroundColor: isDark ? "rgba(35, 134, 54, 0.25)" : "rgba(35, 134, 54, 0.15)",
                  color: isDark ? "#3fb950" : "#1a7f37",
                  border: "1px solid rgba(46, 160, 67, 0.4)",
                  fontWeight: 600,
                }}
              >
                ⚡ Авто-вход
              </button>

              <button
                className="btn btn-sm"
                onClick={() => {
                  setInputPassword(activePasswordRef.current || config.password || "");
                  setShowPasswordModal(true);
                }}
                title={activePasswordRef.current ? "Пароль RDP сохранён (нажмите, чтобы изменить)" : "Сохранить пароль для автоматического входа без показа окна xrdp"}
                style={{
                  padding: "3px 8px",
                  fontSize: 11,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  lineHeight: 1.2,
                  backgroundColor: !activePasswordRef.current ? (isDark ? "rgba(210, 153, 34, 0.2)" : "rgba(154, 103, 0, 0.15)") : "transparent",
                  color: !activePasswordRef.current ? (isDark ? "#e3b341" : "#9a6700") : "inherit",
                  border: !activePasswordRef.current ? "1px solid #d29922" : (isDark ? "1px solid rgba(255,255,255,0.15)" : "1px solid rgba(0,0,0,0.15)"),
                }}
              >
                🔑 {activePasswordRef.current ? "Пароль" : "Сохранить пароль"}
              </button>
              <button
                className="btn btn-sm"
                onClick={toggleClipboardSync}
                title={isClipboardSyncEnabled ? "Буфер обмена: ВКЛ (двусторонняя синхронизация). Нажмите, чтобы выключить" : "Буфер обмена: ВЫКЛ (синхронизация отключена). Нажмите, чтобы включить"}
                style={{
                  padding: "3px 8px",
                  fontSize: 11,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  lineHeight: 1.2,
                  backgroundColor: isClipboardSyncEnabled ? (isDark ? "rgba(46, 164, 79, 0.2)" : "rgba(35, 134, 54, 0.15)") : "transparent",
                  color: isClipboardSyncEnabled ? (isDark ? "#3fb950" : "#1a7f37") : (isDark ? "#8b949e" : "#57606a"),
                  border: isClipboardSyncEnabled ? "1px solid #2ea44f" : (isDark ? "1px solid rgba(255,255,255,0.15)" : "1px solid rgba(0,0,0,0.15)"),
                  fontWeight: isClipboardSyncEnabled ? 600 : 400,
                }}
              >
                📋 Буфер: {isClipboardSyncEnabled ? "ВКЛ" : "ВЫКЛ"}
              </button>

              <button
                className="btn btn-sm"
                onClick={toggleFullscreen}
                title="Полноэкранный режим"
                style={{ padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.2 }}
              >
                🔲 Экран
              </button>
            </>
          )}

          <button
            className="btn btn-sm"
            onClick={handleAdaptResolution}
            title="Пересчитать физические пиксели (разрешение) удалённого стола под текущий размер окна"
            style={{
              padding: "3px 8px",
              fontSize: 11,
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              whiteSpace: "nowrap",
              flexShrink: 0,
              lineHeight: 1.2,
            }}
          >
            📐 Разрешение
          </button>

          <button
            className="btn btn-sm"
            onClick={() => void connectRdp()}
            title="Переподключить RDP сессию"
            style={{ padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.2 }}
          >
            🔄
          </button>

          <button
            className="btn btn-sm"
            onClick={handleLaunchExternal}
            disabled={isLaunchingExternal}
            title="Открыть в отдельном нативном клиенте (mstsc на Windows / FreeRDP на Linux)"
            style={{ padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.2 }}
          >
            ↗️ Внешнее окно
          </button>

          {onSaveToSessions && (
            <button
              className="btn btn-sm"
              onClick={handleSaveHost}
              title="Сохранить подключение в боковую панель хостов"
              style={{ padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.2 }}
            >
              {savedToast ? "✓ Сохранено" : "💾 Сохранить"}
            </button>
          )}

          {onClosePane && (
            <button
              className="btn btn-sm"
              onClick={onClosePane}
              title="Закрыть панель"
              style={{ padding: "3px 6px", fontSize: 11, marginLeft: 2, whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1.2 }}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Canvas Viewport: always 100% width and height */}
      <div
        ref={viewportRef}
        style={{
          flex: 1,
          width: "100%",
          minHeight: 0,
          overflow: "hidden",
          display: "flex",
          position: "relative",
          backgroundColor: "#000",
        }}
        onClick={() => canvasRef.current?.focus()}
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          onFocus={() => void syncClipboardToRemote()}
          onMouseEnter={() => void syncClipboardToRemote()}
          style={{
            outline: "none",
            display: status === "connected" ? "block" : "none",
            width: "100%",
            height: "100%",
            objectFit: "fill",
          }}
        />

        {/* Status Overlays */}
        {status === "connecting" && (
          <div
            style={{
              position: "absolute",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              color: "#8b949e",
            }}
          >
            <div
              style={{
                width: 36,
                height: 36,
                border: "3px solid rgba(255,255,255,0.1)",
                borderTopColor: "#58a6ff",
                borderRadius: "50%",
                animation: "spin 0.8s linear infinite",
              }}
            />
            <div style={{ fontSize: 14 }}>
              Подключение к RDP <b>{destination}</b>...
            </div>
            <div style={{ fontSize: 12, opacity: 0.7 }}>
              Инициализация WebAssembly RDP и NLA/CredSSP handshake
            </div>
          </div>
        )}

        {status === "error" && (
          <div
            style={{
              position: "absolute",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 14,
              padding: 24,
              maxWidth: 480,
              textAlign: "center",
              backgroundColor: isDark ? "rgba(22, 27, 34, 0.95)" : "rgba(255, 255, 255, 0.97)",
              color: isDark ? "#f0f6fc" : "#0f172a",
              border: isDark ? "1px solid rgba(248, 81, 73, 0.4)" : "1px solid rgba(220, 38, 38, 0.35)",
              borderRadius: 8,
              boxShadow: isDark ? "0 8px 32px rgba(0,0,0,0.8)" : "0 8px 32px rgba(0,0,0,0.22)",
            }}
          >
            <div style={{ fontSize: 32 }}>⚠️</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: isDark ? "#f85149" : "#dc2626" }}>
              Не удалось подключиться к RDP
            </div>
            <div
              style={{
                fontSize: 12,
                color: isDark ? "#c9d1d9" : "#1e293b",
                backgroundColor: isDark ? "rgba(0,0,0,0.3)" : "#f1f5f9",
                border: isDark ? "none" : "1px solid #cbd5e1",
                padding: "8px 12px",
                borderRadius: 4,
                fontFamily: "monospace",
                wordBreak: "break-word",
                maxHeight: 120,
                overflowY: "auto",
              }}
            >
              {typeof errorMessage === "string" && errorMessage && errorMessage !== "[object Object]"
                ? errorMessage
                : "Ошибка согласования протокола безопасности или авторизации NLA/CredSSP"}
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 4, flexWrap: "wrap", justifyContent: "center" }}>
              {certMismatchInfo && (
                <button
                  className="btn"
                  onClick={async () => {
                    const info = certMismatchInfo;
                    const res = await (window as any).api?.rdpTrustCert?.({
                      key: info.key,
                      fingerprint: info.actual,
                    });
                    if (res?.ok) {
                      setCertMismatchInfo(null);
                      void connectRdp();
                    }
                  }}
                  style={{
                    padding: "6px 16px",
                    color: "#ffffff",
                    backgroundColor: "#238636",
                    border: "1px solid rgba(46, 160, 67, 0.7)",
                    fontWeight: 600,
                  }}
                >
                  ✅ Доверять новому сертификату и подключиться
                </button>
              )}
              <button
                className="btn"
                onClick={() => void connectRdp()}
                style={{
                  padding: "6px 16px",
                  color: isDark ? "#f0f6fc" : "#0f172a",
                  backgroundColor: isDark ? "rgba(78, 161, 255, 0.22)" : "#e2e8f0",
                  border: isDark ? "1px solid rgba(78, 161, 255, 0.45)" : "1px solid #94a3b8",
                  fontWeight: 600,
                }}
              >
                🔄 Повторить попытку
              </button>
              <button
                className="btn"
                onClick={handleLaunchExternal}
                style={{
                  padding: "6px 16px",
                  color: isDark ? "#f0f6fc" : "#0f172a",
                  backgroundColor: isDark ? "rgba(78, 161, 255, 0.22)" : "#e2e8f0",
                  border: isDark ? "1px solid rgba(78, 161, 255, 0.45)" : "1px solid #94a3b8",
                  fontWeight: 600,
                }}
              >
                ↗️ Открыть во внешнем клиенте
              </button>
            </div>
          </div>
        )}

        {status === "disconnected" && (
          <div
            style={{
              position: "absolute",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              padding: 24,
              backgroundColor: isDark ? "rgba(22, 27, 34, 0.95)" : "rgba(255, 255, 255, 0.97)",
              color: isDark ? "#f0f6fc" : "#0f172a",
              border: isDark ? "1px solid rgba(255,255,255,0.1)" : "1px solid #cbd5e1",
              borderRadius: 8,
              boxShadow: isDark ? "0 8px 32px rgba(0,0,0,0.8)" : "0 8px 32px rgba(0,0,0,0.22)",
            }}
          >
            <div style={{ fontSize: 24 }}>🔌</div>
            <div style={{ fontSize: 14, color: isDark ? "#c9d1d9" : "#1e293b", fontWeight: 500 }}>
              Сессия RDP завершена
            </div>
            <button
              className="btn"
              onClick={() => void connectRdp()}
              style={{
                padding: "6px 16px",
                color: isDark ? "#f0f6fc" : "#0f172a",
                backgroundColor: isDark ? "rgba(78, 161, 255, 0.22)" : "#e2e8f0",
                border: isDark ? "1px solid rgba(78, 161, 255, 0.45)" : "1px solid #94a3b8",
                fontWeight: 600,
              }}
            >
              🔄 Подключиться снова
            </button>
          </div>
        )}
      </div>

      {/* Password Entry / Update Modal */}
      {showPasswordModal && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
          }}
          onClick={() => setShowPasswordModal(false)}
        >
          <div
            style={{
              backgroundColor: isDark ? "#161b22" : "#ffffff",
              border: isDark ? "1px solid rgba(255,255,255,0.15)" : "1px solid rgba(0,0,0,0.15)",
              borderRadius: 8,
              padding: 20,
              width: 380,
              maxWidth: "90%",
              boxShadow: "0 12px 32px rgba(0,0,0,0.5)",
              color: isDark ? "#c9d1d9" : "#24292f",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
              <span>🔑</span>
              <span>Пароль RDP ({username ? `${username}@` : ""}{host})</span>
            </div>
            <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 14 }}>
              Пароль надёжно шифруется и сохраняется в Vault. При подключении xrdp не будет запрашивать логин и пароль.
            </div>
            <input
              type="password"
              autoFocus
              value={inputPassword}
              onChange={(e) => setInputPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSavePassword();
                if (e.key === "Escape") setShowPasswordModal(false);
              }}
              placeholder="Введите пароль..."
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 6,
                border: isDark ? "1px solid rgba(255,255,255,0.2)" : "1px solid rgba(0,0,0,0.2)",
                backgroundColor: isDark ? "#0d1117" : "#f6f8fa",
                color: isDark ? "#c9d1d9" : "#24292f",
                marginBottom: 16,
                boxSizing: "border-box",
                outline: "none",
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button
                className="btn secondary"
                onClick={() => setShowPasswordModal(false)}
                style={{ padding: "6px 14px", fontSize: 12 }}
              >
                Отмена
              </button>
              <button
                className="btn"
                onClick={handleSavePassword}
                style={{ padding: "6px 16px", fontSize: 12, backgroundColor: "#238636", color: "#fff" }}
              >
                Сохранить и войти
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};
