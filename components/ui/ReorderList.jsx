"use client";

import { useEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { useT } from "@/components/theme/ThemeProvider";

// Lista em que a pessoa muda a ordem arrastando pela alça (dedo ou mouse). Sem biblioteca: usa eventos de ponteiro na janela
// (a linha se move na tela enquanto a lista é reordenada, então não dá para depender da captura do próprio elemento).
// Perto da borda da tela, a página rola sozinha. A alça também funciona no teclado: seta para cima e para baixo.
// items = ids na ordem atual; onChange recebe a nova ordem; renderRow(id, index) desenha o conteúdo da linha.
// Todas as linhas têm a mesma altura (rowHeight, já com o espaço entre elas).
const EDGE = 90;
const SCROLL_SPEED = 14;

const move = (list, from, to) => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

export function ReorderList({ items, onChange, renderRow, rowHeight = 60, label = "Mover" }) {
  const t = useT();
  const [dragId, setDragId] = useState(null);
  const [offset, setOffset] = useState(0);
  const itemsRef = useRef(items);
  const changeRef = useRef(onChange);
  const drag = useRef(null);
  const handles = useRef({});
  const rafRef = useRef(0);
  // As funções de ouvir o ponteiro mudam a cada desenho da tela: guarda as que foram de fato registradas, para tirar as certas.
  const listeners = useRef(null);

  useEffect(() => {
    itemsRef.current = items;
    changeRef.current = onChange;
  });

  function removeListeners() {
    const l = listeners.current;
    if (l) {
      window.removeEventListener("pointermove", l.onMove);
      window.removeEventListener("pointerup", l.stop);
      window.removeEventListener("pointercancel", l.stop);
    }
    listeners.current = null;
    cancelAnimationFrame(rafRef.current);
  }

  // Desfaz tudo se a lista sair da tela no meio do arrasto.
  useEffect(() => removeListeners, []);

  function update() {
    const d = drag.current;
    if (!d) return;
    const list = itemsRef.current;
    const idx = list.indexOf(d.id);
    if (idx < 0) return;
    const dy = d.lastY - d.startY + (window.scrollY - d.scrollStart);
    const target = Math.min(list.length - 1, Math.max(0, idx + Math.round(dy / rowHeight)));
    if (target !== idx) {
      changeRef.current(move(list, idx, target));
      // a linha segue embaixo do dedo: o ponto de partida anda junto com ela
      d.startY += (target - idx) * rowHeight;
    }
    setOffset(d.lastY - d.startY + (window.scrollY - d.scrollStart));
  }

  function onMove(e) {
    const d = drag.current;
    if (!d) return;
    e.preventDefault();
    d.lastY = e.clientY;
    update();
  }

  function tick() {
    const d = drag.current;
    if (!d) return;
    if (d.lastY < EDGE) window.scrollBy(0, -SCROLL_SPEED);
    else if (d.lastY > window.innerHeight - EDGE) window.scrollBy(0, SCROLL_SPEED);
    update();
    rafRef.current = requestAnimationFrame(tick);
  }

  function stop() {
    removeListeners();
    drag.current = null;
    setDragId(null);
    setOffset(0);
  }

  const start = (e, id) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    drag.current = { id, startY: e.clientY, lastY: e.clientY, scrollStart: window.scrollY };
    setDragId(id);
    setOffset(0);
    removeListeners();
    listeners.current = { onMove, stop };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    rafRef.current = requestAnimationFrame(tick);
  };

  const onKeyDown = (e, id) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const idx = items.indexOf(id);
    const to = e.key === "ArrowUp" ? idx - 1 : idx + 1;
    if (to < 0 || to >= items.length) return;
    onChange(move(items, idx, to));
    // mover a linha no documento tira o foco da alça: devolve o foco logo depois
    requestAnimationFrame(() => handles.current[id]?.focus());
  };

  return (
    <div role="list" style={{ display: "flex", flexDirection: "column" }}>
      {items.map((id, i) => {
        const dragging = id === dragId;
        return (
          <div
            key={id}
            role="listitem"
            style={{
              height: rowHeight,
              boxSizing: "border-box",
              paddingBottom: 8,
              position: "relative",
              zIndex: dragging ? 5 : 0,
              transform: dragging ? `translateY(${offset}px)` : "none",
              transition: dragging ? "none" : undefined,
            }}
          >
            <div
              style={{
                height: "100%",
                display: "flex",
                alignItems: "center",
                gap: 4,
                background: t.surface,
                border: `1px solid ${dragging ? t.primary : t.border}`,
                borderRadius: 14,
                boxShadow: dragging ? "0 8px 22px rgba(0,0,0,0.35)" : "none",
                padding: "0 6px 0 4px",
                userSelect: "none",
                WebkitUserSelect: "none",
              }}
            >
              <button
                type="button"
                ref={(el) => {
                  if (el) handles.current[id] = el;
                  else delete handles.current[id];
                }}
                aria-label={`${label}: ${id}. Arraste, ou use as setas para cima e para baixo.`}
                onPointerDown={(e) => start(e, id)}
                onKeyDown={(e) => onKeyDown(e, id)}
                style={{
                  flexShrink: 0,
                  width: 40,
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "transparent",
                  border: "none",
                  cursor: dragging ? "grabbing" : "grab",
                  color: t.textMuted,
                  touchAction: "none",
                }}
              >
                <GripVertical size={20} />
              </button>
              {renderRow(id, i)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
