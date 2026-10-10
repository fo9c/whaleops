import React from "react";
import { createRoot } from "react-dom/client";
import { DataCollection } from "../../src/DataCollection.jsx";
import "../../src/styles.css";
import "../../src/video-generation.css";
import "../../src/video-replacement.css";
import "../../src/data-collection.css";
import "../../src/credit-preview.css";
import "../../src/video-workspace.css";
import "../../src/typography-system.css";
import "../../src/workspace-scrollbars.css";
import "../../src/input-card-heading.css";
import "../../src/layout-system.css";
import "../../src/upload-dropzone-system.css";

createRoot(document.getElementById("root")).render(<div className="app-shell"><main className="main-shell data-collection-main">
  <DataCollection mode="breakdown" currentUser={{ id: "isolated", name: "隔离验收", role: "admin" }} entryVersion={0} notify={() => {}}/>
</main></div>);
