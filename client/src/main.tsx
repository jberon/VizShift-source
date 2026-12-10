import { createRoot } from "react-dom/client";
import App from "./App";
// Self-hosted fonts, bundled locally by Vite. On-prem installs may have no
// internet access, so webfonts must never be fetched from a CDN.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);
