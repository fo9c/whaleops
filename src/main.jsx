import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./styles.css";
import "./video-generation.css";
import "./video-replacement.css";
import "./text-tool.css";
import "./audio-transcription.css";
import "./image-tool.css";
import "./image-decomposer.css";
import "./asset-library.css";
import "./collection-libraries.css";
import "./auth.css";
import "./data-collection.css";
import "./credit-preview.css";
import "./video-workspace.css";
import "./prompt-editor.css";
import "./model-tool-workspace.css";
import "./typography-system.css";
import "./workspace-scrollbars.css";
import "./input-card-heading.css";
import "./layout-system.css";
import "./upload-dropzone-system.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
