"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, Sparkles, TriangleAlert, X } from "lucide-react";
import { useT } from "@/components/theme/ThemeProvider";
import { PrimaryButton, ScreenHeader, Toggle } from "@/components/ui/Primitives";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ReorderList } from "@/components/ui/ReorderList";
import { ScheduleCheckin, ScheduleCheckinList } from "@/components/screens/ScheduleCheckin";
import { fetchFlashcardMeta, fetchFlashcardsByTheme, fetchViewedFlashcardIds, sortLesson } from "@/lib/data/flashcards";
import { deriveFilterOptions, fetchAttemptSets, fetchOptionsWithAnswerKey, optionsAreAnnulled } from "@/lib/data/questions";
import { isAnnulled, shuffle, todayStr } from "@/lib/util";
import {
  DEFAULT_DAYS_PER_WEEK,
  DEFAULT_KNOWLEDGE,
  FLASHCARDS_PER_DAY,
  QUESTIONS_PER_DAY,
  TEST_MIN_PER_QUESTION,
  TEST_RECOMMENDED,
  TEST_SIZES,
  WEEKDAYS,
  addDaysStr,
  addMonths,
  autoDays,
  breadthBonus,
  buildPlan,
  checkinKey,
  cleanFlashcardsPerDay,
  cleanQuestionsPerDay,
  clearSchedule,
  diffDays,
  formatDay,
  formatDayWeek,
  freezePlan,
  isDateStr,
  isDone,
  knowledgeLabel,
  listStudyDays,
  loadSchedule,
  loadScheduleDraft,
  lockedReserve,
  minDaysRequired,
  notFinished,
  monthGrid,
  monthLabel,
  monthOf,
  pendingCheckins,
  pickByCoverage,
  pickDayQuestions,
  planDayMap,
  reconcileOrder,
  recommendOrder,
  reserveIsOptional,
  saveSchedule,
  saveScheduleDraft,
  studyQuestions,
  studyTheme,
  termsOf,
  testAllocation,
  themeReviewDays,
  weekdaysForCount,
} from "@/lib/schedule";

// Cronograma anual (protótipo, só para a conta administradora; ver ADMIN_DASHBOARD_EMAILS em lib/access.js).
// Cinco passos: 1) conhecimento prévio de cada tema, 2) configurações (prova, data da prova, dias por semana e reserva de revisão), 3) ordem dos
// temas (sugerida, e a pessoa arrasta para mudar), 4) duração de cada tema (proporcional ao conteúdo e ao conhecimento,
// com ajuste manual) e 5) o cronograma pronto. No passo 1 a pessoa pode fazer uma prova teste (rodada pelo EstudaApp como uma sessão
// em Modo Prova); o acerto de cada tema vira o conhecimento dele, e ao voltar o que ela já tinha preenchido vem do rascunho. Por enquanto o resultado fica guardado só neste aparelho (lib/schedule.js).
const STEPS = ["Conhecimento", "Configurações", "Ordem", "Duração", "Cronograma"];
const WEEK_ORDER = [0, 1, 2, 3, 4, 5, 6]; // dom a sáb, como no calendário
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

// Resultado da prova teste que o EstudaApp devolve ({ byTheme, size }): o conhecimento de cada tema (o acerto, de 5 em 5; temas
// sem nenhuma resposta ficam como estavam) e o resumo para mostrar na tela.
function summarizeTest(result) {
  const rows = Object.values(result.byTheme || {}).sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || a.tema.localeCompare(b.tema));
  const right = rows.reduce((sum, r) => sum + r.right, 0);
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  return {
    knowledge: Object.fromEntries(rows.filter((r) => r.pct !== null).map((r) => [r.tema, r.pct])),
    rows,
    right,
    total,
    pct: total ? Math.round((right / total) * 100) : 0,
  };
}

export function ScheduleScreen({ supabase, userId, allQuestions, onBack, onStartTest, onStartStudy, resumeStudy, onContinueStudy, studyResult, onStudyResultUsed, loadTexts, testResult, onTestResultUsed }) {
  const t = useT();
  const dark = t.name === "dark";
  const [today] = useState(() => todayStr());
  // Voltando da prova teste (concluída ou abandonada), o que a pessoa já tinha preenchido vem do rascunho; senão, do cronograma guardado.
  const [saved] = useState(() => loadScheduleDraft(userId) || loadSchedule(userId));
  const [fromTest] = useState(() => (testResult ? summarizeTest(testResult) : null));

  const [step, setStep] = useState(saved?.done ? 4 : 0);
  const [knowledge, setKnowledge] = useState(() => ({ ...(saved?.knowledge || {}), ...(fromTest?.knowledge || {}) }));
  const [examDate, setExamDate] = useState(isDateStr(saved?.examDate) ? saved.examDate : "");
  // Quantos dias por semana (1 a 7); o app escolhe quais (weekdaysForCount). Planos guardados antes dessa opção mantêm os dias que tinham.
  const [weekdays, setWeekdays] = useState(Array.isArray(saved?.weekdays) && saved.weekdays.length ? saved.weekdays : weekdaysForCount(DEFAULT_DAYS_PER_WEEK));
  const [daysPerWeek, setDaysPerWeek] = useState(saved?.daysPerWeek >= 1 && saved?.daysPerWeek <= 7 ? saved.daysPerWeek : Array.isArray(saved?.weekdays) && saved.weekdays.length ? saved.weekdays.length : DEFAULT_DAYS_PER_WEEK);
  const [reviewLock, setReviewLock] = useState(saved?.reviewLock !== false); // reserva travada de 10% para a revisão geral
  // Provas que a pessoa vai prestar (instituições do banco; pode ser mais de uma). Cronogramas guardados antes tinham uma só (saved.exam).
  const [exams, setExams] = useState(() =>
    Array.isArray(saved?.exams) ? saved.exams.filter((e) => typeof e === "string" && e) : typeof saved?.exam === "string" && saved.exam ? [saved.exam] : []
  );
  const [customOrder, setCustomOrder] = useState(Array.isArray(saved?.order) ? saved.order : null); // null = a ordem sugerida
  const [daysEdit, setDaysEdit] = useState(fromTest ? null : saved?.daysEdit || null); // null = distribuição automática
  // Um rascunho (cronograma ainda não gerado) começa hoje; um cronograma pronto mantém o dia em que foi gerado.
  const [startDate, setStartDate] = useState(saved?.done && isDateStr(saved?.startDate) ? saved.startDate : today);
  // Ao editar o cronograma, o que já passou fica guardado aqui (blocos congelados), junto com os temas já concluídos e os dias que cada tema
  // em andamento já estudou; o plano a partir de segmentStart (o dia da edição) refaz só o que ainda falta.
  const [history, setHistory] = useState(() => (Array.isArray(saved?.history) ? saved.history : []));
  const [frozenThemes, setFrozenThemes] = useState(() => (Array.isArray(saved?.frozenThemes) ? saved.frozenThemes : []));
  const [credit, setCredit] = useState(() => (saved?.credit && typeof saved.credit === "object" ? saved.credit : {}));
  const [segmentStart, setSegmentStart] = useState(() => (isDateStr(saved?.segmentStart) ? saved.segmentStart : null));
  const [flashCounts, setFlashCounts] = useState(null); // null = ainda carregando
  // Prova teste: tamanho escolhido, se está montando, mensagem de erro e o resultado da última prova (ao voltar dela).
  const [testSize, setTestSize] = useState(TEST_RECOMMENDED);
  const [building, setBuilding] = useState(false);
  const [testMsg, setTestMsg] = useState("");
  const [testSummary] = useState(fromTest);
  const [savedOk, setSavedOk] = useState(null);
  const [confirm, setConfirm] = useState(null); // janela de confirmação aberta: "editar" ou "refazer"
  const closeConfirm = useCallback(() => setConfirm(null), []);
  const [planTab, setPlanTab] = useState("calendario"); // seção aberta no cronograma pronto: calendário ou ordem dos temas
  // Dias cujas questões a pessoa terminou (data → true) e o dia que o calendário abre ao voltar das questões (o que ela deixou no meio ou terminou).
  const [studyDone, setStudyDone] = useState(() => ({ ...(saved?.studyDone || {}), ...(studyResult?.day ? { [studyResult.day]: true } : {}) }));
  const [focusDay] = useState(() => resumeStudy?.day || studyResult?.day || null);
  // Quantas questões por dia a pessoa quer fazer (teto de cada dia de conteúdo).
  const [questionsPerDay, setQuestionsPerDay] = useState(() => cleanQuestionsPerDay(saved?.questionsPerDay));
  // Quer fazer flashcards junto das questões do dia, e quantos por dia (o dia começa pelos flashcards e depois vêm as questões).
  const [flashcardsOn, setFlashcardsOn] = useState(saved?.flashcardsOn === true);
  const [flashcardsPerDay, setFlashcardsPerDay] = useState(() => cleanFlashcardsPerDay(saved?.flashcardsPerDay));
  // Quer também questões de outras provas (além das da prova escolhida) para variar o jeito de cobrar?
  const [otherExams, setOtherExams] = useState(saved?.otherExams === true);
  // Respostas à pergunta do último dia de cada tema ("sim", "nao" ou "+N") e quantos dias da reserva de revisão já foram usados.
  const [checkins, setCheckins] = useState(() => (saved?.checkins && typeof saved.checkins === "object" ? saved.checkins : {}));
  const [extraUsed, setExtraUsed] = useState(() => (Number.isInteger(saved?.extraUsed) && saved.extraUsed > 0 ? saved.extraUsed : 0));

  // O resultado da prova teste vale uma vez só: depois de aplicado nas barras, o EstudaApp pode esquecê-lo.
  useEffect(() => {
    if (testResult) onTestResultUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    for (const q of allQuestions) {
      const n = studyTheme(q.tema);
      if (n) c[n] = (c[n] || 0) + 1;
    }
    return c;
  }, [allQuestions]);

  // Provas do banco de questões (uma opção para cada instituição que tem questões) e a incidência de cada tema na prova escolhida.
  const examOptions = useMemo(() => {
    const present = new Set(allQuestions.map((q) => q.instituicao).filter(Boolean));
    return deriveFilterOptions(allQuestions).instituicoes.filter((i) => present.has(i));
  }, [allQuestions]);
  const activeExams = useMemo(() => [...new Set(exams)].filter((e) => examOptions.includes(e)), [examOptions, exams]); // na ordem em que a pessoa escolheu
  const freeExams = useMemo(() => examOptions.filter((e) => !activeExams.includes(e)), [examOptions, activeExams]); // ainda não escolhidas
  // Com mais de uma prova, a incidência de cada tema é a soma das questões de todas elas.
  const examCounts = useMemo(() => {
    if (!activeExams.length) return null;
    const c = {};
    for (const q of allQuestions) {
      const n = studyTheme(q.tema);
      if (n && activeExams.includes(q.instituicao)) c[n] = (c[n] || 0) + 1;
    }
    return c;
  }, [activeExams, allQuestions]);

    // Entram só os temas que têm questões para fazer: no banco (tema só de flashcards não entra), sem "Outros Temas" e, com prova escolhida e
  // "não" a outras provas, só os temas que aparecem nessa(s) prova(s). Tema sem questões não ganha dia no cronograma.
  const allThemes = useMemo(
    () =>
      Object.keys(questionCounts)
        .filter((n) => questionCounts[n] > 0 && (!examCounts || otherExams || (examCounts[n] || 0) > 0))
        .sort((a, b) => a.localeCompare(b)),
    [questionCounts, examCounts, otherExams]
  );
  // Temas que ainda entram no plano: os já concluídos (antes de uma edição) ficam só no histórico.
  const themes = useMemo(() => allThemes.filter((n) => !frozenThemes.includes(n)), [allThemes, frozenThemes]);

  const volumes = useMemo(
    () => Object.fromEntries(themes.map((n) => [n, { questions: questionCounts[n] || 0, flashcards: flashCounts?.[n] || 0 }])),
    [themes, questionCounts, flashCounts]
  );
  const kn = useMemo(() => Object.fromEntries(themes.map((n) => [n, knowledge[n] ?? DEFAULT_KNOWLEDGE])), [themes, knowledge]);
  // Uma cor por tema, fixa (não muda quando a ordem muda).
  const colorOf = useMemo(
    () => Object.fromEntries(allThemes.map((n, i) => [n, `hsl(${(Math.round((i * 360) / Math.max(allThemes.length, 1)) + 255) % 360} ${dark ? 62 : 58}% ${dark ? 63 : 46}%)`])),
    [allThemes, dark]
  );

  const examTotal = examCounts ? themes.reduce((sum, n) => sum + (examCounts[n] || 0), 0) : 0;
  const manyExams = activeExams.length > 1;
  const examLabel = activeExams.length > 1 ? `${activeExams.slice(0, -1).join(", ")} e ${activeExams[activeExams.length - 1]}` : activeExams[0] || "";

  // Dias de estudo que ainda faltam (do dia da edição, ou do começo do plano, até a véspera da prova) e todos os dias do plano (com o histórico).
  const restStart = history.length && segmentStart ? segmentStart : startDate;
  const studyDays = useMemo(() => listStudyDays(restStart, examDate, weekdays), [restStart, examDate, weekdays]);
  const totalDays = studyDays.length;
  const allStudyDays = useMemo(() => [...history.flatMap((b) => b.dates), ...studyDays], [history, studyDays]);
  const allTotal = allStudyDays.length;
  const recommended = useMemo(() => recommendOrder(themes, volumes, kn, examCounts), [themes, volumes, kn, examCounts]);
  const order = useMemo(() => (customOrder ? reconcileOrder(customOrder, themes) : recommended), [customOrder, recommended, themes]);

  // 10% dos dias de estudo ficam travados para a revisão geral (e servem de dias extras caso o estudo atrase).
  // Os dias extras que a pessoa usou ao dizer que não terminou um tema saem dessa reserva.
  // Em planos de mais de 100 dias a reserva é sempre feita (a pessoa só escolhe nos mais curtos); a escolha dela fica guardada em reviewLock.
  const reserveChoice = reserveIsOptional(totalDays);
  const reserveOn = reserveChoice ? reviewLock : true;
  const locked = reserveOn ? Math.max(0, lockedReserve(totalDays) - extraUsed) : 0;
  // Questões por dia: as da prova escolhida (mais uma parte de outras provas, se a pessoa quiser); os dias de cada tema seguem o conteúdo todo, com mínimo menor nos temas que cabem em um dia.
  const planVolumes = useMemo(() => {
    if (!examCounts) return volumes;
    return Object.fromEntries(themes.map((n) => [n, { ...volumes[n], questions: studyQuestions(volumes[n].questions, examCounts[n] || 0, otherExams) }]));
  }, [examCounts, themes, volumes, otherExams]);
  // Questões de cada tema no ritmo da pessoa: com mais questões por dia, menos temas precisam de 2 dias.
  const need = useMemo(() => ({ perDay: questionsPerDay, pool: Object.fromEntries(themes.map((n) => [n, planVolumes[n]?.questions || 0])) }), [themes, planVolumes, questionsPerDay]);
  const auto = useMemo(() => autoDays(themes, volumes, kn, totalDays, locked, examCounts, need), [themes, volumes, kn, totalDays, locked, examCounts, need]);
  // Ajuste manual vale enquanto couber nos dias dos temas (total menos a reserva travada).
  // Tema em andamento antes da edição: os dias que ele já estudou descontam dos que ele recebe agora (no mínimo 1).
  const autoAdj = useMemo(() => Object.fromEntries(themes.map((n) => [n, credit[n] ? Math.max(1, (auto[n] || 0) - credit[n]) : auto[n]])), [themes, auto, credit]);
  const days = useMemo(() => {
    if (!daysEdit) return autoAdj;
    const merged = Object.fromEntries(themes.map((n) => [n, daysEdit[n] ?? autoAdj[n]]));
    return Object.values(merged).reduce((a, b) => a + b, 0) <= totalDays - locked ? merged : autoAdj;
  }, [daysEdit, autoAdj, themes, totalDays, locked]);
  const used = themes.reduce((sum, n) => sum + (days[n] || 0), 0);
  // Dias que a pessoa tirou de um tema e ainda não deu a outro: vão para a revisão geral, junto com a reserva travada.
  const free = totalDays - locked - used;
  const reviewTotal = locked + free;
  const restPlan = useMemo(() => buildPlan({ order, days, studyDays, volumes: planVolumes, maxPerDay: questionsPerDay, maxFlashPerDay: flashcardsOn ? flashcardsPerDay : 0 }), [order, days, studyDays, planVolumes, questionsPerDay, flashcardsOn, flashcardsPerDay]);
  const plan = useMemo(() => [...history, ...restPlan], [history, restPlan]);

  const daysToExam = isDateStr(examDate) ? diffDays(today, examDate) : null;
  const examOk = daysToExam !== null && daysToExam > 0;
  const canNext = step === 0 ? themes.length > 0 : step === 1 ? examOk && weekdays.length === daysPerWeek && totalDays > 0 : true;

  const setK = (name, v) => {
    setKnowledge((k) => ({ ...k, [name]: v }));
    setDaysEdit(null);
  };
  const chooseDaysPerWeek = (n) => {
    setDaysPerWeek(n);
    setWeekdays(weekdaysForCount(n));
    setDaysEdit(null);
  };
  // Escolhe os dias da semana: no máximo tantos quanto a pessoa disse que estuda por semana (para trocar, desmarca um e marca outro).
  const toggleWeekday = (value) => {
    setWeekdays((cur) => (cur.includes(value) ? cur.filter((d) => d !== value) : cur.length < daysPerWeek ? [...cur, value] : cur));
    setDaysEdit(null);
  };
  const addExam = (value) => {
    if (!value) return;
    setExams((cur) => (cur.includes(value) ? cur : [...cur, value]));
    setDaysEdit(null);
  };
  const swapExam = (from, to) => {
    setExams((cur) => (cur.includes(to) ? cur : cur.map((e) => (e === from ? to : e))));
    setDaysEdit(null);
  };
  const removeExam = (value) => {
    setExams((cur) => cur.filter((e) => e !== value));
    setDaysEdit(null);
  };
  const toggleReviewLock = (on) => {
    setReviewLock(on);
    setDaysEdit(null);
  };
  const bump = (name, delta) => {
    if (delta > 0 && free <= 0) return;
    if (delta < 0 && (days[name] || 0) <= 1) return;
    setDaysEdit({ ...days, [name]: (days[name] || 0) + delta });
  };

  // Tudo o que o cronograma guarda (o plano pronto e o rascunho da prova teste usam o mesmo formato).
  const snapshot = (done) => ({
    version: 1,
    done,
    knowledge: kn,
    examDate,
    weekdays,
    daysPerWeek,
    reviewLock,
    exams: activeExams,
    otherExams,
    questionsPerDay,
    flashcardsOn,
    flashcardsPerDay,
    studyDone,
    order: customOrder, // null = a sugerida
    daysEdit: daysEdit ? days : null,
    startDate,
    checkins,
    extraUsed,
    history,
    frozenThemes,
    credit,
    segmentStart,
    savedAt: new Date().toISOString(),
  });

  // Monta e abre a prova teste: quantas questões de cada tema (na proporção do banco e da prova escolhida), e dentro de cada
  // tema as questões que cobrem mais assuntos (pickByCoverage). Anuladas ficam de fora; as já respondidas só entram se faltar.
  // Questões do dia (botão "Fazer questões" do calendário): as do tema do dia que a pessoa ainda não fez ou fez e errou, na quantidade
  // por dia do plano; anuladas ficam de fora (pede mais algumas da lista se cair alguma).
  const [studyBusy, setStudyBusy] = useState(false);
  const [studyMsg, setStudyMsg] = useState("");
  const startDayQuestions = async (info, day) => {
    if (studyBusy || !onStartStudy) return;
    setStudyBusy(true);
    setStudyMsg("");
    try {
      const tema = info.tema;
      const n = Math.max(1, info.block.perDayQuestions || questionsPerDay);
      let answered = new Set();
      let wrong = new Set();
      try {
        ({ answered, wrong } = await fetchAttemptSets(supabase, userId));
      } catch {
        throw new Error("Não foi possível conferir o que você já respondeu. Tente de novo.");
      }
      const rows = allQuestions.filter((q) => studyTheme(q.tema) === tema).map((q) => ({ id: q.id, instituicao: q.instituicao }));
      const ordered = pickDayQuestions({ rows, exams: activeExams, withOthers: otherExams, answered, wrong, n, reviewDay: info.kind === "revisao-tema" });
      const good = [];
      let at = 0;
      while (good.length < n && at < ordered.length) {
        const chunk = ordered.slice(at, at + (n - good.length) + 3);
        at += chunk.length;
        const texts = await loadTexts(chunk);
        const live = chunk.filter((id) => !isAnnulled(texts[id]?.comentario));
        const keys = live.length ? await fetchOptionsWithAnswerKey(supabase, live) : {};
        for (const id of live) if (!optionsAreAnnulled(keys[id])) good.push(id);
      }
      // Flashcards do dia (se a pessoa quer): primeiro os que ela ainda não viu, na ordem das aulas; depois os que já viu.
      let flashCards = [];
      if (flashcardsOn) {
        const per = Math.max(1, info.block.perDayFlashcards || flashcardsPerDay);
        try {
          const cards = sortLesson(await fetchFlashcardsByTheme(supabase, tema, { trash: true, custom: true }));
          let viewed = new Set();
          try {
            viewed = await fetchViewedFlashcardIds(supabase, userId);
          } catch {
            // sem o histórico, todos contam como novos
          }
          flashCards = [...cards.filter((c) => !viewed.has(c.id)), ...cards.filter((c) => viewed.has(c.id))].slice(0, per);
        } catch {
          // sem os flashcards agora: o dia segue só com as questões
        }
      }
      if (!good.length && !flashCards.length) {
        throw new Error(!rows.length ? `${tema} não tem questões no banco.` : ordered.length ? `Não há questões de ${tema} para fazer agora.` : `Você já acertou todas as questões de ${tema}.`);
      }
      await onStartStudy(good.slice(0, n), { tema, day, flashCards });
    } catch (e) {
      setStudyMsg(e?.message || "Não foi possível montar as questões. Tente de novo.");
    } finally {
      setStudyBusy(false);
    }
  };

  const startTest = async () => {
    if (building) return;
    setBuilding(true);
    setTestMsg("");
    try {
      const byTheme = {};
      // Com prova escolhida e "não" a outras provas (ao editar o cronograma), a prova teste usa só as questões dela.
      const onlyExams = activeExams.length > 0 && !otherExams;
      for (const q of allQuestions) {
        const n = studyTheme(q.tema);
        if (n && (!onlyExams || activeExams.includes(q.instituicao))) (byTheme[n] ||= []).push(q.id);
      }
      const bankCounts = Object.fromEntries(themes.map((n) => [n, byTheme[n]?.length || 0]));
      const counts = testAllocation(themes, bankCounts, examCounts, testSize);
      const wanted = themes.filter((n) => counts[n] > 0);
      if (!wanted.length) throw new Error("Não há questões suficientes para montar a prova teste.");
      const texts = await loadTexts(wanted.flatMap((n) => byTheme[n]));
      let seen = new Set();
      try {
        seen = (await fetchAttemptSets(supabase, userId)).answered;
      } catch {
        // sem o histórico, todas contam como inéditas
      }
      // Cada tema: candidatas (sem as anuladas pelo comentário) com os termos que elas cobrem.
      const candsOf = {};
      for (const n of wanted) {
        candsOf[n] = byTheme[n]
          .filter((id) => !isAnnulled(texts[id]?.comentario))
          .map((id) => {
            const x = texts[id] || {};
            return { id, terms: termsOf(x.enunciado, x.comentario, String(x.comentario_completo || "").slice(0, 1500)), bonus: breadthBonus(x.enunciado), seen: seen.has(id) };
          });
      }
      // Anuladas pelas alternativas (todas corretas) só aparecem na chave de respostas: confere as escolhidas e, se alguma cair,
      // pede mais algumas do mesmo tema (a escolha é determinística, então a lista só cresce).
      const SPARE = 3;
      const annulledByKey = new Set();
      const checked = new Set();
      const want = Object.fromEntries(wanted.map((n) => [n, counts[n] + SPARE]));
      const chosenBy = {};
      for (let round = 0; round < 4; round++) {
        const lists = Object.fromEntries(wanted.map((n) => [n, pickByCoverage(candsOf[n], want[n])]));
        const fresh = wanted.flatMap((n) => lists[n]).filter((id) => !checked.has(id));
        if (fresh.length) {
          const keys = await fetchOptionsWithAnswerKey(supabase, fresh);
          for (const id of fresh) {
            checked.add(id);
            if (optionsAreAnnulled(keys[id])) annulledByKey.add(id);
          }
        }
        let short = false;
        for (const n of wanted) {
          const good = lists[n].filter((id) => !annulledByKey.has(id));
          chosenBy[n] = good.slice(0, counts[n]);
          if (good.length < counts[n] && lists[n].length < candsOf[n].length) {
            want[n] = lists[n].length + (counts[n] - good.length) + SPARE;
            short = true;
          }
        }
        if (!short) break;
      }
      const chosen = wanted.flatMap((n) => chosenBy[n]);
      if (chosen.length < 10) throw new Error("Não há questões suficientes para montar a prova teste.");
      saveScheduleDraft(userId, snapshot(false));
      await onStartTest(shuffle(chosen));
    } catch (e) {
      setTestMsg(e?.message || "Não foi possível montar a prova teste. Tente de novo.");
    } finally {
      setBuilding(false);
    }
  };

  const finish = () => {
    const ok = saveSchedule(userId, snapshot(true));
    setSavedOk(ok);
    setStep(4);
  };

  const restart = () => {
    clearSchedule(userId);
    setKnowledge({});
    setExamDate("");
    setWeekdays(weekdaysForCount(DEFAULT_DAYS_PER_WEEK));
    setDaysPerWeek(DEFAULT_DAYS_PER_WEEK);
    setReviewLock(true);
    setExams([]);
    setOtherExams(false);
    setQuestionsPerDay(QUESTIONS_PER_DAY.def);
    setFlashcardsOn(false);
    setFlashcardsPerDay(FLASHCARDS_PER_DAY.def);
    setCustomOrder(null);
    setDaysEdit(null);
    setCheckins({});
    setStudyDone({});
    setExtraUsed(0);
    setStartDate(today);
    setHistory([]);
    setFrozenThemes([]);
    setCredit({});
    setSegmentStart(null);
    setSavedOk(null);
    setTestMsg("");
    setStep(0);
  };

  // Editar: o que já passou (antes de hoje) fica como está e continua contando; a partir de hoje o plano refaz só o que ainda falta, com o
  // que a pessoa mudar. Temas já concluídos não voltam; o tema em andamento continua, descontando os dias que já estudou.
  const edit = () => {
    const f = freezePlan(plan, today, checkins);
    setHistory(f.blocks);
    setFrozenThemes((cur) => [...new Set([...cur, ...f.done])]);
    setCredit(f.credit);
    setSegmentStart(today);
    // "Ainda não terminei" vale só para o bloco que já passou: o tema volta ao plano como um bloco novo.
    setCheckins((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => !notFinished(v))));
    setDaysEdit(null);
    setExtraUsed(0);
    setStep(0);
  };

  // Duração da prova teste por extenso ("4 horas", "2 horas e 30 min"); espaço sem quebra para o número não ficar longe da unidade.
  const testMinutes = testSize * TEST_MIN_PER_QUESTION;
  const testHours = Math.floor(testMinutes / 60);
  const testDuration = `${testHours} ${testHours === 1 ? "hora" : "horas"}${testMinutes % 60 ? ` e ${testMinutes % 60} min` : ""}`;

  const fieldLabel = { display: "block", fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 6 };
  const card = { background: t.surface, border: `1px solid ${t.border}`, borderRadius: 16, padding: 16 };
  const sub = { fontSize: 13.5, color: t.textMuted, lineHeight: 1.5, margin: "0 0 14px" };

  /* ---- Passos ---- */
  const renderKnowledge = () => (
    <>
      <p style={sub}>
        Faça uma prova teste ou mova a barra de cada tema.
      </p>

      {testSummary && (
        <div style={{ ...card, marginBottom: 14, borderColor: t.primary }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: t.text }}>Prova teste concluída</div>
          <div style={{ fontSize: 13.5, color: t.textMuted, marginTop: 4, lineHeight: 1.5 }}>
            Você acertou <b style={{ color: t.text }}>{testSummary.right} de {testSummary.total}</b> ({testSummary.pct}%). As barras abaixo foram preenchidas com o seu acerto em cada tema; ajuste à vontade.
          </div>
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, color: t.primary }}>Ver o acerto por tema</summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 8 }}>
              {testSummary.rows.map((r) => (
                <div key={r.tema} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13, color: t.text }}>
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{r.tema}</span>
                  <span style={{ whiteSpace: "nowrap", color: t.textMuted }}>
                    {r.right}/{r.total} · {r.pct === null ? "sem respostas" : `${r.pct}%`}
                  </span>
                </div>
              ))}
            </div>
          </details>
        </div>
      )}

      <div style={{ ...card, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 800, color: t.text }}>
          <Sparkles size={17} color={t.primary} style={{ flexShrink: 0 }} />
          Prova teste
        </div>
        <div role="radiogroup" aria-label="Quantas questões na prova teste" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8, marginTop: 20 }}>
          {TEST_SIZES.map((n) => {
            const on = testSize === n;
            const rec = n === TEST_RECOMMENDED;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${n} questões${rec ? ", recomendado" : ""}`}
                onClick={() => setTestSize(n)}
                disabled={building}
                style={{
                  position: "relative",
                  padding: "10px 0 8px",
                  borderRadius: 12,
                  fontFamily: "inherit",
                  cursor: "pointer",
                  border: `1.5px solid ${on ? t.primary : t.border}`,
                  background: on ? t.primarySoft : t.surfaceAlt,
                  color: on ? t.primary : t.textMuted,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 2,
                }}
              >
                {rec && (
                  <span
                    style={{
                      position: "absolute",
                      top: -10,
                      left: "50%",
                      transform: "translateX(-50%)",
                      whiteSpace: "nowrap",
                      fontSize: 10.5,
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: 999,
                      background: t.primary,
                      color: "#fff",
                    }}
                  >
                    Recomendado
                  </span>
                )}
                <span style={{ fontSize: 18, fontWeight: 800, color: on ? t.primary : t.text }}>{n}</span>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: t.textMuted }}>questões</span>
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 12.5, color: t.textMuted, marginTop: 8, lineHeight: 1.45 }}>
          {testSize === TEST_RECOMMENDED ? "Cobre mais assuntos. " : ""}
          Leva cerca de {testDuration}.
        </div>
        <div style={{ marginTop: 12 }}>
          <PrimaryButton full onClick={startTest} disabled={building || !themes.length}>
            {building ? "Montando a prova…" : "Fazer a prova teste"}
          </PrimaryButton>
        </div>
        {testMsg && <div role="alert" style={{ fontSize: 12.5, color: t.red, marginTop: 8, lineHeight: 1.45 }}>{testMsg}</div>}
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

  // Interruptor da reserva de 10% (passos 2 e 4 mostram o mesmo, ligado ao mesmo estado).
  const renderReviewToggle = () => (
    <Toggle
      checked={reviewLock}
      onChange={toggleReviewLock}
      label="Reservar 10% dos dias para revisão"
      sub={reviewLock ? "E dias extras em caso de atraso." : "Sem reserva: todos os dias vão para os temas."}
    />
  );

  const tomorrow = addDaysStr(today, 1);
  const renderDates = () => (
    <>
      <p style={sub}>Escolha as provas.</p>

      <div style={{ ...card, marginBottom: 12 }}>
        <div id="cron-prova-qual" style={fieldLabel}>
          QUAL PROVA VOCÊ VAI PRESTAR?
        </div>
        {/* Uma lista por prova (como no cadastro): escolhida a primeira, aparece outra para adicionar mais uma; sem nenhuma, vale "Outras". */}
        <div role="group" aria-labelledby="cron-prova-qual" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {activeExams.map((e, i) => (
            <div key={e} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ExamSelect label={`Prova ${i + 1}`} value={e} options={[e, ...freeExams]} onChange={(to) => swapExam(e, to)} />
              <button
                type="button"
                aria-label={`Tirar ${e}`}
                onClick={() => removeExam(e)}
                style={{ flexShrink: 0, width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 12, border: `1px solid ${t.border}`, background: t.surfaceAlt, color: t.textMuted, cursor: "pointer" }}
              >
                <X size={18} />
              </button>
            </div>
          ))}
          {activeExams.length === 0 ? (
            <ExamSelect label="Prova" value="" placeholder="Outras" plain options={freeExams} onChange={addExam} />
          ) : (
            freeExams.length > 0 && <ExamSelect label="Adicionar outra prova" value="" placeholder="Adicionar outra prova" options={freeExams} onChange={addExam} />
          )}
        </div>
        {activeExams.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div id="cron-outras" style={{ fontSize: 13.5, fontWeight: 600, color: t.text, marginBottom: 8 }}>
              Você quer fazer questões de outras provas?
            </div>
            <div role="radiogroup" aria-labelledby="cron-outras" style={{ display: "flex", gap: 8 }}>
              {[
                [true, "Sim"],
                [false, "Não"],
              ].map(([v, label]) => {
                const on = otherExams === v;
                return (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setOtherExams(v);
                      setDaysEdit(null);
                    }}
                    style={{
                      flex: 1,
                      minHeight: 42,
                      borderRadius: 12,
                      fontFamily: "inherit",
                      fontSize: 14,
                      fontWeight: 800,
                      cursor: "pointer",
                      border: `1.5px solid ${on ? t.primary : t.border}`,
                      background: on ? t.primarySoft : t.surfaceAlt,
                      color: on ? t.primary : t.textMuted,
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div style={{ ...card, display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: "2px 10px" }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted }}>HOJE</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: t.text }}>{formatDayWeek(today)}</span>
        </div>
        <div style={{ minWidth: 0 }}>
          <label htmlFor="cron-prova" style={fieldLabel}>
            {manyExams ? "DATA DA PRIMEIRA PROVA" : "DATA DA PROVA"}
          </label>
          <div style={{ position: "relative" }}>
            <input
              id="cron-prova"
              className="cron-date"
              type="date"
              min={tomorrow}
              value={examDate}
              onChange={(e) => {
                setExamDate(e.target.value);
                setDaysEdit(null);
              }}
              style={{ border: `1px solid ${t.border}`, background: t.surfaceAlt, color: t.text, colorScheme: dark ? "dark" : "light" }}
            />
            {/* No iPhone o campo de data vazio não mostra nada; este aviso só aparece lá (ver .cron-date-hint em globals.css). */}
            {!examDate && (
              <span className="cron-date-hint" aria-hidden="true" style={{ color: t.textMuted }}>
                Toque para escolher a data
              </span>
            )}
          </div>
          {examDate && !examOk && (
            <div style={{ fontSize: 12.5, color: t.red, marginTop: 6 }}>Escolha uma data depois de hoje.</div>
          )}
        </div>
        {examOk && (
          <div style={{ fontSize: 14, color: t.text, lineHeight: 1.5 }}>
            Faltam <b>{plural(daysToExam, "dia", "dias")}</b> até a {manyExams ? "primeira prova" : "prova"}.
          </div>
        )}
      </div>

      <div style={{ ...card, marginTop: 12 }}>
        <div id="cron-dias-label" style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 8 }}>
          QUANTOS DIAS POR SEMANA VOCÊ VAI ESTUDAR?
        </div>
        <div role="radiogroup" aria-labelledby="cron-dias-label" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
          {[1, 2, 3, 4, 5, 6, 7].map((n) => {
            const on = daysPerWeek === n;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={plural(n, "dia por semana", "dias por semana")}
                onClick={() => chooseDaysPerWeek(n)}
                style={{
                  padding: "13px 0",
                  borderRadius: 12,
                  fontSize: 16,
                  fontWeight: 800,
                  fontFamily: "inherit",
                  cursor: "pointer",
                  border: `1.5px solid ${on ? t.primary : t.border}`,
                  background: on ? t.primarySoft : t.surfaceAlt,
                  color: on ? t.primary : t.textMuted,
                }}
              >
                {n}
              </button>
            );
          })}
        </div>

        <div id="cron-dias-quais" style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, margin: "18px 0 8px" }}>
          QUAIS DIAS DA SEMANA?
        </div>
        <div role="group" aria-labelledby="cron-dias-quais" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
          {WEEK_ORDER.map((v) => {
            const d = WEEKDAYS.find((w) => w.value === v);
            const on = weekdays.includes(v);
            const blocked = !on && weekdays.length >= daysPerWeek;
            return (
              <button
                key={v}
                type="button"
                aria-pressed={on}
                aria-disabled={blocked}
                aria-label={d.long}
                onClick={() => toggleWeekday(v)}
                style={{
                  padding: "13px 0",
                  borderRadius: 12,
                  fontSize: 14,
                  fontWeight: 800,
                  fontFamily: "inherit",
                  cursor: blocked ? "default" : "pointer",
                  opacity: blocked ? 0.45 : 1,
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
        <div role="status" style={{ fontSize: 12.5, color: weekdays.length < daysPerWeek ? t.amber : t.textMuted, marginTop: 10, lineHeight: 1.45 }}>
          {weekdays.length < daysPerWeek
            ? `Escolha mais ${plural(daysPerWeek - weekdays.length, "dia", "dias")} para chegar a ${daysPerWeek}.`
            : "Para trocar um dia, desmarque um e marque outro."}
        </div>
      </div>

      <div style={{ ...card, marginTop: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <label htmlFor="cron-questoes-dia" style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted }}>
            QUANTAS QUESTÕES POR DIA?
          </label>
          <span style={{ fontSize: 17, fontWeight: 800, color: t.primary }}>{questionsPerDay}</span>
        </div>
        <input
          id="cron-questoes-dia"
          type="range"
          min={QUESTIONS_PER_DAY.min}
          max={QUESTIONS_PER_DAY.max}
          step={QUESTIONS_PER_DAY.step}
          value={questionsPerDay}
          onChange={(e) => {
            setQuestionsPerDay(Number(e.target.value));
            setDaysEdit(null);
          }}
          aria-valuetext={plural(questionsPerDay, "questão por dia", "questões por dia")}
          className="cron-range"
          style={{ "--pct": `${((questionsPerDay - QUESTIONS_PER_DAY.min) / (QUESTIONS_PER_DAY.max - QUESTIONS_PER_DAY.min)) * 100}%`, "--fill": t.primary, "--track": t.border, "--ring": t.surface }}
        />
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: t.textMuted, marginTop: -2 }}>
          <span>{QUESTIONS_PER_DAY.min}</span>
          <span>{QUESTIONS_PER_DAY.max}</span>
        </div>
      </div>

      <div style={{ ...card, marginTop: 12 }}>
        <div id="cron-flash" style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, marginBottom: 8 }}>
          VOCÊ QUER FAZER FLASHCARDS?
        </div>
        <div role="radiogroup" aria-labelledby="cron-flash" style={{ display: "flex", gap: 8 }}>
          {[
            [true, "Sim"],
            [false, "Não"],
          ].map(([v, label]) => {
            const on = flashcardsOn === v;
            return (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setFlashcardsOn(v)}
                style={{
                  flex: 1,
                  minHeight: 42,
                  borderRadius: 12,
                  fontFamily: "inherit",
                  fontSize: 14,
                  fontWeight: 800,
                  cursor: "pointer",
                  border: `1.5px solid ${on ? t.primary : t.border}`,
                  background: on ? t.primarySoft : t.surfaceAlt,
                  color: on ? t.primary : t.textMuted,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        {flashcardsOn && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <label htmlFor="cron-flash-dia" style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted }}>
                QUANTOS FLASHCARDS POR DIA?
              </label>
              <span style={{ fontSize: 17, fontWeight: 800, color: t.primary }}>{flashcardsPerDay}</span>
            </div>
            <input
              id="cron-flash-dia"
              type="range"
              min={FLASHCARDS_PER_DAY.min}
              max={FLASHCARDS_PER_DAY.max}
              step={FLASHCARDS_PER_DAY.step}
              value={flashcardsPerDay}
              onChange={(e) => setFlashcardsPerDay(Number(e.target.value))}
              aria-valuetext={plural(flashcardsPerDay, "flashcard por dia", "flashcards por dia")}
              className="cron-range"
              style={{ "--pct": `${((flashcardsPerDay - FLASHCARDS_PER_DAY.min) / (FLASHCARDS_PER_DAY.max - FLASHCARDS_PER_DAY.min)) * 100}%`, "--fill": t.primary, "--track": t.border, "--ring": t.surface }}
            />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: t.textMuted, marginTop: -2 }}>
              <span>{FLASHCARDS_PER_DAY.min}</span>
              <span>{FLASHCARDS_PER_DAY.max}</span>
            </div>
          </div>
        )}
      </div>

      {examOk && totalDays > 0 && totalDays - locked < minDaysRequired(themes, need.pool, need.perDay) && (
        <div style={{ display: "flex", gap: 8, marginTop: 12, fontSize: 12.5, color: t.amber, lineHeight: 1.45 }}>
          <TriangleAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>Poucos dias para {themes.length} temas: alguns ficam com 1 dia ou menos. Estudar mais dias por semana ou mais questões por dia ajuda.</span>
        </div>
      )}
    </>
  );

  const knownOrder = order.length ? order : recommended;
  const renderOrder = () => (
    <>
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
      <p style={sub}>
        {activeExams.length ? `Dividimos os dias de estudo pelo que ${examLabel} ${manyExams ? "cobram" : "cobra"} em cada tema (${plural(examTotal, "questão", "questões")} no banco), junto com o tamanho do conteúdo e o que você disse saber.` : "Dividimos os dias de estudo em proporção ao conteúdo de cada tema (questões e flashcards) e ao que você disse saber."}
      </p>
      <div style={{ ...card, marginBottom: 12 }}>
        <div style={{ display: "flex", height: 14, borderRadius: 999, overflow: "hidden", background: t.surfaceAlt }} aria-hidden="true">
          {order.map((n) => (days[n] ? <div key={n} style={{ flex: days[n], background: colorOf[n], minWidth: 2 }} /> : null))}
          {reviewTotal > 0 && <div style={{ flex: reviewTotal, background: t.textMuted }} />}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 10, fontSize: 13, color: t.textMuted }}>
          <span>
            Estudos: <b style={{ color: t.text }}>{plural(used, "dia", "dias")}</b>
          </span>
          <span>
            Revisão geral: <b style={{ color: t.text }}>{plural(reviewTotal, "dia", "dias")}</b>
          </span>
        </div>
        {free > 0 && (
          <div style={{ fontSize: 12.5, color: t.textMuted, marginTop: 8, lineHeight: 1.45 }}>
            {`${plural(free, "dia livre", "dias livres")} (do que você já sabe ou do que tirou de um tema) ${free === 1 ? "vai" : "vão"} para a revisão geral, a menos que você ${free === 1 ? "o" : "os"} dê a outro tema com o +.`}
          </div>
        )}
        {reserveChoice && <div style={{ borderTop: `1px solid ${t.border}`, marginTop: 10 }}>{renderReviewToggle()}</div>}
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
                  {activeExams.length > 0 && (
                    <div style={{ fontSize: 11.5, color: t.textMuted }}>
                      {(examCounts[n] || 0) > 0 ? `${plural(examCounts[n], "questão", "questões")} em ${examLabel}` : `nenhuma questão em ${examLabel}: tempo mínimo`}
                    </div>
                  )}
                  {themeReviewDays(d) > 0 && <div style={{ fontSize: 11.5, color: t.textMuted }}>inclui {plural(themeReviewDays(d), "dia", "dias")} de revisão do tema</div>}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <StepButton label={`Menos um dia em ${n}`} disabled={d <= 1} onClick={() => bump(n, -1)}>
                    <Minus size={16} />
                  </StepButton>
                  <div style={{ minWidth: 46, textAlign: "center", fontSize: 14, fontWeight: 800, color: t.text, fontVariantNumeric: "tabular-nums" }}>
                    {d}
                    <span style={{ fontSize: 11, fontWeight: 600, color: t.textMuted }}> d</span>
                  </div>
                  <StepButton label={`Mais um dia em ${n}`} disabled={free <= 0} onClick={() => bump(n, 1)}>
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
      {free <= 0 && <div style={{ fontSize: 12.5, color: t.textMuted, marginTop: 10 }}>Para dar mais dias a um tema, tire de outro com o −. Os dias da revisão geral (10%) não podem ser usados.</div>}
    </>
  );

  const elapsed = allStudyDays.filter((d) => d < today).length;
  // Onde a pessoa está na barra: no meio do dia de hoje (se hoje é dia de estudo) ou no fim dos dias já feitos; no começo, a barra fica no começo.
  const progress = allTotal > 0 ? Math.min(100, ((elapsed + (allStudyDays.includes(today) ? 0.5 : 0)) / allTotal) * 100) : 0;
  const examPassed = isDateStr(examDate) && examDate <= today;

  // Pergunta do último dia de cada tema: o primeiro cujo último dia já chegou e ainda não foi respondido.
  const pendingList = !examPassed ? pendingCheckins(plan, checkins, today) : [];
  const pending = pendingList[0] || null;
  const [detailTema, setDetailTema] = useState(null); // vindo da lista de vários temas: o tema que a pessoa quer dar mais dias
  const detail = pendingList.length > 1 ? pendingList.find((b) => b.tema === detailTema) || null : null;
  const openBlock = pendingList.length === 1 ? pending : detail; // o tema da pergunta aberta (um só pendente, ou o escolhido na lista)
  const doneThemes = plan.filter((b) => b.kind === "tema" && isDone(checkins, b.tema)).map((b) => b.tema);
  const saveNow = (over) => setSavedOk(saveSchedule(userId, { ...snapshot(true), ...over }));

  // O dia terminado vale uma vez só: guarda como concluído e avisa o EstudaApp.
  useEffect(() => {
    if (!studyResult) return;
    saveSchedule(userId, { ...snapshot(true), studyDone });
    onStudyResultUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const answer = (b, value, over = {}) => {
    const next = { ...checkins, [checkinKey(b)]: value };
    setCheckins(next);
    saveNow({ checkins: next, ...over });
  };
  // "Terminei" fica guardado pelo nome do tema: continua valendo mesmo que as datas do plano mudem depois.
  const answerYes = (b) => {
    const next = { ...checkins, [b.tema]: "sim" };
    setCheckins(next);
    saveNow({ checkins: next });
  };
  // Resposta da lista de vários temas: Sim fecha o tema; Não mantém o plano e a pergunta volta nos próximos dias.
  const answerMany = (items) => {
    const next = { ...checkins };
    for (const { block, done } of items) next[done ? block.tema : checkinKey(block)] = done ? "sim" : `nao:${today}`;
    setCheckins(next);
    saveNow({ checkins: next });
  };
  const answerSkip = (b) => {
    setDetailTema(null);
    answer(b, `nao:${today}`); // ainda não terminou: o plano fica e a pergunta volta nos próximos dias
  };
  // Usar dias extras: primeiro os dias livres, depois a reserva travada de 10%.
  const answerExtra = (b, n, nextDays) => {
    setDetailTema(null);
    const used = extraUsed + Math.max(0, n - Math.max(0, free));
    setExtraUsed(used);
    setDaysEdit(nextDays);
    answer(b, `+${n}`, { extraUsed: used, daysEdit: nextDays });
  };
  // Remanejar: o tema ganha n dias e os temas que ainda faltam perdem n no total; a revisão geral não muda.
  const answerShift = (b, n, nextDays) => {
    setDetailTema(null);
    setDaysEdit(nextDays);
    answer(b, `+${n}`, { daysEdit: nextDays });
  };

  const renderPlan = () => (
    <>
      {examPassed ? (
        <div style={{ ...card, color: t.textMuted, fontSize: 13.5, lineHeight: 1.5 }}>A data da prova deste cronograma já passou. Toque em &quot;Refazer do zero&quot; para montar um novo.</div>
      ) : (
        <>
          {pendingList.length > 1 && (
            <div hidden={!!detail}>
              <ScheduleCheckinList blocks={pendingList} onConfirm={answerMany} onMoreDays={(b) => setDetailTema(b.tema)} />
            </div>
          )}
          {openBlock && (
            <ScheduleCheckin
              key={`${checkinKey(openBlock)}${detail ? "-d" : ""}`}
              block={openBlock}
              again={notFinished(checkins[checkinKey(openBlock)])}
              startAsking={!!detail}
              onBack={() => setDetailTema(null)}
              today={today}
              plan={plan}
              order={order}
              days={days}
              studyDays={studyDays}
              volumes={planVolumes}
              extraDays={reviewTotal}
              doneThemes={doneThemes}
              onYes={() => answerYes(openBlock)}
              onSkip={() => answerSkip(openBlock)}
              onExtra={(n, nextDays) => answerExtra(openBlock, n, nextDays)}
              onShift={(n, nextDays) => answerShift(openBlock, n, nextDays)}
            />
          )}
          <div style={{ ...card, marginBottom: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <Stat label={manyExams ? "PRIMEIRA PROVA" : activeExams.length ? `PROVA · ${activeExams[0].toUpperCase()}` : "PROVA"} value={`${formatDay(examDate)}/${examDate.slice(2, 4)}`} />
              <Stat label="DIAS DE ESTUDO" value={String(allTotal)} sub={weekdaysText(weekdays)} inline />
            </div>
            <div style={{ position: "relative", marginTop: 16 }}>
              <div style={{ display: "flex", height: 16, borderRadius: 999, overflow: "hidden", background: t.surfaceAlt }} aria-hidden="true">
                {plan.map((b) =>
                  b.kind === "revisao" ? (
                    <div key={b.tema + b.start} style={{ flex: b.days, background: t.textMuted, minWidth: 2 }} />
                  ) : (
                    <div key={b.tema + b.start} style={{ flex: b.days, display: "flex", minWidth: 2 }}>
                      <div style={{ flex: b.contentDays, background: colorOf[b.tema] }} />
                      {b.reviewDays > 0 && <div style={{ flex: b.reviewDays, background: colorOf[b.tema], opacity: 0.45 }} />}
                    </div>
                  )
                )}
              </div>
              {allTotal > 0 && (
                <div
                  aria-hidden="true"
                  data-testid="cron-progresso"
                  style={{
                    position: "absolute",
                    top: -5,
                    bottom: -5,
                    left: `clamp(0px, calc(${progress}% - 2px), calc(100% - 4px))`,
                    width: 4,
                    background: t.text,
                    borderRadius: 3,
                    boxShadow: `0 0 0 1.5px ${t.surface}`,
                  }}
                />
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: t.textMuted, marginTop: 6 }}>
              <span>{formatDay(allStudyDays[0] || startDate)}</span>
              <span>{elapsed > 0 ? `Hoje: dia ${Math.min(elapsed + 1, allTotal)} de ${allTotal}` : "Começa hoje"}</span>
              <span>{formatDay(allStudyDays[allStudyDays.length - 1] || examDate)}</span>
            </div>
          </div>

          <div role="tablist" aria-label="Ver o cronograma" style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            {[
              ["calendario", "Calendário"],
              ["ordem", "Ordem"],
            ].map(([id, label]) => {
              const on = planTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`cron-tab-${id}`}
                  aria-selected={on}
                  aria-controls={`cron-panel-${id}`}
                  onClick={() => setPlanTab(id)}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    borderRadius: 12,
                    border: `1.5px solid ${on ? t.primary : t.border}`,
                    background: on ? t.primarySoft : t.surfaceAlt,
                    color: on ? t.primary : t.textMuted,
                    fontFamily: "inherit",
                    fontSize: 14.5,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* As duas seções ficam montadas: trocar de aba não perde o mês nem o dia escolhidos no calendário. */}
          <div role="tabpanel" id="cron-panel-calendario" aria-labelledby="cron-tab-calendario" hidden={planTab !== "calendario"}>
            <PlanCalendar plan={plan} colorOf={colorOf} today={today} startDate={startDate} examDate={examDate} weekdays={weekdays} onStudy={onStartStudy ? startDayQuestions : null} studyBusy={studyBusy} studyMsg={studyMsg} resume={resumeStudy} onContinue={onContinueStudy} studyDone={studyDone} focusDay={focusDay} flashcardsOn={flashcardsOn} />
          </div>

          <div role="tabpanel" id="cron-panel-ordem" aria-labelledby="cron-tab-ordem" hidden={planTab !== "ordem"}>
          <div style={{ fontSize: 13, color: t.textMuted, lineHeight: 1.5, margin: "0 0 10px" }}>
            Ordem em que você vai estudar os temas, com as datas de cada bloco. Para mudar a ordem ou os dias, toque em &quot;Editar o cronograma&quot;.
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {plan.map((b, i) => {
              const color = b.kind === "revisao" ? t.textMuted : colorOf[b.tema];
              const answered = checkins[checkinKey(b)];
              const finished = isDone(checkins, b.tema); // a pessoa disse que terminou o tema
              const unfinished = !finished && notFinished(answered); // disse que ainda não terminou: continua valendo até dizer que sim
              const now = b.start <= today && today <= b.end && !finished && !unfinished;
              const past = (b.end < today && !unfinished) || finished;
              return (
                <div key={b.tema + b.start} style={{ ...card, padding: "12px 14px", display: "flex", gap: 12, opacity: past ? 0.6 : 1, borderColor: now ? color : t.border }}>
                  <div style={{ width: 5, borderRadius: 999, background: color, flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                      <div style={{ fontSize: 15, fontWeight: 700, color: t.text, overflowWrap: "anywhere" }}>
                        {b.kind === "tema" ? `${i + 1}. ${b.tema}` : b.tema}
                      </div>
                      {(now || past || unfinished) && (
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: unfinished ? t.amber : now ? color : t.textMuted, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 3 }}>
                          {past ? <Check size={13} /> : null}
                          {unfinished ? "Falta terminar" : now ? "Agora" : "Concluído"}
                        </div>
                      )}
                    </div>
                    <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>
                      {formatDay(b.start)} → {formatDay(b.end)} · {plural(b.days, "dia", "dias")}
                    </div>
                    {b.kind === "tema" ? (
                      <>
                        <div style={{ fontSize: 12.5, color: t.text, marginTop: 6, lineHeight: 1.45 }}>
                          ≈ {plural(b.perDayQuestions, "questão", "questões")}
                          {flashcardsOn ? ` e ${plural(b.perDayFlashcards, "flashcard", "flashcards")}` : ""} por dia de estudo
                        </div>
                        {b.reviewDays > 0 ? (
                          <div style={{ fontSize: 12.5, color: t.textMuted, marginTop: 3, lineHeight: 1.45 }}>
                            Revisão do tema: {b.reviewStart === b.end ? formatDay(b.end) : `${formatDay(b.reviewStart)} → ${formatDay(b.end)}`} ({plural(b.reviewDays, "dia", "dias")})
                          </div>
                        ) : (
                          b.days > 1 && (
                            <div style={{ fontSize: 12.5, color: t.textMuted, marginTop: 3, lineHeight: 1.45 }}>Bloco curto: use o último dia para revisar o tema.</div>
                          )
                        )}
                      </>
                    ) : (
                      <div style={{ fontSize: 12.5, color: t.text, marginTop: 6, lineHeight: 1.45 }}>
                        {reserveOn
                          ? "Revisão geral e dias extras: se o estudo atrasar, use estes dias para recuperar. O que sobrar, use para revisar os temas em que mais errou e fazer sessões com todos os temas."
                          : "Dias livres (você tirou de alguns temas): use para recuperar dias perdidos ou revisar os temas em que mais errou."}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
        {!examPassed && (
          <PrimaryButton full variant="ghost" onClick={() => setConfirm("editar")}>
            Editar o cronograma
          </PrimaryButton>
        )}
        <PrimaryButton full variant="ghost" onClick={() => setConfirm("refazer")}>
          Refazer do zero
        </PrimaryButton>
      </div>
      {confirm === "editar" && (
        <ConfirmDialog
          title="Editar o cronograma?"
          text="O que já passou fica como está e continua contando. A partir de hoje, o plano refaz só o que ainda falta, com o que você mudar."
          confirmLabel="Editar"
          onCancel={closeConfirm}
          onConfirm={() => {
            setConfirm(null);
            edit();
          }}
        />
      )}
      {confirm === "refazer" && (
        <ConfirmDialog
          title="Refazer do zero?"
          text="O cronograma atual será apagado, com as suas escolhas e os dias concluídos, e você começa um novo."
          confirmLabel="Refazer do zero"
          danger
          onCancel={closeConfirm}
          onConfirm={() => {
            setConfirm(null);
            restart();
          }}
        />
      )}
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
        <h2 style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted, margin: "0 0 14px" }}>
          Passo {step + 1} de {STEPS.length} · {STEPS[step]}
        </h2>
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

// Lista de provas no mesmo estilo das listas do cadastro (abre o seletor do aparelho). Com value "", mostra o texto de `placeholder`
// e, ao escolher uma prova, chama onChange; com uma prova escolhida, troca por outra da lista.
function ExamSelect({ label, value, placeholder, plain, options, onChange }) {
  const t = useT();
  const [focus, setFocus] = useState(false);
  // O nome da prova aparece em letra menor (14px) numa caixa de enfeite; a lista de verdade fica por cima, transparente e em 16px,
  // porque no iPhone uma lista com letra menor que 16px faz a tela dar zoom ao tocar.
  return (
    <div
      style={{
        position: "relative",
        flex: 1,
        minWidth: 0,
        minHeight: 44,
        display: "flex",
        alignItems: "center",
        padding: "0 40px 0 14px",
        borderRadius: 12,
        border: `1px solid ${focus ? t.primary : t.border}`,
        background: t.surfaceAlt,
        boxSizing: "border-box",
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 600, color: value || plain ? t.text : t.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value || placeholder}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, fontSize: 16, cursor: "pointer", appearance: "none", WebkitAppearance: "none", border: "none", background: "transparent" }}
      >
        {value === "" && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o} value={o} style={{ color: "#101B3D" }}>
            {o}
          </option>
        ))}
      </select>
      <ChevronDown size={16} color={t.textMuted} aria-hidden="true" style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
    </div>
  );
}

// Botão largo no estilo "ghost", com o texto quebrando em duas linhas se precisar (nomes de tema longos).
function WideButton({ children, onClick, disabled }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        width: "100%",
        fontFamily: "inherit",
        fontWeight: 600,
        fontSize: 15,
        lineHeight: 1.3,
        padding: "12px 16px",
        borderRadius: 12,
        background: "transparent",
        color: t.text,
        border: `1.5px solid ${t.border}`,
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.6 : 1,
        textAlign: "center",
        whiteSpace: "normal",
      }}
    >
      {children}
    </button>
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

function Stat({ label, value, sub, inline = false }) {
  const t = useT();
  const subStyle = { fontSize: 12.5, color: t.textMuted };
  return (
    <div>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: t.textMuted, letterSpacing: 0.3 }}>{label}</div>
      {/* inline: o texto pequeno vai ao lado do valor, na mesma linha; sem sub, não ocupa linha nenhuma */}
      <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 8 }}>
        <span style={{ fontSize: 24, fontWeight: 800, color: t.text, lineHeight: 1.2 }}>{value}</span>
        {sub && inline && <span style={subStyle}>{sub}</span>}
      </div>
      {sub && !inline && <div style={subStyle}>{sub}</div>}
    </div>
  );
}

// Nome curto do tema para caber na célula do calendário: a primeira palavra com 4 letras ou mais, cortada em 6.
const shortName = (name) => {
  const words = name.split(/\s+/);
  const w = words.find((x) => x.replace(/[.,]/g, "").length >= 4) || words[0];
  return w.length > 6 ? `${w.slice(0, 5)}.` : w;
};
const WEEK_HEAD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// Calendário do plano: um mês por vez (começa no mês atual e vai até o mês da prova), com o tema de cada dia de estudo.
// Cor cheia = conteúdo novo; listrado = revisão do próprio tema; cinza = revisão geral e dias extras.
function PlanCalendar({ plan, colorOf, today, startDate, examDate, weekdays, onStudy, studyBusy, studyMsg, resume, onContinue, studyDone = {}, focusDay = null, flashcardsOn = false }) {
  const t = useT();
  const map = useMemo(() => planDayMap(plan), [plan]);
  const minMonth = monthOf(startDate);
  const maxMonth = monthOf(examDate);
  const [month, setMonth] = useState(() => {
    const m = focusDay && focusDay >= startDate && focusDay <= examDate ? monthOf(focusDay) : monthOf(today);
    return m < minMonth ? minMonth : m > maxMonth ? maxMonth : m;
  });
  const [selected, setSelected] = useState(focusDay); // ao voltar das questões do dia, abre nesse dia
  const cells = useMemo(() => monthGrid(month), [month]);
  // Dias de estudo em ordem, para achar o próximo dia que ainda não foi feito (sugestão de adiantar).
  const sortedDays = useMemo(() => Object.keys(map).sort(), [map]);
  const nextTodo = (d) => sortedDays.find((x) => x > d && map[x].kind !== "revisao" && !studyDone[x]) || null;
  // Tema com todos os dias de conteúdo feitos (o previsto para ele está completo): sobram só os dias até a revisão, para fazer extras.
  const themeComplete = (block) => block.kind === "tema" && block.contentDays > 0 && block.dates.slice(0, block.contentDays).every((d) => studyDone[d]);
  // O último tema já todo feito cujo período ainda não acabou (a pessoa está adiantada): é dele que se oferecem extras nos dias de folga.
  const aheadBlock = plan.filter((b) => b.kind === "tema" && !b.frozen && b.end >= today && themeComplete(b)).pop() || null;
  const inMonth = cells.filter(Boolean);
  const shown = selected && inMonth.includes(selected) ? selected : inMonth.includes(today) ? today : inMonth.find((d) => map[d]) || inMonth[0];
  const info = map[shown];
  const colorFor = (item) => (item.kind === "revisao" ? t.textMuted : colorOf[item.tema]);
  const kindText = (item) =>
    item.kind === "tema" ? "Conteúdo novo" : item.kind === "revisao-tema" ? "Revisão e consolidação do tema" : "Revisão geral e dias extras";

  return (
    <div style={{ background: t.surface, border: `1px solid ${t.border}`, borderRadius: 16, padding: 14, marginBottom: 6 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
        <StepButton label="Mês anterior" disabled={month <= minMonth} onClick={() => setMonth(addMonths(month, -1))}>
          <ChevronLeft size={18} />
        </StepButton>
        <div aria-live="polite" style={{ fontSize: 16, fontWeight: 800, color: t.text }}>
          {monthLabel(month).replace(/^./, (c) => c.toUpperCase())}
        </div>
        <StepButton label="Próximo mês" disabled={month >= maxMonth} onClick={() => setMonth(addMonths(month, 1))}>
          <ChevronRight size={18} />
        </StepButton>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4, marginBottom: 4 }} aria-hidden="true">
        {WEEK_HEAD.map((w) => (
          <div key={w} style={{ textAlign: "center", fontSize: 10.5, fontWeight: 700, color: t.textMuted }}>
            {w}
          </div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>
        {cells.map((d, i) => {
          if (!d) return <div key={`b${i}`} />;
          const item = map[d];
          const isToday = d === today;
          const isExam = d === examDate;
          const isShown = d === shown;
          const color = item ? colorFor(item) : null;
          const outside = d < startDate || d > examDate;
          return (
            <button
              key={d}
              type="button"
              onClick={() => setSelected(d)}
              aria-pressed={isShown}
              aria-label={`${formatDay(d)}${item ? `, ${item.tema}, ${kindText(item)}` : isExam ? ", dia da prova" : ", sem estudo"}${studyDone[d] ? ", questões concluídas" : ""}`}
              style={{
                position: "relative",
                minHeight: 58,
                minWidth: 0,
                padding: "5px 2px 3px",
                borderRadius: 10,
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 2,
                cursor: "pointer",
                fontFamily: "inherit",
                background: t.surfaceAlt,
                border: `${isToday || isShown ? 2 : 1}px solid ${isToday ? t.primary : isShown ? t.text : t.border}`,
                opacity: outside ? 0.4 : 1,
              }}
            >
              {item && (
                <>
                  <span
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: item.kind === "revisao-tema" ? `repeating-linear-gradient(135deg, ${color} 0 3px, transparent 3px 7px)` : color,
                      opacity: item.kind === "tema" ? 0.3 : item.kind === "revisao-tema" ? 0.35 : 0.25,
                    }}
                  />
                  <span aria-hidden="true" style={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, background: color }} />
                </>
              )}
              <span style={{ position: "relative", fontSize: 12.5, fontWeight: 800, color: item || isExam ? t.text : t.textMuted }}>{Number(d.slice(8))}</span>
              {item && (
                <span style={{ position: "relative", maxWidth: "100%", fontSize: 9.5, fontWeight: 700, lineHeight: 1.1, color: t.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {item.kind === "revisao" ? "Revisão" : shortName(item.tema)}
                </span>
              )}
              {isExam && <span style={{ position: "relative", fontSize: 9.5, fontWeight: 800, color: t.red }}>Prova</span>}
              {studyDone[d] && <Check size={11} aria-hidden="true" style={{ position: "absolute", top: 5, right: 4, color: t.text }} />}
            </button>
          );
        })}
      </div>

      <div aria-live="polite" style={{ marginTop: 12, padding: "10px 12px", borderRadius: 12, background: t.surfaceAlt, border: `1px solid ${t.border}` }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: t.textMuted }}>{formatDayWeek(shown)}</div>
        {info ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
              <span style={{ width: 10, height: 10, borderRadius: 999, background: colorFor(info), flexShrink: 0 }} />
              <span style={{ fontSize: 15, fontWeight: 800, color: t.text, overflowWrap: "anywhere" }}>{info.tema}</span>
            </div>
            <div style={{ fontSize: 13, color: t.textMuted, marginTop: 2 }}>{kindText(info)}</div>
            {info.kind === "tema" && (
              <div style={{ fontSize: 13, color: t.text, marginTop: 4 }}>
                ≈ {plural(info.block.perDayQuestions, "questão", "questões")}
                {flashcardsOn ? ` e ${plural(info.block.perDayFlashcards, "flashcard", "flashcards")}` : ""} hoje
              </div>
            )}
            {onStudy && (info.kind === "tema" || info.kind === "revisao-tema") && (
              <div style={{ marginTop: 10 }}>
                {resume && resume.day === shown && resume.tema === info.tema ? (
                  <PrimaryButton full onClick={onContinue}>
                    Continuar ({resume.answered} de {resume.total})
                  </PrimaryButton>
                ) : studyDone[shown] ? (
                  <>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 800, color: t.green }}>
                      <Check size={16} /> Questões do dia concluídas
                    </div>
                    {/* Todos os dias de conteúdo do tema já foram feitos: nos dias que restam (de hoje em diante) dá para fazer mais, como extra. */}
                    {info.kind === "tema" && shown >= today && themeComplete(info.block) && (
                      <div style={{ marginTop: 10 }}>
                        <WideButton disabled={studyBusy} onClick={() => onStudy(info, shown)}>
                          {studyBusy ? "Montando…" : flashcardsOn ? "Fazer questões e flashcards extras" : "Fazer questões extras"}
                        </WideButton>
                      </div>
                    )}
                    {nextTodo(shown) && (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: 13, color: t.textMuted, marginBottom: 6 }}>Quer adiantar o próximo dia?</div>
                        <WideButton disabled={studyBusy} onClick={() => onStudy(map[nextTodo(shown)], nextTodo(shown))}>
                          {studyBusy ? "Montando…" : `Adiantar ${map[nextTodo(shown)].tema} (${formatDayWeek(nextTodo(shown)).replace(/ \d{4}$/, "")})`}
                        </WideButton>
                      </div>
                    )}
                  </>
                ) : (
                  <PrimaryButton full disabled={studyBusy} onClick={() => onStudy(info, shown)}>
                    {studyBusy ? "Montando…" : flashcardsOn ? "Fazer questões e flashcards" : "Fazer questões"}
                  </PrimaryButton>
                )}
                {studyMsg && (
                  <div role="alert" style={{ fontSize: 12.5, color: t.textMuted, marginTop: 8, lineHeight: 1.45 }}>
                    {studyMsg}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ fontSize: 13.5, color: t.text, marginTop: 4, lineHeight: 1.45 }}>
              {shown === examDate
                ? "Dia da prova."
                : shown < startDate
                  ? "Antes do início do cronograma."
                  : shown > examDate
                    ? "Depois da prova."
                    : shown >= today
                      ? "Dia sem estudo, mas você pode adiantar os próximos dias!"
                      : "Dia sem estudo."}
            </div>
            {/* Dia de folga de hoje em diante: dá para adiantar o próximo dia de estudo ou, se um tema já foi todo feito (adiantado), fazer extras dele. */}
            {onStudy && shown >= today && shown >= startDate && shown < examDate && (
              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                {resume && resume.day === shown ? (
                  <PrimaryButton full onClick={onContinue}>
                    Continuar ({resume.answered} de {resume.total})
                  </PrimaryButton>
                ) : (
                  <>
                    {nextTodo(shown) && (
                      <WideButton disabled={studyBusy} onClick={() => onStudy(map[nextTodo(shown)], nextTodo(shown))}>
                        {studyBusy ? "Montando…" : `Adiantar ${map[nextTodo(shown)].tema} (${formatDayWeek(nextTodo(shown)).replace(/ \d{4}$/, "")})`}
                      </WideButton>
                    )}
                    {aheadBlock && (
                      <WideButton disabled={studyBusy} onClick={() => onStudy({ tema: aheadBlock.tema, kind: "tema", block: aheadBlock }, shown)}>
                        {studyBusy ? "Montando…" : `${flashcardsOn ? "Fazer questões e flashcards extras" : "Fazer questões extras"} de ${aheadBlock.tema}`}
                      </WideButton>
                    )}
                  </>
                )}
                {studyMsg && (
                  <div role="alert" style={{ fontSize: 12.5, color: t.textMuted, lineHeight: 1.45 }}>
                    {studyMsg}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
