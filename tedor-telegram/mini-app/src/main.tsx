import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { loadTelegram } from "./api/telegram";
import "./index.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("#root is missing from index.html");
}

// Inside Telegram the SDK has to be ready first: it holds the signed identity
// every request is sent with. In a browser this resolves at once.
void loadTelegram().then(() => {
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
