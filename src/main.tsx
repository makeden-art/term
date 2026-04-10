import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./ui/App";
import { SessionProvider } from "./ui/SessionContext";
import "./ui/styles.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  // If the renderer crashes before React shows anything, main-process will log console errors.
  window.addEventListener("error", (e) => {
    // Best-effort: show something instead of a blank screen.
    try {
      const msg = String((e as any)?.message || "Unknown error");
      rootEl.textContent = `Renderer error: ${msg}`;
    } catch {}
  });
  window.addEventListener("unhandledrejection", (e) => {
    try {
      const msg = String((e as any)?.reason?.message || (e as any)?.reason || "Unhandled rejection");
      rootEl.textContent = `Renderer error: ${msg}`;
    } catch {}
  });

  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <SessionProvider>
        <App />
      </SessionProvider>
    </React.StrictMode>
  );
}

