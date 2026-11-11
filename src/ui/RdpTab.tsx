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

let wasmInitialized = false;

export const RdpTab: React.FC<RdpTabProps> = ({
  paneId,
  sessionId,
  filePath,
  config,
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
  const [scaleMode, setScaleMode] = useState<"fit" | "stretch" | "1:1">("fit");
  const [isAdapting, setIsAdapting] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [inputPassword, setInputPassword] = useState("");
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({ width: 1280, height: 720 });
  const lastMousePosRef = useRef<{ x: number; y: number }>({ x: 200, y: 200 });
  const [canvasCssSize, setCanvasCssSize] = useState<{ width: string; height: string }>({
    width: "100%",
    height: "100%",
  });
  const [savedToast, setSavedToast] = useState(false);
  const [isLaunchingExternal, setIsLaunchingExternal] = useState(false);
  const isReconnectingRef = useRef(false);

  // Parse destination from config
  const fullAddr = config.fullAddress || "";
  let host = fullAddr;
  let port = 3389;
  if (fullAddr.includes(":")) {
    const parts = fullAddr.split(":");
    host = parts[0] || "127.0.0.1";
    port = parseInt(parts[1], 10) || 3389;
  }
  const username = config.username || "";
  const password = config.password || "";
  const domain = config.domain || "";
  const title = config.title || fullAddr || "RDP Desktop";
  const destination = `${host}:${port}`;

  const activePasswordRef = useRef<string>(config.password || "");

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
        const targetUH = username && host ? `${username}@${host}`.trim() : "";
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

  // Update canvas CSS dimensions based on scale mode and container dimensions
  const updateScaling = useCallback(() => {
    const cont = viewportRef.current;
    if (!cont || !dimensions.width || !dimensions.height) return;

    const contW = cont.clientWidth;
    const contH = cont.clientHeight;
    if (contW <= 0 || contH <= 0) return;

    const curW = canvasRef.current?.width || dimensions.width || 1280;
    const curH = canvasRef.current?.height || dimensions.height || 720;

    if (scaleMode === "fit") {
      // Proportional upscaling / downscaling: stretch up or down to fully fit container
      const aspect = curW / curH;
      let targetW = contW;
      let targetH = Math.round(contW / aspect);

      if (targetH > contH) {
        targetH = contH;
        targetW = Math.round(contH * aspect);
      }

      setCanvasCssSize({
        width: `${targetW}px`,
        height: `${targetH}px`,
      });
    } else if (scaleMode === "stretch") {
      // 100% fill container with no black borders
      setCanvasCssSize({
        width: `${contW}px`,
        height: `${contH}px`,
      });
    } else {
      // 1:1 original pixel resolution
      setCanvasCssSize({
        width: `${curW}px`,
        height: `${curH}px`,
      });
    }
  }, [scaleMode, dimensions.width, dimensions.height]);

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

  // Send guest physical resize command via RDP Display Update channel
  const sendGuestResize = useCallback((w?: number, h?: number) => {
    if (!sessionRef.current || !viewportRef.current) return;
    let targetW = Math.floor(w || viewportRef.current.clientWidth);
    let targetH = Math.floor(h || viewportRef.current.clientHeight);

    if (targetW < 480 || targetH < 320) return;

    if (targetW % 4 > 0) targetW -= targetW % 4;
    if (targetH % 4 > 0) targetH -= targetH % 4;

    try {
      console.log(`[RDP] Requesting remote desktop resize to ${targetW}x${targetH}...`);
      sessionRef.current.resize(targetW, targetH);
      // NOTE: We do NOT wipe canvas.width/height manually here!
      // In HTML5, setting canvas.width immediately erases the framebuffer to solid black.
      // If the server (e.g. Linux xrdp) does not support live X11 resize, wiping the canvas
      // causes a permanent black screen.
      // The canvas buffer is updated only when the server confirms via canvasResizedCallback.
      // Meanwhile, CSS scaling smoothly resizes the existing canvas with ZERO black screens!
      setTimeout(pingRemoteRepaint, 100);
      setTimeout(pingRemoteRepaint, 300);
    } catch (err) {
      console.warn("[RDP] Remote resize error:", err);
    }
  }, [pingRemoteRepaint]);

  useEffect(() => {
    updateScaling();
  }, [updateScaling]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => {
      updateScaling();
    });

    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [updateScaling]);

  const cleanupSession = () => {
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

      // 1. Start local proxy
      const proxyRes = await api.rdpStartProxy();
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

      // 3. Determine resolution: custom or container size or config
      const contW = viewportRef.current?.clientWidth || containerRef.current?.clientWidth || 1280;
      const contH = viewportRef.current?.clientHeight || (containerRef.current ? Math.max(320, containerRef.current.clientHeight - 38) : 720);
      let targetW = customW || (isSeamless ? contW : (config.desktopwidth || Math.max(480, contW)));
      let targetH = customH || (isSeamless ? contH : (config.desktopheight || Math.max(320, contH)));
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
      builder.extension(enableDvc);
      builder.extension(enableSurface);

      // Handle dynamic server desktop resize notifications
      try {
        builder.canvasResizedCallback((w: any, h: any) => {
          const rw = Number(w);
          const rh = Number(h);
          if (rw > 0 && rh > 0) {
            console.log(`[RDP] Remote server confirmed resize to ${rw}x${rh}`);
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
        try {
          if (!clipboardData.isEmpty()) {
            const items = clipboardData.items();
            for (const it of items) {
              if (it.mimeType() === "text/plain") {
                const val = it.value();
                if (typeof val === "string" && val.length > 0) {
                  navigator.clipboard.writeText(val).catch(() => {});
                }
              }
            }
          }
        } catch (_) {}
      });

      // Force clipboard update from local to remote
      builder.forceClipboardUpdateCallback(async () => {
        try {
          const text = await navigator.clipboard.readText();
          const data = new ClipboardData();
          if (text) {
            data.addText("text/plain", text);
          }
          await sessionRef.current?.onClipboardPaste?.(data);
        } catch (_) {
          const data = new ClipboardData();
          await sessionRef.current?.onClipboardPaste?.(data);
        }
      });

      // 5. Connect to RDP session
      const session = await builder.connect();
      sessionRef.current = session;

      const ds = session.desktopSize();
      setDimensions({ width: ds.width, height: ds.height });
      canvasRef.current.width = ds.width;
      canvasRef.current.height = ds.height;
      canvasRef.current.focus();

      setStatus("connected");

      // Auto-ping remote compositor to render dirty rects immediately without needing mouse wiggles
      setTimeout(pingRemoteRepaint, 100);
      setTimeout(pingRemoteRepaint, 250);
      setTimeout(pingRemoteRepaint, 500);
      setTimeout(pingRemoteRepaint, 1000);

      // Trigger guest resize if supported by server (Windows RDP Dynamic Display)
      setTimeout(() => {
        sendGuestResize();
      }, 300);

      // 6. Run the session loop in background
      session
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
            setErrorMessage(String(err?.message || err));
          }
        });
    } catch (err: any) {
      console.error("RDP connection failure:", err);
      cleanupSession();
      setStatus("error");
      setErrorMessage(String(err?.message || err));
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
      e.preventDefault();
      e.stopPropagation();
      if (!sessionRef.current) return;
      const scancode = SCANCODE_MAP[e.code] ?? null;
      if (scancode === null) return;
      try {
        const event = DeviceEvent.keyPressed(scancode);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!sessionRef.current) return;
      const scancode = SCANCODE_MAP[e.code] ?? null;
      if (scancode === null) return;
      try {
        const event = DeviceEvent.keyReleased(scancode);
        const tx = new InputTransaction();
        tx.addEvent(event);
        sessionRef.current.applyInputs(tx);
      } catch (_) {}
    };

    const handleMouseMove = (e: MouseEvent) => {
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
    canvas.addEventListener("mousemove", handleMouseMove);
    canvas.addEventListener("mousedown", handleMouseDown);
    canvas.addEventListener("mouseup", handleMouseUp);
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    canvas.addEventListener("contextmenu", handleContextMenu);

    return () => {
      canvas.removeEventListener("keydown", handleKeyDown);
      canvas.removeEventListener("keyup", handleKeyUp);
      canvas.removeEventListener("mousemove", handleMouseMove);
      canvas.removeEventListener("mousedown", handleMouseDown);
      canvas.removeEventListener("mouseup", handleMouseUp);
      canvas.removeEventListener("wheel", handleWheel);
      canvas.removeEventListener("contextmenu", handleContextMenu);
    };
  }, []);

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

  const reconnectWithContainerSize = () => {
    void handleFitToWindow();
  };

  const handleFitToWindow = async () => {
    setScaleMode("fit");
    const cont = viewportRef.current;
    if (!cont) return;

    let targetW = cont.clientWidth;
    let targetH = cont.clientHeight;
    if (targetW < 480 || targetH < 320) return;
    if (targetW % 4 > 0) targetW -= targetW % 4;
    if (targetH % 4 > 0) targetH -= targetH % 4;

    // Send dynamic resize first (works for Windows RDP with dynamic display)
    sendGuestResize(targetW, targetH);

    // If resolution differs significantly, adapt physical resolution
    const diffW = Math.abs(targetW - dimensions.width);
    const diffH = Math.abs(targetH - dimensions.height);
    if (diffW >= 8 || diffH >= 8) {
      await connectRdp(true, targetW, targetH);
    }
  };

  const handleRemoteResize = () => {
    sendGuestResize();
    setScaleMode("fit");
  };

  const syncClipboardToRemote = async () => {
    if (!sessionRef.current) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const data = new ClipboardData();
        data.addText("text/plain", text);
        await sessionRef.current.onClipboardPaste(data);
      }
    } catch (e) {
      console.warn("Clipboard sync error:", e);
    }
  };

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
      const api = (window as any).api;
      if (api?.rdpLaunchViewer) {
        await api.rdpLaunchViewer({ filePath, config });
      }
    } finally {
      setIsLaunchingExternal(false);
    }
  };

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
        const targetUH = username && host ? `${username}@${host}`.trim() : "";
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

    // Reconnect seamlessly with new password
    void connectRdp(false);
  };

  const cycleScaleMode = () => {
    if (scaleMode === "fit") {
      setScaleMode("stretch");
    } else if (scaleMode === "stretch") {
      setScaleMode("1:1");
    } else {
      setScaleMode("fit");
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
          padding: "4px 10px",
          height: 38,
          minHeight: 38,
          boxSizing: "border-box",
          flexShrink: 0,
          backgroundColor: isDark ? "rgba(22, 27, 34, 0.95)" : "rgba(255, 255, 255, 0.95)",
          borderBottom: isDark ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
          fontSize: 12,
          userSelect: "none",
          zIndex: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              width: 8,
              height: 8,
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
          <span style={{ fontWeight: 600 }}>{title}</span>
          <span style={{ opacity: 0.65, fontSize: 11 }}>
            {username ? `${username}@` : ""}
            {host}:{port} {domain ? `(${domain})` : ""}
          </span>
          {status === "connected" && (
            <span style={{ fontSize: 11, opacity: 0.5 }}>
              [{dimensions.width}×{dimensions.height}]
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {status === "connected" && (
            <>
              <button
                className="btn btn-sm"
                onClick={sendCtrlAltDel}
                title="Отправить комбинацию клавиш Ctrl+Alt+Del"
                style={{ padding: "3px 8px", fontSize: 11 }}
              >
                ⌨️ Ctrl+Alt+Del
              </button>
              
              {/* Segmented scale mode controls */}
              <div
                style={{
                  display: "inline-flex",
                  borderRadius: 4,
                  overflow: "hidden",
                  border: isDark ? "1px solid rgba(255,255,255,0.15)" : "1px solid rgba(0,0,0,0.15)",
                }}
              >
                <button
                  className="btn btn-sm"
                  onClick={handleFitToWindow}
                  title="Вписать: изменить физическое разрешение удалённого экрана под размер текущего окна/сплита (без чёрных полос и искажений)"
                  style={{
                    padding: "2px 7px",
                    fontSize: 11,
                    borderRadius: 0,
                    backgroundColor: scaleMode === "fit" ? (isDark ? "#1f6feb" : "#0969da") : "transparent",
                    color: scaleMode === "fit" ? "#fff" : "inherit",
                  }}
                >
                  {isAdapting ? "🔄 Вписываем..." : "📐 Вписать"}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setScaleMode("stretch")}
                  title="Растянуть холст на 100% ширины и высоты окна"
                  style={{
                    padding: "2px 7px",
                    fontSize: 11,
                    borderRadius: 0,
                    backgroundColor: scaleMode === "stretch" ? (isDark ? "#1f6feb" : "#0969da") : "transparent",
                    color: scaleMode === "stretch" ? "#fff" : "inherit",
                  }}
                >
                  ↔️ Растянуть
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setScaleMode("1:1")}
                  title="Оригинальный размер 1:1"
                  style={{
                    padding: "2px 7px",
                    fontSize: 11,
                    borderRadius: 0,
                    backgroundColor: scaleMode === "1:1" ? (isDark ? "#1f6feb" : "#0969da") : "transparent",
                    color: scaleMode === "1:1" ? "#fff" : "inherit",
                  }}
                >
                  🔍 1:1
                </button>
              </div>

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
                  backgroundColor: !activePasswordRef.current ? (isDark ? "rgba(210, 153, 34, 0.2)" : "rgba(154, 103, 0, 0.15)") : "transparent",
                  color: !activePasswordRef.current ? (isDark ? "#e3b341" : "#9a6700") : "inherit",
                  border: !activePasswordRef.current ? "1px solid #d29922" : (isDark ? "1px solid rgba(255,255,255,0.15)" : "1px solid rgba(0,0,0,0.15)"),
                }}
              >
                🔑 {activePasswordRef.current ? "Пароль" : "Сохранить пароль"}
              </button>
              <button
                className="btn btn-sm"
                onClick={syncClipboardToRemote}
                title="Передать текст из локального буфера обмена в RDP"
                style={{ padding: "3px 8px", fontSize: 11 }}
              >
                📋 Буфер
              </button>
              <button
                className="btn btn-sm"
                onClick={toggleFullscreen}
                title="Полноэкранный режим"
                style={{ padding: "3px 8px", fontSize: 11 }}
              >
                🔲 Экран
              </button>
            </>
          )}

          <button
            className="btn btn-sm"
            onClick={connectRdp}
            title="Переподключить RDP сессию"
            style={{ padding: "3px 8px", fontSize: 11 }}
          >
            🔄
          </button>

          <button
            className="btn btn-sm"
            onClick={handleLaunchExternal}
            disabled={isLaunchingExternal}
            title="Открыть в отдельном нативном клиенте (mstsc на Windows / FreeRDP на Linux)"
            style={{ padding: "3px 8px", fontSize: 11 }}
          >
            ↗️ Внешнее окно
          </button>

          {onSaveToSessions && (
            <button
              className="btn btn-sm"
              onClick={handleSaveHost}
              title="Сохранить подключение в боковую панель хостов"
              style={{ padding: "3px 8px", fontSize: 11 }}
            >
              {savedToast ? "✓ Сохранено" : "💾 Сохранить"}
            </button>
          )}

          {onClosePane && (
            <button
              className="btn btn-sm"
              onClick={onClosePane}
              title="Закрыть панель"
              style={{ padding: "3px 6px", fontSize: 11, marginLeft: 4 }}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Canvas Viewport */}
      <div
        ref={viewportRef}
        style={{
          flex: 1,
          width: "100%",
          minHeight: 0,
          overflow: scaleMode === "1:1" ? "auto" : "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          backgroundColor: "#000",
        }}
        onClick={() => canvasRef.current?.focus()}
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          style={{
            outline: "none",
            display: status === "connected" ? "block" : "none",
            width: canvasCssSize.width,
            height: canvasCssSize.height,
            objectFit: scaleMode === "stretch" ? "fill" : "contain",
            boxShadow: "0 4px 24px rgba(0,0,0,0.6)",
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
              backgroundColor: "rgba(22, 27, 34, 0.95)",
              border: "1px solid rgba(248, 81, 73, 0.4)",
              borderRadius: 8,
              boxShadow: "0 8px 32px rgba(0,0,0,0.8)",
            }}
          >
            <div style={{ fontSize: 32 }}>⚠️</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: "#f85149" }}>
              Не удалось подключиться к RDP
            </div>
            <div
              style={{
                fontSize: 12,
                color: "#c9d1d9",
                backgroundColor: "rgba(0,0,0,0.3)",
                padding: "8px 12px",
                borderRadius: 4,
                fontFamily: "monospace",
                wordBreak: "break-word",
                maxHeight: 120,
                overflowY: "auto",
              }}
            >
              {errorMessage || "Ошибка протокола или отказ сервера"}
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
              <button className="btn" onClick={connectRdp} style={{ padding: "6px 16px" }}>
                🔄 Повторить попытку
              </button>
              <button className="btn" onClick={handleLaunchExternal} style={{ padding: "6px 16px" }}>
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
              backgroundColor: "rgba(22, 27, 34, 0.95)",
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: 8,
            }}
          >
            <div style={{ fontSize: 24 }}>🔌</div>
            <div style={{ fontSize: 14, color: "#c9d1d9" }}>
              Сессия RDP завершена
            </div>
            <button className="btn" onClick={connectRdp} style={{ padding: "6px 16px" }}>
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
