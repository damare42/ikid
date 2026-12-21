import React from "react";
import ReactDOM from "react-dom/client";
import { config as zodConfig } from "zod";
import App from "./App";
import { registerServiceWorker } from "./lib/installable";
import "./index.css";

// zod compiles faster validators with `new Function` when it can, and probes
// for that by trying it. The browser builds' Content-Security-Policy forbids
// eval, so the probe is a policy violation on every load. The plain validators
// give the same answers; a backup file is the biggest thing they ever check.
zodConfig({ jitless: true });

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

registerServiceWorker();
