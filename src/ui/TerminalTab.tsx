import { useEffect, useMemo, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

type Props = {
  ptyId: string;
  active: boolean;
  visible: boolean;
  writeTargets?: string[];
  /** Increment after a command paste so the active pane grabs focus from the sidebar. */
  focusRequestNonce?: number;
};

export function TerminalTab({ ptyId, active, visible, writeTargets, focusRequestNonce }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const inputBlockUntilRef = useRef<number>(0);
  // writeTargets changes when switching tabs / mux merge without remounting xterm — keep fresh for broadcast.
  const writeTargetsRef = useRef<string[] | undefined>(writeTargets);
  writeTargetsRef.current = writeTargets;

  const theme = useMemo(
    () => ({
      background: "#0f131a",
      foreground: "#e6eaf2",
      cursor: "#e6eaf2",
      cursorAccent: "#0f131a",
      selectionBackground: "rgba(78, 161, 255, 0.25)"
    }),
    []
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
      scrollback: 100000,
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

    const onResize = () => {
      try {
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows) {
          window.api.ptyResize({ id: ptyId, cols: dims.cols, rows: dims.rows });
        }
      } catch {}
    };
    window.addEventListener("resize", onResize);

    termRef.current = term;
    fitRef.current = fit;

    const doFit = () => {
      try {
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows) {
          window.api.ptyResize({ id: ptyId, cols: dims.cols, rows: dims.rows });
        }
      } catch {}
    };

    return () => {
      window.removeEventListener("resize", onResize);
      el.removeEventListener("contextmenu", onContextMenu);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [ptyId, theme]);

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

    // React layout changes (e.g. show/hide settings, SFTP) won't trigger window.resize.
    // Observe actual container size to keep xterm fitted.
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        const dims = fit.proposeDimensions();
        if (dims?.cols && dims?.rows) {
          window.api.ptyResize({ id: ptyId, cols: dims.cols, rows: dims.rows });
        }
      } catch {}
    });
    ro.observe(el);
    return () => ro.disconnect();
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
      className="terminalHost"
      ref={hostRef}
      style={{ display: visible ? "block" : "none" }}
      onMouseDown={() => {
        try {
          termRef.current?.focus();
        } catch {}
      }}
      onTouchStart={() => {
        try {
          termRef.current?.focus();
        } catch {}
      }}
    />
  );
}

