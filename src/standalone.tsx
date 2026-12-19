import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WatermelonGame } from "@/components/WatermelonGame";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root container #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <WatermelonGame />
  </StrictMode>
);
