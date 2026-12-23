import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import { App } from "./App";

const params = new URLSearchParams(location.search);
const isPreview =
  location.pathname === "/preview" ||
  location.pathname.startsWith("/preview/") ||
  params.get("preview") === "1";

const root = document.getElementById("root")!;

if (isPreview) {
  void import("./preview/PreviewApp").then(({ PreviewApp }) => {
    createRoot(root).render(
      <StrictMode>
        <PreviewApp />
      </StrictMode>,
    );
  });
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
