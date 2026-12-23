import { createRoot } from "react-dom/client";
import { TrayPanel } from "./components/TrayPanel";
import { resolveDesktopJobsApi } from "./lib/jobs-api";
import "./styles.css";

const rootElement = document.getElementById("root");
const api = resolveDesktopJobsApi();
if (!rootElement || !api) throw new Error("The tray panel could not start.");

createRoot(rootElement).render(<TrayPanel api={api} />);
