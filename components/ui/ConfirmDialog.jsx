"use client";

import { useEffect, useRef } from "react";
import { useT } from "@/components/theme/ThemeProvider";
import { PrimaryButton } from "@/components/ui/Primitives";

// Janela de confirmação no meio da tela (mesmo estilo das outras janelas do app). Fecha com "Cancelar", com a tecla Esc ou tocando fora.
// O foco começa em "Cancelar", para uma ação que apaga dados não ser confirmada sem querer.
export function ConfirmDialog({ title, text, confirmLabel, cancelLabel = "Cancelar", danger = false, onConfirm, onCancel }) {
  const t = useT();
  const cancelRef = useRef(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="modal-overlay"
      onClick={(e) => e.target === e.currentTarget && onCancel()}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 20 }}
    >
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text" style={{ background: t.surface, border: `1px solid ${t.border}`, borderRadius: 18, padding: 22, maxWidth: 380, width: "100%" }}>
        <h3 id="confirm-title" style={{ fontSize: 17, color: t.text, margin: "0 0 10px" }}>
          {title}
        </h3>
        <p id="confirm-text" style={{ fontSize: 13.5, color: t.textMuted, lineHeight: 1.55, margin: 0 }}>
          {text}
        </p>
        <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
          <div style={{ flex: 1 }}>
            <button
              ref={cancelRef}
              type="button"
              onClick={onCancel}
              style={{ width: "100%", fontFamily: "inherit", fontWeight: 600, fontSize: 15, padding: "13px 12px", borderRadius: 12, background: "transparent", color: t.text, border: `1.5px solid ${t.border}`, cursor: "pointer" }}
            >
              {cancelLabel}
            </button>
          </div>
          <div style={{ flex: 1 }}>
            <PrimaryButton full color={danger ? t.red : undefined} onClick={onConfirm}>
              {confirmLabel}
            </PrimaryButton>
          </div>
        </div>
      </div>
    </div>
  );
}
