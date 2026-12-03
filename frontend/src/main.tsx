import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { SessionProvider } from "./app/SessionProvider";
import { NoticePopup } from "./notify";
import { installPointerDismiss } from "./pointerDismiss";
import { ThemeAccentBridge } from "./theme/ThemeAccentBridge";
import { ThemeProvider } from "./theme/ThemeProvider";
import { ConfirmHost } from "./ui";
import "./styles.css";

installPointerDismiss();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <SessionProvider>
          <ThemeAccentBridge />
          <App />
          <NoticePopup />
          <ConfirmHost />
        </SessionProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);
