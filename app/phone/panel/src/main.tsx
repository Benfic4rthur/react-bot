import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerWorker } from "./push";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element.");
registerWorker().catch(() => undefined);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
