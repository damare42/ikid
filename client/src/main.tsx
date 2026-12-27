import React from "react";
import ReactDOM from "react-dom/client";
import { config as zodConfig } from "zod";
import App from "./App";
import { registerServiceWorker } from "./lib/installable";
import { captureInstallPrompt } from "./lib/installOffer";
import { applyTheme, storedTheme } from "./lib/theme";
import "./index.css";

// zod compiles faster validators with `new Function` when it can, and probes
// for that by trying it. The browser builds' Content-Security-Policy forbids
// eval, so the probe is a policy violation on every load. The plain validators
// give the same answers; a backup file is the biggest thing they ever check.
zodConfig({ jitless: true });

// Before the first render: Chromium offers its install dialog once, early,
// and the app build keeps it for after the first import (lib/installOffer.ts).
captureInstallPrompt();

// The kept theme, before anything renders: the lock screen and the welcome
// screen come before the app shell, and would otherwise always open light.
applyTheme(storedTheme());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

registerServiceWorker();
