import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { DMTERM_SESSION_DRAG_MIME } from "./SessionSidebarTree";

type Props = {
  ptyId: string;
  active: boolean;
  visible: boolean;
  writeTargets?: string[];
  /** Increment after a command paste so the active pane grabs focus from the sidebar. */
  focusRequestNonce?: number;
  /** Split layout: parent tracks which pane is active for commands / focus. */
  onActivated?: () => void;
  ignoreBroadcast?: boolean;
  onToggleIgnoreBroadcast?: () => void;
  onClosePane?: () => void;
  onCloseGroup?: () => void;
  onDropSession?: (sessionId: string, side: "horizontal" | "vertical", insertBefore?: boolean) => void;
  appTheme?: "dark" | "light";
  exited?: boolean;
  onReconnect?: () => void;
};

function ptyResizeSafe(id: string, cols: number, rows: number) {
  void window.api.ptyResize({ id, cols, rows }).catch(() => {});
}

export const TerminalTab = memo(function TerminalTab({
  ptyId,
  active,
  visible,
  writeTargets,
  focusRequestNonce,
  onActivated,
  ignoreBroadcast,
  onToggleIgnoreBroadcast,
  onClosePane,
  onCloseGroup,
  onDropSession,
  appTheme,
  exited,
  onReconnect
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [dropSide, setDropSide] = useState<"top" | "bottom" | "left" | "right" | null>(null);
  const onActivatedRef = useRef(onActivated);
  onActivatedRef.current = onActivated;
  const exitedRef = useRef(Boolean(exited));
  exitedRef.current = Boolean(exited);
  const onReconnectRef = useRef(onReconnect);
  onReconnectRef.current = onReconnect;
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const lastPtySizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const inputBlockUntilRef = useRef<number>(0);
  // writeTargets changes when switching tabs / mux merge without remounting xterm — keep fresh for broadcast.
  const writeTargetsRef = useRef<string[] | undefined>(writeTargets);
  writeTargetsRef.current = writeTargets;

  const isLight = appTheme === "light";
  const theme = useMemo(
    () => isLight ? {
      background: "#f8fafc",
      foreground: "#0f172a",
      cursor: "#0f172a",
      cursorAccent: "#f8fafc",
      selectionBackground: "rgba(147, 161, 161, 0.3)",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#002b36",
      brightRed: "#cb4b16",
      brightGreen: "#586e75",
      brightYellow: "#657b83",
      brightBlue: "#839496",
      brightMagenta: "#6c71c4",
      brightCyan: "#93a1a1",
      brightWhite: "#fdf6e3"
    } : {
      background: "#0f131a",
      foreground: "#e6eaf2",
      cursor: "#e6eaf2",
      cursorAccent: "#0f131a",
      selectionBackground: "rgba(78, 161, 255, 0.25)"
    },
    [isLight]
  );

  useEffect(() => {
    if (!hostRef.current) return;

    const readClipboardText = async (): Promise<string> => {
      try {
        const res = await (window.api as any)?.clipboardReadText?.();
        if (res?.ok && typeof res.text === "string") return res.text;
      } catch {}
      try {
        return await navigator.clipboard.readText();
      } catch {
        return "";
      }
    };

    const writeClipboardText = async (text: string): Promise<void> => {
      try {
        const res = await (window.api as any)?.clipboardWriteText?.(text);
        if (res?.ok) return;
      } catch {}
      try {
        await navigator.clipboard.writeText(text);
      } catch {}
    };

    const sendPaste = (text: string) => {
      if (!text) return;
      // Use xterm.js built-in paste() so bracketed paste (\x1b[200~...\x1b[201~)
      // is ONLY used when the remote app enabled it (e.g. bash/nano/vim),
      // and NEVER injects extra escape characters into sudo/passwd/raw prompts!
      term.focus();
      term.paste(text);
    };

    const term = new Terminal({
      fontFamily:
        "Cascadia Mono, JetBrains Mono, Menlo, Consolas, 'Liberation Mono', monospace",
      fontSize: 13,
      theme,
      // 100k строк на каждую вкладку сильно тормозят создание xterm и главный поток UI.
      scrollback: 25000,
      scrollOnEraseInDisplay: true,
      cursorBlink: true
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    const hideHorizontalScroll = () => {
      hostRef.current?.querySelectorAll<HTMLElement>('.xterm, .xterm-viewport, .xterm-screen, .xterm-scroll-area').forEach((el) => {
        el.style.overflowX = 'hidden';
      });
    };
    hideHorizontalScroll();
    fit.fit();
    hideHorizontalScroll();
    term.focus();

    term.onData((data) => {
      if (exitedRef.current) return;
      if (Date.now() < inputBlockUntilRef.current) return;
      const wt = writeTargetsRef.current;
      const targets = (wt && wt.length > 0 ? wt : [ptyId]).filter(Boolean);
      for (const id of targets) window.api.ptyWrite({ id, data });
    });

    // Windows Terminal-like RMB:
    // - if selection exists => copy selection
    // - else => paste from clipboard
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && exitedRef.current && onReconnectRef.current) {
        const isCtrlR = (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyR" || e.key.toLowerCase() === "r");
        const isPlainReconnectKey = !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "KeyR" || e.key.toLowerCase() === "r" || e.key === "Enter");
        if (isCtrlR || isPlainReconnectKey) {
          e.preventDefault();
          e.stopPropagation();
          onReconnectRef.current();
          return false;
        }
      }
      return true;
    });
    const el = hostRef.current;
    const onContextMenu = async (e: MouseEvent) => {
      e.preventDefault();
      try {
        const sel = term.getSelection();
        if (sel && sel.length > 0) {
          await writeClipboardText(sel);
          term.clearSelection();
        } else {
          const text = await readClipboardText();
          if (text) {
            sendPaste(text);
          }
        }
      } catch {}
    };
    el.addEventListener("contextmenu", onContextMenu);
    
    // Prevent XTerm from taking middle-click, handle it as paste
    const onMouseDown = async (e: MouseEvent) => {
      if (e.button === 1) { // Middle click
        e.preventDefault();
        e.stopPropagation();
        try {
          const text = await readClipboardText();
          if (text) sendPaste(text);
        } catch {}
      }
    };
    el.addEventListener("mousedown", onMouseDown, true);

    /** Свернутие сайдбара/SFTP даёт десятки ResizeObserver за кадр — дебаунс снимает лаг ввода в xterm. */
    const RESIZE_DEBOUNCE_MS = 72;
    let resizeTimer: number | null = null;
    const applyFit = () => {
      try {
        const container = hostRef.current;
        if (!container || container.offsetParent === null || container.clientWidth < 40 || container.clientHeight < 30) {
          return;
        }
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows && dims.cols >= 15 && dims.rows >= 4) {
          const prev = lastPtySizeRef.current;
          if (!prev || prev.cols !== dims.cols || prev.rows !== dims.rows) {
            lastPtySizeRef.current = { cols: dims.cols, rows: dims.rows };
            ptyResizeSafe(ptyId, dims.cols, dims.rows);
          }
        }
      } catch {}
    };
    const scheduleResize = () => {
      if (resizeTimer != null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        applyFit();
      }, RESIZE_DEBOUNCE_MS);
    };
    const onResize = () => scheduleResize();
    window.addEventListener("resize", onResize);

    termRef.current = term;
    fitRef.current = fit;

    return () => {
      if (resizeTimer != null) window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      el.removeEventListener("contextmenu", onContextMenu);
      el.removeEventListener("mousedown", onMouseDown, true);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [ptyId]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme;
    }
  }, [theme]);

  useEffect(() => {
    const unsub = window.api.onSshAutoPassword(({ ptyId: id }) => {
      if (id !== ptyId) return;
      // Prevent user from typing their password into the shell right after auto-fill.
      inputBlockUntilRef.current = Date.now() + 1200;
    });
    return () => unsub();
  }, [ptyId]);

  useEffect(() => {
    if (!visible) return;
    const term = termRef.current;
    const fit = fitRef.current;
    const el = hostRef.current;
    if (!term || !fit || !el) return;
    requestAnimationFrame(() => {
      try {
        if (el.offsetParent !== null && el.clientWidth >= 40 && el.clientHeight >= 30) {
          fit.fit();
          const dims = fit.proposeDimensions();
          if (dims?.cols && dims?.rows && dims.cols >= 15 && dims.rows >= 4) {
            const prev = lastPtySizeRef.current;
            if (!prev || prev.cols !== dims.cols || prev.rows !== dims.rows) {
              lastPtySizeRef.current = { cols: dims.cols, rows: dims.rows };
              ptyResizeSafe(ptyId, dims.cols, dims.rows);
            }
          }
        }
        if (active) term.focus();
      } catch {}
    });
  }, [active, visible, ptyId]);

  useEffect(() => {
    if (!focusRequestNonce) return;
    if (!active || !visible) return;
    const term = termRef.current;
    if (!term) return;
    requestAnimationFrame(() => {
      try {
        term.focus();
      } catch {
        /* ignore */
      }
    });
  }, [focusRequestNonce, active, visible]);

  useEffect(() => {
    const el = hostRef.current;
    const fit = fitRef.current;
    if (!el || !fit) return;

    const RESIZE_DEBOUNCE_MS = 72;
    let t: number | null = null;
    const apply = () => {
      try {
        if (el.offsetParent === null || el.clientWidth < 40 || el.clientHeight < 30) return;
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows && dims.cols >= 15 && dims.rows >= 4) {
          const prev = lastPtySizeRef.current;
          if (!prev || prev.cols !== dims.cols || prev.rows !== dims.rows) {
            lastPtySizeRef.current = { cols: dims.cols, rows: dims.rows };
            ptyResizeSafe(ptyId, dims.cols, dims.rows);
          }
        }
      } catch {}
    };
    const ro = new ResizeObserver(() => {
      if (el.offsetParent === null || el.clientWidth < 40 || el.clientHeight < 30) {
        if (t != null) {
          window.clearTimeout(t);
          t = null;
        }
        return;
      }
      if (t != null) window.clearTimeout(t);
      t = window.setTimeout(() => {
        t = null;
        apply();
      }, RESIZE_DEBOUNCE_MS);
    });
    ro.observe(el);
    return () => {
      if (t != null) window.clearTimeout(t);
      ro.disconnect();
    };
  }, [ptyId]);

  // xterm кладёт фокус во вложенное поле — focusin всплывает; без этого «Команды» видят старый split PTY.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const onFocusIn = () => {
      try {
        onActivatedRef.current?.();
      } catch {}
    };
    el.addEventListener("focusin", onFocusIn);
    return () => el.removeEventListener("focusin", onFocusIn);
  }, [ptyId]);

  useEffect(() => {
    const unsub = window.api.onPtyData(({ id, data }) => {
      if (id !== ptyId) return;
      termRef.current?.write(data);
    });
    return () => unsub();
  }, [ptyId]);

  const prevExitedRef = useRef(false);
  useEffect(() => {
    if (exited && !prevExitedRef.current) {
      termRef.current?.write(
        "\r\n\x1b[33m──────────────────────────────────────────────────────────\x1b[0m\r\n" +
        "\x1b[1;31m[Соединение SSH прервано]\x1b[0m\r\n" +
        "\x1b[36mНажмите \x1b[1mCtrl+R\x1b[0;36m, \x1b[1mR\x1b[0;36m или \x1b[1mEnter\x1b[0;36m для переподключения...\x1b[0m\r\n"
      );
    }
    prevExitedRef.current = Boolean(exited);
  }, [exited, ptyId]);

  return (
    <div
      ref={wrapperRef}
      className="terminalPaneWrapper"
      style={{ position: "relative", width: "100%", height: "100%", display: visible ? "block" : "none", background: theme.background }}
      onDragOver={(e) => {
        if (!onDropSession) return;
        if (!e.dataTransfer.types.includes(DMTERM_SESSION_DRAG_MIME) && !e.dataTransfer.types.includes("text/plain")) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (!wrapperRef.current) return;
        const rect = wrapperRef.current.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
        if (relY < 0.25) {
          setDropSide("top");
        } else if (relY > 0.75) {
          setDropSide("bottom");
        } else if (relX < 0.25) {
          setDropSide("left");
        } else if (relX > 0.75) {
          setDropSide("right");
        } else {
          setDropSide(relX > 0.5 ? "right" : "bottom");
        }
      }}
      onDragLeave={(e) => {
        e.stopPropagation();
        setDropSide(null);
      }}
      onDrop={(e) => {
        if (!onDropSession) return;
        e.preventDefault();
        e.stopPropagation();
        const currentSide = dropSide || "right";
        setDropSide(null);
        let rawSessionId = e.dataTransfer.getData(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.getData("text/plain");
        if (rawSessionId) {
          let sessionId = rawSessionId.trim();
          try {
            const parsed = JSON.parse(rawSessionId);
            if (Array.isArray(parsed) && parsed.length > 0) {
              sessionId = String(parsed[0]);
            } else if (typeof parsed === "string") {
              sessionId = parsed;
            }
          } catch {}
          if (sessionId) {
            const side = (currentSide === "top" || currentSide === "bottom") ? "vertical" : "horizontal";
            const insertBefore = currentSide === "top" || currentSide === "left";
            onDropSession(sessionId, side, insertBefore);
          }
        }
      }}
    >
      {dropSide && (
        <div
          style={{
            position: "absolute",
            zIndex: 30,
            pointerEvents: "none",
            top: dropSide === "bottom" ? "50%" : 0,
            left: dropSide === "right" ? "50%" : 0,
            width: (dropSide === "left" || dropSide === "right") ? "50%" : "100%",
            height: (dropSide === "top" || dropSide === "bottom") ? "50%" : "100%",
            background: "rgba(78, 161, 255, 0.2)",
            border: "2px dashed #4ea1ff",
            borderRadius: 6,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#4ea1ff",
            fontWeight: "bold",
            fontSize: 14,
            backdropFilter: "blur(2px)"
          }}
        >
          {dropSide === "bottom"
            ? "Разделить снизу"
            : dropSide === "top"
            ? "Разделить сверху"
            : dropSide === "left"
            ? "Разделить слева"
            : "Разделить справа"}
        </div>
      )}

      {onClosePane ? (
        <button 
          type="button" 
          className="paneCloseBtn"
          onClick={(e) => { 
            e.stopPropagation(); 
            if (e.ctrlKey) {
              onCloseGroup?.();
            } else {
              onClosePane();
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.stopPropagation();
              onCloseGroup?.();
            }
          }}
          title="Закрыть панель (Ctrl+Клик = закрыть группу)"
        >
          ×
        </button>
      ) : null}
      {exited && onReconnect ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onReconnect();
          }}
          title="Переподключиться к SSH-сессии (Ctrl+R, R или Enter)"
          style={{
            position: "absolute",
            right: 14,
            bottom: 14,
            zIndex: 12,
            padding: "6px 12px",
            borderRadius: 6,
            border: "1px solid rgba(56, 189, 248, 0.45)",
            background: appTheme === "light" ? "rgba(255, 255, 255, 0.94)" : "rgba(15, 23, 42, 0.9)",
            color: appTheme === "light" ? "#0369a1" : "#38bdf8",
            fontSize: 12,
            fontWeight: 600,
            cursor: "pointer",
            boxShadow: "0 4px 12px rgba(0,0,0,0.28)",
            display: "flex",
            alignItems: "center",
            gap: 6
          }}
        >
          <span>↻</span>
          <span>Переподключиться (Ctrl+R)</span>
        </button>
      ) : null}
      <div
        className="terminalHost"
        ref={hostRef}
        style={{ width: "100%", height: "100%" }}
      onMouseDown={() => {
        try {
          onActivatedRef.current?.();
          termRef.current?.focus();
        } catch {}
      }}
      onTouchStart={() => {
        try {
          onActivatedRef.current?.();
          termRef.current?.focus();
        } catch {}
      }}
      />
    </div>
  );
});

