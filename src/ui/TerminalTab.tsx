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
  appTheme
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [dropSide, setDropSide] = useState<"top" | "bottom" | "left" | "right" | null>(null);
  const onActivatedRef = useRef(onActivated);
  onActivatedRef.current = onActivated;
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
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

    const sendPaste = (text: string) => {
      if (!text) return;
      // Normalize line endings and use bracketed paste.
      // This prevents editors like nano/vim from treating paste as a stream of keystrokes.
      const normalized = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r");
      const wrapped = `\x1b[200~${normalized}\x1b[201~`;
      const wt = writeTargetsRef.current;
      const targets = (wt && wt.length > 0 ? wt : [ptyId]).filter(Boolean);
      for (const id of targets) window.api.ptyWrite({ id, data: wrapped });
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
    fit.fit();
    term.focus();

    term.onData((data) => {
      if (Date.now() < inputBlockUntilRef.current) return;
      const wt = writeTargetsRef.current;
      const targets = (wt && wt.length > 0 ? wt : [ptyId]).filter(Boolean);
      for (const id of targets) window.api.ptyWrite({ id, data });
    });

    // Windows Terminal-like RMB:
    // - if selection exists => copy selection
    // - else => paste from clipboard
    term.attachCustomKeyEventHandler(() => true);
    const el = hostRef.current;
    const onContextMenu = async (e: MouseEvent) => {
      e.preventDefault();
      const sel = term.getSelection();
      if (sel && sel.length > 0) {
        await navigator.clipboard.writeText(sel);
        term.clearSelection();
      } else {
        const text = await navigator.clipboard.readText();
        if (text) {
          sendPaste(text);
        }
      }
    };
    el.addEventListener("contextmenu", onContextMenu);
    
    // Prevent XTerm from taking middle-click, handle it as paste
    const onMouseDown = async (e: MouseEvent) => {
      if (e.button === 1) { // Middle click
        e.preventDefault();
        e.stopPropagation();
        try {
          const text = await navigator.clipboard.readText();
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
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows) {
          ptyResizeSafe(ptyId, dims.cols, dims.rows);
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
    if (!active && !visible) return;
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    requestAnimationFrame(() => {
      try {
        fit.fit();
        if (active) term.focus();
      } catch {}
    });
  }, [active, visible]);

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
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows) {
          ptyResizeSafe(ptyId, dims.cols, dims.rows);
        }
      } catch {}
    };
    const ro = new ResizeObserver(() => {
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

      <button 
        type="button" 
        className="btn icon"
        style={{ 
          position: "absolute", right: 2, top: 8, zIndex: 10, 
          background: isLight ? "rgba(0,0,0,0.05)" : "rgba(255,255,255,0.05)",
          color: isLight ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.5)",
          backdropFilter: "blur(4px)",
          padding: "2px 6px",
          border: "1px solid " + (isLight ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.1)"),
          borderRadius: 4
        }}
        onClick={(e) => { 
          e.stopPropagation(); 
          if (e.ctrlKey) {
            onCloseGroup?.();
          } else {
            onClosePane?.();
          }
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.stopPropagation();
            onCloseGroup?.();
          }
        }}
        title="Закрыть (Ctrl+Клик или Скроллинг = закрыть всю группу)"
      >
        ×
      </button>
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

