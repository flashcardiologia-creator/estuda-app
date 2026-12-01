"use client";

import { useMemo, useState } from "react";
import { useT } from "@/components/theme/ThemeProvider";
import { PrimaryButton } from "@/components/ui/Primitives";
import { buildPlan, checkinKey, formatDay, formatDayWeek, takeCapacity, takeDays } from "@/lib/schedule";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Pergunta do último dia de um tema do cronograma: "Você terminou de estudar X?".
// Sim: fecha o tema. Não: a pessoa escolhe entre usar dias extras (os da revisão geral) ou remanejar, tirando dias dos temas que ainda faltam
// (sem mexer na revisão geral), e quantos dias a mais quer para o tema.
// block = bloco do tema no plano; days = dias de cada tema; extraDays = dias da revisão geral que ainda restam;
// doneThemes = temas já concluídos (não doam dias). startAsking/onBack: abre direto na escolha dos dias (vindo da lista de vários temas).
export function ScheduleCheckin({ block, again, startAsking = false, onBack, today, plan, order, days, studyDays, volumes, extraDays, doneThemes = [], onYes, onExtra, onShift, onSkip }) {
  const t = useT();
  const [asking, setAsking] = useState(startAsking); // false = pergunta inicial; true = escolhendo como compensar
  const donors = useMemo(
    () => plan.filter((b) => b.kind === "tema" && b.tema !== block.tema && b.start > today && !doneThemes.includes(b.tema)).map((b) => b.tema),
    [plan, block.tema, today, doneThemes]
  );
  const shiftMax = takeCapacity(days, donors);
  const [picked, setPicked] = useState(null);
  const mode = picked || (extraDays > 0 ? "extra" : shiftMax > 0 ? "shift" : null);
  const max = mode === "extra" ? extraDays : mode === "shift" ? shiftMax : 0;
  const [asked, setAsked] = useState(1);
  const n = Math.min(Math.max(1, asked), Math.max(1, max));

  // Como o plano fica com a escolha (para mostrar o novo fim do tema antes de aplicar).
  const preview = useMemo(() => {
    if (!mode || max < 1) return null;
    const grown = { ...days, [block.tema]: (days[block.tema] || 0) + n };
    const nextDays = mode === "extra" ? grown : takeDays(grown, donors, n);
    if (!nextDays) return null;
    const nextPlan = buildPlan({ order, days: nextDays, studyDays, volumes });
    const mine = nextPlan.find((b) => b.tema === block.tema);
    // Temas que perdem dias (só ao remanejar), agrupados pela quantidade: "1 dia: A, B · 2 dias: C".
    const lost = new Map();
    if (mode === "shift") {
      for (const d of donors) {
        const loss = days[d] - nextDays[d];
        if (loss > 0) lost.set(loss, [...(lost.get(loss) || []), d]);
      }
    }
    return { nextDays, end: mine?.end, lost: [...lost].sort((a, b) => a[0] - b[0]) };
  }, [mode, max, n, days, block.tema, donors, order, studyDays, volumes]);

  const box = { background: t.surface, border: `1px solid ${t.primary}`, borderRadius: 16, padding: 14, marginBottom: 12 };
  const lastDay = block.end === today ? "Hoje é o último dia de" : `O último dia de estudo foi ${formatDayWeek(block.end)}:`;

  if (!asking) {
    return (
      <div style={box} role="region" aria-label={`Você terminou ${block.tema}?`}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted }}>
          {again ? `Você tinha dito que ainda não terminou ${block.tema}` : `${lastDay} ${block.tema}`}
        </div>
        <div style={{ fontSize: 17, fontWeight: 800, color: t.text, margin: "4px 0 12px" }}>
          {again ? `Você já terminou de estudar ${block.tema}?` : `Você terminou de estudar ${block.tema}?`}
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}>
            <PrimaryButton full onClick={onYes}>
              Sim
            </PrimaryButton>
          </div>
          <div style={{ flex: 1 }}>
            <PrimaryButton full variant="ghost" onClick={() => setAsking(true)}>
              Não
            </PrimaryButton>
          </div>
        </div>
      </div>
    );
  }

  const options = [
    { id: "extra", title: "Dias extras", sub: `${extraDays} ${extraDays === 1 ? "disponível" : "disponíveis"}`, disabled: extraDays < 1 },
    { id: "shift", title: "Remanejar", sub: `até ${plural(shiftMax, "dia", "dias")} dos outros`, disabled: shiftMax < 1 },
  ];

  return (
    <div style={box} role="region" aria-label={`Mais dias para ${block.tema}`}>
      <div style={{ fontSize: 16, fontWeight: 800, color: t.text, marginBottom: 10 }}>Mais dias para {block.tema}</div>

      <div role="radiogroup" aria-label="De onde vêm os dias" style={{ display: "flex", gap: 8 }}>
        {options.map((o) => {
          const on = mode === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={o.disabled}
              onClick={() => {
                setPicked(o.id);
                setAsked(1);
              }}
              style={{
                flex: 1,
                minWidth: 0,
                textAlign: "center",
                padding: "8px 6px",
                borderRadius: 12,
                fontFamily: "inherit",
                cursor: o.disabled ? "default" : "pointer",
                opacity: o.disabled ? 0.5 : 1,
                border: `1.5px solid ${on ? t.primary : t.border}`,
                background: on ? t.primarySoft : t.surfaceAlt,
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 800, color: on ? t.primary : t.text }}>{o.title}</div>
              <div style={{ fontSize: 11.5, color: t.textMuted }}>{o.sub}</div>
            </button>
          );
        })}
      </div>

      {mode && max >= 1 && (
        <div style={{ marginTop: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
            <label htmlFor="cron-checkin-dias" style={{ fontSize: 13, fontWeight: 700, color: t.text }}>
              Quantos dias a mais?
            </label>
            <span style={{ fontSize: 17, fontWeight: 800, color: t.primary }}>{plural(n, "dia", "dias")}</span>
          </div>
          {max > 1 && (
            <input
              id="cron-checkin-dias"
              type="range"
              min={1}
              max={max}
              step={1}
              value={n}
              onChange={(e) => setAsked(Number(e.target.value))}
              aria-valuetext={plural(n, "dia", "dias")}
              aria-valuemin={1}
              aria-valuemax={max}
              className="cron-range"
              style={{ "--pct": `${((n - 1) / (max - 1)) * 100}%`, "--fill": t.primary, "--track": t.border, "--ring": t.surface, margin: 0 }}
            />
          )}
          {preview && (
            <div style={{ fontSize: 13, color: t.text, marginTop: 4, lineHeight: 1.45 }}>
              {block.tema} termina em <b>{preview.end ? formatDay(preview.end) : "—"}</b>.{" "}
              {mode === "extra" ? `Revisão geral: ${plural(extraDays - n, "dia", "dias")}.` : "Revisão geral não muda."}
            </div>
          )}
          {preview && preview.lost.length > 0 && (
            <div aria-label="Temas que perdem dias" style={{ fontSize: 12, color: t.textMuted, marginTop: 4, lineHeight: 1.45 }}>
              {preview.lost.map(([loss, temas], i) => (
                <span key={loss}>
                  {i > 0 ? " · " : ""}
                  <b style={{ color: t.amber }}>−{plural(loss, "dia", "dias")}</b> em {temas.join(", ")}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {!mode && <div style={{ fontSize: 13, color: t.textMuted, marginTop: 10, lineHeight: 1.45 }}>Não há dias extras nem dias para remanejar.</div>}

      <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        {mode && max >= 1 && preview && (
          <PrimaryButton full onClick={() => (mode === "extra" ? onExtra(n, preview.nextDays) : onShift(n, preview.nextDays))}>
            {mode === "extra" ? `Usar ${plural(n, "dia extra", "dias extras")}` : `Remanejar ${plural(n, "dia", "dias")}`}
          </PrimaryButton>
        )}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div style={{ flex: 1 }}>
            <PrimaryButton full variant="ghost" onClick={onSkip}>
              Ainda não terminei
            </PrimaryButton>
          </div>
          <button
            type="button"
            onClick={() => (startAsking && onBack ? onBack() : setAsking(false))}
            style={{ background: "transparent", border: "none", color: t.textMuted, fontFamily: "inherit", fontSize: 13.5, fontWeight: 700, cursor: "pointer", padding: "10px 12px" }}
          >
            Voltar
          </button>
        </div>
      </div>
    </div>
  );
}

// Vários temas já passaram do último dia sem resposta: uma lista curta, "terminou? sim ou não" para cada um.
// "Sim" fecha o tema; "Não" mantém o plano e a pergunta volta nos próximos dias (ou "Dar mais dias", que abre a escolha dos dias).
// onConfirm recebe [{ block, done }] só dos temas que a pessoa respondeu.
export function ScheduleCheckinList({ blocks, onConfirm, onMoreDays }) {
  const t = useT();
  const [choice, setChoice] = useState({}); // tema → "sim" | "nao"
  const answered = blocks.filter((b) => choice[b.tema]);
  const box = { background: t.surface, border: `1px solid ${t.primary}`, borderRadius: 16, padding: 14, marginBottom: 12 };

  return (
    <div style={box} role="region" aria-label="Você já terminou estes temas?">
      <div style={{ fontSize: 16, fontWeight: 800, color: t.text }}>Você já terminou estes temas?</div>
      <div style={{ fontSize: 12.5, color: t.textMuted, margin: "2px 0 10px" }}>O último dia de estudo deles já passou.</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {blocks.map((b) => {
          const c = choice[b.tema];
          return (
            <div key={checkinKey(b)} style={{ padding: "8px 10px", borderRadius: 12, background: t.surfaceAlt }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: t.text, overflowWrap: "anywhere" }}>{b.tema}</div>
                  <div style={{ fontSize: 11.5, color: t.textMuted }}>terminava em {formatDay(b.end)}</div>
                </div>
                <div role="radiogroup" aria-label={`Terminou ${b.tema}?`} style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  {[
                    ["sim", "Sim"],
                    ["nao", "Não"],
                  ].map(([v, label]) => {
                    const on = c === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setChoice((cur) => ({ ...cur, [b.tema]: v }))}
                        style={{
                          minWidth: 54,
                          minHeight: 40,
                          borderRadius: 10,
                          fontFamily: "inherit",
                          fontSize: 14,
                          fontWeight: 800,
                          cursor: "pointer",
                          border: `1.5px solid ${on ? t.primary : t.border}`,
                          background: on ? t.primarySoft : t.surface,
                          color: on ? t.primary : t.textMuted,
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {c === "nao" && (
                <button
                  type="button"
                  onClick={() => onMoreDays(b)}
                  style={{ background: "transparent", border: "none", color: t.primary, fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, cursor: "pointer", padding: "6px 0 0" }}
                >
                  Dar mais dias a {b.tema}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 12 }}>
        <PrimaryButton full disabled={answered.length === 0} onClick={() => onConfirm(answered.map((b) => ({ block: b, done: choice[b.tema] === "sim" })))}>
          {answered.length > 0 && answered.length < blocks.length ? `Confirmar ${answered.length} de ${blocks.length}` : "Confirmar"}
        </PrimaryButton>
      </div>
    </div>
  );
}
