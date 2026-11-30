"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";
import { useT } from "@/components/theme/ThemeProvider";
import { PrimaryButton, ScreenHeader } from "@/components/ui/Primitives";
import { ReorderList } from "@/components/ui/ReorderList";
import { fetchFlashcardMeta } from "@/lib/data/flashcards";
import { getFullStats } from "@/lib/data/stats";
import { todayStr } from "@/lib/util";
import {
  DEFAULT_KNOWLEDGE,
  DEFAULT_WEEKDAYS,
  MIN_DAYS_PER_THEME,
  WEEKDAYS,
  addDaysStr,
  autoDays,
  buildPlan,
  clearSchedule,
  diffDays,
  formatDay,
  formatDayWeek,
  isDateStr,
  knowledgeLabel,
  listStudyDays,
  loadSchedule,
  reconcileOrder,
  recommendOrder,
  saveSchedule,
  suggestKnowledge,
} from "@/lib/schedule";

// Cronograma anual (protótipo, só para a conta administradora; ver ADMIN_DASHBOARD_EMAILS em lib/access.js).
// Cinco passos: 1) conhecimento prévio de cada tema, 2) prazo (data da prova) e dias da semana de estudo, 3) ordem dos
// temas (sugerida, e a pessoa arrasta para mudar), 4) duração de cada tema (proporcional ao conteúdo e ao conhecimento,
// com ajuste manual) e 5) o cronograma pronto. Por enquanto o resultado fica guardado só neste aparelho (lib/schedule.js).
const STEPS = ["Conhecimento", "Prazo", "Ordem", "Duração", "Cronograma"];
const ROW_HEIGHT = 60;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const weekdaysText = (weekdays) => {
  if (weekdays.length === 7) return "todos os dias";
  const sorted = WEEKDAYS.filter((d) => weekdays.includes(d.value));
  const key = sorted.map((d) => d.value).join("");
  if (key === "12345") return "seg a sex";
  if (key === "123456") return "seg a sáb";
  return sorted.map((d) => d.short.toLowerCase()).join(", ");
};

export function ScheduleScreen({ supabase, userId, allQuestions, onBack }) {
  const t = useT();
  const dark = t.name === "dark";
  const [today] = useState(() => todayStr());
  const [saved] = useState(() => loadSchedule(userId));

  const [step, setStep] = useState(saved?.done ? 4 : 0);
  const [knowledge, setKnowledge] = useState(saved?.knowledge || {});
  const [examDate, setExamDate] = useState(isDateStr(saved?.examDate) ? saved.examDate : "");
  const [weekdays, setWeekdays] = useState(Array.isArray(saved?.weekdays) && saved.weekdays.length ? saved.weekdays : DEFAULT_WEEKDAYS);
  const [customOrder, setCustomOrder] = useState(Array.isArray(saved?.order) ? saved.order : null); // null = a ordem sugerida
  const [daysEdit, setDaysEdit] = useState(saved?.daysEdit || null); // null = distribuição automática
  const [startDate, setStartDate] = useState(isDateStr(saved?.startDate) ? saved.startDate : today);
  const [flashCounts, setFlashCounts] = useState(null); // null = ainda carregando
  const [suggestMsg, setSuggestMsg] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [savedOk, setSavedOk] = useState(null);

  // Conteúdo de cada tema: questões (já na memória) e flashcards (só id e tema, bem leve).
  useEffect(() => {
    let alive = true;
    fetchFlashcardMeta(supabase)
      .then((meta) => {
        if (!alive) return;
        const c = {};
        for (const f of meta) if (f.tema) c[f.tema] = (c[f.tema] || 0) + 1;
        setFlashCounts(c);
      })
      .catch(() => alive && setFlashCounts({}));
    return () => {
      alive = false;
    };
  }, [supabase]);

  const questionCounts = useMemo(() => {
    const c = {};
    for (const q of allQuestions) if (q.tema) c[q.tema] = (c[q.tema] || 0) + 1;
    return c;
  }, [allQuestions]);

  const themes = useMemo(() => {
    const names = new Set([...Object.keys(questionCounts), ...Object.keys(flashCounts || {})]);
    return [...names].filter((n) => (questionCounts[n] || 0) + (flashCounts?.[n] || 0) > 0).sort((a, b) => a.localeCompare(b));
  }, [questionCounts, flashCounts]);

  const volumes = useMemo(
    () => Object.fromEntries(themes.map((n) => [n, { questions: questionCounts[n] || 0, flashcards: flashCounts?.[n] || 0 }])),
    [themes, questionCounts, flashCounts]
  );
  const kn = useMemo(() => Object.fromEntries(themes.map((n) => [n, knowledge[n] ?? DEFAULT_KNOWLEDGE])), [themes, knowledge]);
  // Uma cor por tema, fixa (não muda quando a ordem muda).
  const colorOf = useMemo(
    () => Object.fromEntries(themes.map((n, i) => [n, `hsl(${(Math.round((i * 360) / Math.max(themes.length, 1)) + 255) % 360} ${dark ? 62 : 58}% ${dark ? 63 : 46}%)`])),
    [themes, dark]
  );

  const studyDays = useMemo(() => listStudyDays(startDate, examDate, weekdays), [startDate, examDate, weekdays]);
  const totalDays = studyDays.length;
  const recommended = useMemo(() => recommendOrder(themes, volumes, kn), [themes, volumes, kn]);
  const order = useMemo(() => (customOrder ? reconcileOrder(customOrder, themes) : recommended), [customOrder, recommended, themes]);
  const auto = useMemo(() => autoDays(themes, volumes, kn, totalDays), [themes, volumes, kn, totalDays]);
  // Ajuste manual vale enquanto couber nos dias disponíveis; o que não for usado vira a revisão geral do fim.
  const days = useMemo(() => {
    if (!daysEdit) return auto;
    const merged = Object.fromEntries(themes.map((n) => [n, daysEdit[n] ?? auto[n]]));
    return Object.values(merged).reduce((a, b) => a + b, 0) <= totalDays ? merged : auto;
  }, [daysEdit, auto, themes, totalDays]);
  const used = themes.reduce((sum, n) => sum + (days[n] || 0), 0);
  const pool = totalDays - used;
  const plan = useMemo(() => buildPlan({ order, days, studyDays, volumes }), [order, days, studyDays, volumes]);

  const daysToExam = isDateStr(examDate) ? diffDays(today, examDate) : null;
  const examOk = daysToExam !== null && daysToExam > 0;
  const canNext = step === 0 ? themes.length > 0 : step === 1 ? examOk && weekdays.length > 0 && totalDays > 0 : true;

  const setK = (name, v) => {
    setKnowledge((k) => ({ ...k, [name]: v }));
    setDaysEdit(null);
  };
  const toggleWeekday = (v) => {
    setWeekdays((w) => (w.includes(v) ? w.filter((x) => x !== v) : [...w, v]));
    setDaysEdit(null);
  };
  const bump = (name, delta) => {
    if (delta > 0 && pool <= 0) return;
    if (delta < 0 && (days[name] || 0) <= 1) return;
    setDaysEdit({ ...days, [name]: (days[name] || 0) + delta });
  };

  const suggest = async () => {
    setSuggesting(true);
    setSuggestMsg("");
    try {
      const byId = Object.fromEntries(allQuestions.map((q) => [q.id, q]));
      const stats = await getFullStats(supabase, userId, byId, () => fetchFlashcardMeta(supabase));
      const found = suggestKnowledge(stats.temaQuestionStats);
      const names = Object.keys(found).filter((n) => themes.includes(n));
      if (!names.length) {
        setSuggestMsg("Ainda não há respostas suficientes: é preciso ter respondido ao menos 5 questões diferentes de um tema.");
      } else {
        setKnowledge((k) => ({ ...k, ...Object.fromEntries(names.map((n) => [n, found[n]])) }));
        setDaysEdit(null);
        setSuggestMsg(`${plural(names.length, "tema preenchido", "temas preenchidos")} com o seu percentual de acerto. Os outros ficaram como estavam; ajuste à vontade.`);
      }
    } catch {
      setSuggestMsg("Não foi possível ler o seu desempenho agora. Tente de novo.");
    } finally {
      setSuggesting(false);
    }
  };

  const finish = () => {
    const ok = saveSchedule(userId, {
      version: 1,
      done: true,
      knowledge: kn,
      examDate,
      weekdays,
      order: customOrder, // null = a sugerida
      daysEdit: daysEdit ? days : null,
      startDate,
      savedAt: new Date().toISOString(),
    });
    setSavedOk(ok);
    setStep(4);
  };

  const restart = () => {
    clearSchedule(userId);
    setKnowledge({});
    setExamDate("");
    setWeekdays(DEFAULT_WEEKDAYS);
    setCustomOrder(null);
    setDaysEdit(null);
    setStartDate(today);
    setSavedOk(null);
    setSuggestMsg("");
    setStep(0);
  };

  const edit = () => {
    setStartDate(today); // editar refaz o cronograma a partir de hoje
    setStep(0);
  };

  const card = { background: t.surface, border: `1px solid ${t.border}`, borderRadius: 16, padding: 16 };
  const h2 = { fontSize: 18, fontWeight: 700, color: t.text, margin: "0 0 6px" };
  const sub = { fontSize: 13.5, color: t.textMuted, lineHeight: 1.5, margin: "0 0 14px" };

  /* ---- Passos ---- */
  const renderKnowledge = () => (
    <>
      <h2 style={h2}>O quanto você já sabe de cada tema?</h2>
      <p style={sub}>
        Mova a barra de cada tema. Quanto menos você sabe, mais tempo o tema recebe no cronograma. Não precisa ser exato: dá para ajustar depois.
      </p>
      <div style={{ ...card, marginBottom: 14, display: "flex", flexDirection: "column", gap: 8 }}>
        <PrimaryButton full variant="ghost" onClick={suggest} disabled={suggesting || !themes.length}>
          <Sparkles size={16} style={{ marginRight: 8, flexShrink: 0 }} />
          {suggesting ? "Lendo o seu desempenho…" : "Sugerir pelo meu desempenho"}
        </PrimaryButton>
        {suggestMsg && <div style={{ fontSize: 12.5, color: t.textMuted, lineHeight: 1.45 }}>{suggestMsg}</div>}
      </div>
      {!themes.length && <div style={{ ...card, color: t.textMuted, fontSize: 13.5 }}>Carregando os temas…</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {themes.map((n) => {
          const v = kn[n];
          return (
            <div key={n} style={{ ...card, padding: "12px 16px 8px" }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: t.text, minWidth: 0, overflowWrap: "anywhere" }}>{n}</div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: t.primary, whiteSpace: "nowrap" }}>{knowledgeLabel(v)}</div>
              </div>
              <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>
                {plural(volumes[n].questions, "questão", "questões")} · {plural(volumes[n].flashcards, "flashcard", "flashcards")}
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={v}
                onChange={(e) => setK(n, Number(e.target.value))}
                aria-label={`Conhecimento prévio em ${n}`}
                aria-valuetext={`${knowledgeLabel(v)}, ${v}%`}
                className="cron-range"
                style={{ "--pct": `${v}%`, "--fill": t.primary, "--track": t.border, "--ring": t.surface }}
              />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: t.textMuted, marginTop: -2, paddingBottom: 2 }}>
                <span>Nunca estudei</span>
                <span>Domino</span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );

  const tomorrow = addDaysStr(today, 1);
  const renderDates = () => (
    <>
      <h2 style={h2}>Prazo e dias de estudo</h2>
      <p style={sub}>O cronograma vai de hoje até o dia anterior à prova, só nos dias da semana que você escolher.</p>
      <div style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 4 }}>HOJE</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: t.text }}>{formatDayWeek(today)}</div>
        </div>
        <div>
          <label htmlFor="cron-prova" style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 6 }}>
            DATA DA PROVA
          </label>
          <input
            id="cron-prova"
            type="date"
            min={tomorrow}
            value={examDate}
            onChange={(e) => {
              setExamDate(e.target.value);
              setDaysEdit(null);
            }}
            style={{
              width: "100%",
              boxSizing: "border-box",
              padding: "12px 14px",
              borderRadius: 12,
              border: `1px solid ${t.border}`,
              background: t.surfaceAlt,
              color: t.text,
              fontSize: 16,
              fontFamily: "inherit",
              colorScheme: dark ? "dark" : "light",
            }}
          />
          {examDate && !examOk && (
            <div style={{ fontSize: 12.5, color: t.red, marginTop: 6 }}>Escolha uma data depois de hoje.</div>
          )}
        </div>
        {examOk && (
          <div style={{ fontSize: 14, color: t.text, lineHeight: 1.5 }}>
            Faltam <b>{plural(daysToExam, "dia", "dias")}</b> até a prova ({plural(Math.floor(daysToExam / 7), "semana", "semanas")}
            {daysToExam % 7 ? ` e ${plural(daysToExam % 7, "dia", "dias")}` : ""}).
          </div>
        )}
      </div>

      <div style={{ ...card, marginTop: 12 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 8 }}>DIAS DA SEMANA QUE VOCÊ VAI ESTUDAR</div>
        <div role="group" aria-label="Dias da semana" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
          {WEEKDAYS.map((d) => {
            const on = weekdays.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                aria-pressed={on}
                onClick={() => toggleWeekday(d.value)}
                style={{
                  padding: "11px 0",
                  borderRadius: 12,
                  fontSize: 13,
                  fontWeight: 700,
                  fontFamily: "inherit",
                  cursor: "pointer",
                  border: `1.5px solid ${on ? t.primary : t.border}`,
                  background: on ? t.primarySoft : t.surfaceAlt,
                  color: on ? t.primary : t.textMuted,
                }}
              >
                {d.short}
              </button>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {[
            ["Todos os dias", [0, 1, 2, 3, 4, 5, 6]],
            ["Seg a sex", [1, 2, 3, 4, 5]],
            ["Seg a sáb", [1, 2, 3, 4, 5, 6]],
          ].map(([label, set]) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setWeekdays(set);
                setDaysEdit(null);
              }}
              style={{ fontSize: 12.5, fontWeight: 600, fontFamily: "inherit", padding: "6px 12px", borderRadius: 999, border: `1px solid ${t.border}`, background: "transparent", color: t.textMuted, cursor: "pointer" }}
            >
              {label}
            </button>
          ))}
        </div>
        {!weekdays.length && <div style={{ fontSize: 12.5, color: t.red, marginTop: 8 }}>Escolha ao menos um dia da semana.</div>}
      </div>

      {examOk && weekdays.length > 0 && (
        <div style={{ ...card, marginTop: 12, background: t.primarySoft, borderColor: t.primary }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: t.text }}>{plural(totalDays, "dia de estudo", "dias de estudo")}</div>
          <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>
            {plural(weekdays.length, "dia", "dias")} por semana ({weekdaysText(weekdays)})
          </div>
          {totalDays > 0 && totalDays < themes.length * MIN_DAYS_PER_THEME && (
            <div style={{ display: "flex", gap: 8, marginTop: 10, fontSize: 12.5, color: t.amber, lineHeight: 1.45 }}>
              <TriangleAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Poucos dias para {themes.length} temas: alguns ficam com 1 dia ou menos. Estudar mais dias por semana ou deixar a prova mais longe ajuda.
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );

  const knownOrder = order.length ? order : recommended;
  const renderOrder = () => (
    <>
      <h2 style={h2}>Em que ordem estudar os temas?</h2>
      <p style={sub}>
        Sugerimos começar pelos temas com mais conteúdo e menos conhecimento. Para mudar, segure a alça (⋮⋮) e arraste o tema para outra posição.
      </p>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, color: t.textMuted }}>{customOrder ? "Ordem personalizada" : "Ordem sugerida"}</div>
        {customOrder && (
          <button
            type="button"
            onClick={() => setCustomOrder(null)}
            style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 700, fontFamily: "inherit", color: t.primary, background: "transparent", border: "none", cursor: "pointer", padding: 4 }}
          >
            <RotateCcw size={13} /> Voltar à sugestão
          </button>
        )}
      </div>
      <ReorderList
        items={knownOrder}
        onChange={setCustomOrder}
        rowHeight={ROW_HEIGHT}
        label="Mover o tema"
        renderRow={(n, i) => (
          <>
            <span style={{ width: 22, textAlign: "center", fontSize: 12.5, fontWeight: 800, color: t.textMuted, flexShrink: 0 }}>{i + 1}</span>
            <span style={{ width: 10, height: 10, borderRadius: 999, background: colorOf[n], flexShrink: 0, margin: "0 8px 0 2px" }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 700, color: t.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n}</span>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: t.textMuted, whiteSpace: "nowrap", padding: "0 6px" }}>{knowledgeLabel(kn[n])}</span>
          </>
        )}
      />
    </>
  );

  const maxDays = Math.max(1, ...themes.map((n) => days[n] || 0));
  const renderDuration = () => (
    <>
      <h2 style={h2}>Quanto tempo para cada tema?</h2>
      <p style={sub}>
        Dividimos os {plural(totalDays, "dia de estudo", "dias de estudo")} em proporção ao conteúdo de cada tema (questões e flashcards) e ao que você disse saber. Use − e + para ajustar: os dias que sobrarem viram a revisão geral, no fim.
      </p>
      <div style={{ ...card, marginBottom: 12 }}>
        <div style={{ display: "flex", height: 14, borderRadius: 999, overflow: "hidden", background: t.surfaceAlt }} aria-hidden="true">
          {order.map((n) => (days[n] ? <div key={n} style={{ flex: days[n], background: colorOf[n], minWidth: 2 }} /> : null))}
          {pool > 0 && <div style={{ flex: pool, background: t.border }} />}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 10, fontSize: 13, color: t.textMuted }}>
          <span>
            Temas: <b style={{ color: t.text }}>{plural(used, "dia", "dias")}</b>
          </span>
          <span>
            Revisão geral: <b style={{ color: t.text }}>{plural(pool, "dia", "dias")}</b>
          </span>
        </div>
        {daysEdit && (
          <button
            type="button"
            onClick={() => setDaysEdit(null)}
            style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 8, fontSize: 12.5, fontWeight: 700, fontFamily: "inherit", color: t.primary, background: "transparent", border: "none", cursor: "pointer", padding: 0 }}
          >
            <RotateCcw size={13} /> Redistribuir automaticamente
          </button>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {order.map((n, i) => {
          const d = days[n] || 0;
          return (
            <div key={n} style={{ ...card, padding: "10px 12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 10, height: 10, borderRadius: 999, background: colorOf[n], flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: t.text, overflowWrap: "anywhere" }}>
                    <span style={{ color: t.textMuted, fontWeight: 800 }}>{i + 1}. </span>
                    {n}
                  </div>
                  <div style={{ fontSize: 11.5, color: t.textMuted }}>
                    {plural(volumes[n].questions, "questão", "questões")} · {plural(volumes[n].flashcards, "flashcard", "flashcards")}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <StepButton label={`Menos um dia em ${n}`} disabled={d <= 1} onClick={() => bump(n, -1)}>
                    <Minus size={16} />
                  </StepButton>
                  <div style={{ minWidth: 46, textAlign: "center", fontSize: 14, fontWeight: 800, color: t.text, fontVariantNumeric: "tabular-nums" }}>
                    {d}
                    <span style={{ fontSize: 11, fontWeight: 600, color: t.textMuted }}> d</span>
                  </div>
                  <StepButton label={`Mais um dia em ${n}`} disabled={pool <= 0} onClick={() => bump(n, 1)}>
                    <Plus size={16} />
                  </StepButton>
                </div>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: t.surfaceAlt, marginTop: 8, overflow: "hidden" }} aria-hidden="true">
                <div style={{ width: `${(d / maxDays) * 100}%`, height: "100%", background: colorOf[n], borderRadius: 999 }} />
              </div>
            </div>
          );
        })}
      </div>
      {pool <= 0 && <div style={{ fontSize: 12.5, color: t.textMuted, marginTop: 10 }}>Todos os dias já estão em uso. Para dar mais dias a um tema, tire de outro com o −.</div>}
    </>
  );

  const elapsed = studyDays.filter((d) => d < today).length;
  const examPassed = isDateStr(examDate) && examDate <= today;
  const renderPlan = () => (
    <>
      <h2 style={h2}>Seu cronograma</h2>
      {examPassed ? (
        <div style={{ ...card, color: t.textMuted, fontSize: 13.5, lineHeight: 1.5 }}>A data da prova deste cronograma já passou. Toque em &quot;Refazer do zero&quot; para montar um novo.</div>
      ) : (
        <>
          <div style={{ ...card, marginBottom: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <Stat label="PROVA" value={formatDay(examDate)} sub={`${examDate.slice(0, 4)} · faltam ${diffDays(today, examDate)} d`} />
              <Stat label="DIAS DE ESTUDO" value={String(totalDays)} sub={`${weekdaysText(weekdays)}`} />
            </div>
            <div style={{ position: "relative", marginTop: 16 }}>
              <div style={{ display: "flex", height: 16, borderRadius: 999, overflow: "hidden", background: t.surfaceAlt }} aria-hidden="true">
                {plan.map((b) => (
                  <div key={b.tema + b.start} style={{ flex: b.days, background: b.kind === "revisao" ? t.textMuted : colorOf[b.tema], minWidth: 2 }} />
                ))}
              </div>
              {elapsed > 0 && totalDays > 0 && (
                <div
                  aria-hidden="true"
                  style={{ position: "absolute", top: -4, bottom: -4, left: `${Math.min(100, (elapsed / totalDays) * 100)}%`, width: 2, background: t.text, borderRadius: 2 }}
                />
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: t.textMuted, marginTop: 6 }}>
              <span>{formatDay(studyDays[0] || startDate)}</span>
              <span>{elapsed > 0 ? `Hoje: dia ${Math.min(elapsed + 1, totalDays)} de ${totalDays}` : "Começa hoje"}</span>
              <span>{formatDay(studyDays[studyDays.length - 1] || examDate)}</span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {plan.map((b, i) => {
              const color = b.kind === "revisao" ? t.textMuted : colorOf[b.tema];
              const now = b.start <= today && today <= b.end;
              const past = b.end < today;
              return (
                <div key={b.tema + b.start} style={{ ...card, padding: "12px 14px", display: "flex", gap: 12, opacity: past ? 0.6 : 1, borderColor: now ? color : t.border }}>
                  <div style={{ width: 5, borderRadius: 999, background: color, flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                      <div style={{ fontSize: 15, fontWeight: 700, color: t.text, overflowWrap: "anywhere" }}>
                        {b.kind === "tema" ? `${i + 1}. ${b.tema}` : b.tema}
                      </div>
                      {(now || past) && (
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: now ? color : t.textMuted, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 3 }}>
                          {past ? <Check size={13} /> : null}
                          {now ? "Agora" : "Concluído"}
                        </div>
                      )}
                    </div>
                    <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>
                      {formatDay(b.start)} → {formatDay(b.end)} · {plural(b.days, "dia", "dias")} de estudo
                    </div>
                    {b.kind === "tema" ? (
                      <div style={{ fontSize: 12.5, color: t.text, marginTop: 6, lineHeight: 1.45 }}>
                        ≈ {b.perDayQuestions} {b.perDayQuestions === 1 ? "questão" : "questões"} e {b.perDayFlashcards} {b.perDayFlashcards === 1 ? "flashcard" : "flashcards"} por dia de estudo
                      </div>
                    ) : (
                      <div style={{ fontSize: 12.5, color: t.text, marginTop: 6, lineHeight: 1.45 }}>Revisar os temas em que você mais errou e fazer sessões com todos os temas.</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
        {!examPassed && (
          <PrimaryButton full variant="ghost" onClick={edit}>
            Editar o cronograma
          </PrimaryButton>
        )}
        <PrimaryButton full variant="ghost" onClick={restart}>
          Refazer do zero
        </PrimaryButton>
      </div>
      <div style={{ fontSize: 12, color: t.textMuted, textAlign: "center", marginTop: 12, lineHeight: 1.5 }}>
        {savedOk === false ? "Não foi possível guardar neste aparelho." : "Guardado neste aparelho. Protótipo em teste: só a conta administradora vê esta tela."}
      </div>
    </>
  );

  const bodies = [renderKnowledge, renderDates, renderOrder, renderDuration, renderPlan];
  const last = step === 3;
  return (
    <div style={{ maxWidth: 640, margin: "0 auto", paddingBottom: 110 }}>
      <ScreenHeader title="Cronograma" onBack={onBack} />
      <div style={{ padding: "16px 22px 0" }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }} aria-hidden="true">
          {STEPS.map((s, i) => (
            <div key={s} style={{ flex: 1, height: 5, borderRadius: 999, background: i <= step ? t.primary : t.border }} />
          ))}
        </div>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 14 }}>
          Passo {step + 1} de {STEPS.length} · {STEPS[step]}
        </div>
        {bodies[step]()}
      </div>

      {step < 4 && (
        <div
          style={{
            position: "fixed",
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 20,
            padding: "12px 22px calc(12px + env(safe-area-inset-bottom))",
            background: `linear-gradient(to top, ${t.bg} 70%, transparent)`,
          }}
        >
          <div style={{ maxWidth: 640, margin: "0 auto", display: "flex", gap: 10 }}>
            {step > 0 && (
              <div style={{ flex: "0 0 auto" }}>
                <PrimaryButton variant="ghost" color={t.name === "light" ? t.surface : undefined} onClick={() => setStep(step - 1)}>
                  <ChevronLeft size={16} style={{ marginRight: 2 }} />
                  Voltar
                </PrimaryButton>
              </div>
            )}
            <div style={{ flex: 1 }}>
              <PrimaryButton full disabled={!canNext} onClick={last ? finish : () => setStep(step + 1)}>
                {last ? "Gerar cronograma" : "Continuar"}
                {!last && <ChevronRight size={16} style={{ marginLeft: 2 }} />}
              </PrimaryButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StepButton({ children, onClick, disabled, label }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={label}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      style={{
        width: 34,
        height: 34,
        borderRadius: 10,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: `1px solid ${t.border}`,
        background: t.surfaceAlt,
        color: disabled ? t.textMuted : t.text,
        opacity: disabled ? 0.45 : 1,
        cursor: disabled ? "default" : "pointer",
        padding: 0,
      }}
    >
      {children}
    </button>
  );
}

function Stat({ label, value, sub }) {
  const t = useT();
  return (
    <div>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: t.textMuted, letterSpacing: 0.3 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color: t.text, lineHeight: 1.2 }}>{value}</div>
      <div style={{ fontSize: 12.5, color: t.textMuted }}>{sub}</div>
    </div>
  );
}
