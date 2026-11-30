// Cronograma anual (protótipo, só para a conta administradora). Aqui ficam as contas, sem tela e sem banco:
// datas em "AAAA-MM-DD" (sempre em UTC, para o fuso do aparelho não mexer no dia), pesos dos temas, distribuição dos dias
// de estudo, ordem sugerida e montagem do cronograma. A tela é components/screens/ScheduleScreen.jsx.

// Quanto tempo de estudo cada item de conteúdo pede, em minutos: uma questão (ler, responder e conferir o comentário)
// e um flashcard. Só servem para comparar um tema com outro: o tema com mais conteúdo recebe mais dias.
export const MIN_PER_QUESTION = 3;
export const MIN_PER_FLASHCARD = 0.5;
// Tema sem nenhum conteúdo ainda conta como meia hora, para não ficar com peso zero.
const MIN_THEME_EFFORT = 30;

export const DEFAULT_KNOWLEDGE = 30; // 0 a 100
export const MIN_DAYS_PER_THEME = 2;
// 10% do total de dias de estudo ficam TRAVADOS no fim para a revisão geral. Servem também de dias extras caso o estudo
// atrase: a pessoa recupera ali. Ela não consegue gastar esses dias nos temas (a menos que desligue a reserva).
export const REVIEW_SHARE = 0.1;
// Dentro de cada tema, 5% do tempo dele é revisão e consolidação do próprio tema, nos últimos dias do bloco.
export const THEME_REVIEW_SHARE = 0.05;

export const WEEKDAYS = [
  { value: 1, short: "Seg", long: "segunda" },
  { value: 2, short: "Ter", long: "terça" },
  { value: 3, short: "Qua", long: "quarta" },
  { value: 4, short: "Qui", long: "quinta" },
  { value: 5, short: "Sex", long: "sexta" },
  { value: 6, short: "Sáb", long: "sábado" },
  { value: 0, short: "Dom", long: "domingo" },
];
export const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5];
export const DEFAULT_DAYS_PER_WEEK = 5;

// A pessoa escolhe QUANTOS dias por semana estuda (1 a 7); o app escolhe quais, espalhando-os pela semana:
// 1 sáb · 2 qua e sáb · 3 seg, qua e sex · 4 seg, ter, qui e sex · 5 seg a sex · 6 seg a sáb · 7 todos.
const WEEKDAYS_BY_COUNT = { 1: [6], 2: [3, 6], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };
export const weekdaysForCount = (n) => WEEKDAYS_BY_COUNT[Math.min(7, Math.max(1, Math.round(Number(n)) || DEFAULT_DAYS_PER_WEEK))];

export function knowledgeLabel(k) {
  if (k < 15) return "Nunca estudei";
  if (k < 35) return "Pouco";
  if (k < 60) return "Razoável";
  if (k < 85) return "Bom";
  return "Domino";
}

/* ---- Datas ---- */
const DAY_MS = 86400000;
const toUtc = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDaysStr = (s, n) => fromUtc(toUtc(s) + n * DAY_MS);
export const diffDays = (a, b) => Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
export const weekdayOf = (s) => new Date(toUtc(s)).getUTCDay(); // 0 = domingo
export const isDateStr = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const WEEKDAY_SHORT_LOWER = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const formatDay = (s) => {
  const [, m, d] = s.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};
export const formatDayYear = (s) => `${formatDay(s)} ${s.slice(0, 4)}`;
export const formatDayWeek = (s) => `${WEEKDAY_SHORT_LOWER[weekdayOf(s)]}, ${formatDayYear(s)}`;

// Dias de estudo: do dia de hoje (conta) até o dia anterior à prova, só nos dias da semana escolhidos.
export function listStudyDays(today, exam, weekdays) {
  if (!isDateStr(today) || !isDateStr(exam)) return [];
  const n = diffDays(today, exam);
  const out = [];
  for (let i = 0; i < n; i++) {
    const day = addDaysStr(today, i);
    if (weekdays.includes(weekdayOf(day))) out.push(day);
  }
  return out;
}

/* ---- Pesos e dias por tema ---- */
// volumes[tema] = { questions, flashcards }; knowledge[tema] = 0 a 100.
// Peso de cada tema = parte do conteúdo dele x fator do conhecimento (de 1,5 para quem não sabe nada a 0,5 para quem domina).
// A parte do conteúdo é o tempo de estudo do tema (questões e flashcards) dividido pelo total.
//
// Com uma prova do banco escolhida (examCounts[tema] = questões dessa prova em cada tema), a parte do tema mistura o
// conteúdo com a incidência na prova: quanto mais questões a prova tem no banco, mais o plano confia nela (até 75%); o
// resto vem do tamanho do conteúdo. Por isso um tema sem nenhuma questão nessa prova ainda recebe um tempo mínimo
// (no mínimo 25% do que o conteúdo dele pediria, e ao menos MIN_DAYS_PER_THEME dias na divisão).
export const EXAM_MAX_TRUST = 0.75;
export const EXAM_TRUST_K = 50; // com 50 questões da prova no banco, a confiança é de 50%
export const examTrust = (total) => (total > 0 ? Math.min(EXAM_MAX_TRUST, total / (total + EXAM_TRUST_K)) : 0);

export function themeWeights(themes, volumes, knowledge, examCounts = null) {
  const effort = themes.map((t) => Math.max((volumes[t]?.questions || 0) * MIN_PER_QUESTION + (volumes[t]?.flashcards || 0) * MIN_PER_FLASHCARD, MIN_THEME_EFFORT));
  const totalEffort = effort.reduce((a, b) => a + b, 0) || 1;
  const examTotal = examCounts ? themes.reduce((sum, t) => sum + (examCounts[t] || 0), 0) : 0;
  const trust = examTrust(examTotal);
  return themes.map((t, i) => {
    const content = effort[i] / totalEffort;
    const exam = examTotal > 0 ? (examCounts[t] || 0) / examTotal : 0;
    const share = (1 - trust) * content + trust * exam;
    const k = Math.min(100, Math.max(0, knowledge[t] ?? DEFAULT_KNOWLEDGE));
    return share * (1.5 - k / 100);
  });
}

// Reparte `total` dias entre os pesos (maior resto), com um mínimo por tema quando os dias dão para isso.
export function allocateDays(weights, total, minDays = MIN_DAYS_PER_THEME) {
  const n = weights.length;
  if (!n || total <= 0) return weights.map(() => 0);
  const min = total >= n * minDays ? minDays : total >= n ? 1 : 0;
  const rest = total - min * n;
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (rest * w) / sum);
  const days = raw.map(Math.floor);
  let left = rest - days.reduce((a, b) => a + b, 0);
  const byRemainder = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let j = 0; left > 0; j = (j + 1) % n, left--) days[byRemainder[j][1]] += 1;
  return days.map((d) => d + min);
}

// Dias travados para a revisão geral: 10% do total, arredondado (sem mínimo: com 4 dias de estudo ou menos dá 0).
export const lockedReserve = (totalDays) => Math.round(Math.max(0, totalDays) * REVIEW_SHARE);

// Dias de revisão do tema dentro de um bloco de `days` dias: 5%, arredondado. Blocos de menos de 10 dias dão 0
// (meio dia ou menos): a tela avisa para usar o último dia para revisar.
export const themeReviewDays = (days) => Math.round(Math.max(0, days) * THEME_REVIEW_SHARE);

// Distribuição automática: { [tema]: dias }. A reserva travada fica de fora, para a revisão geral.
// `reserve` = dias deixados de fora para a revisão geral (padrão: os 10% travados; 0 quando a pessoa desliga a reserva).
export function autoDays(themes, volumes, knowledge, totalDays, reserve = lockedReserve(totalDays), examCounts = null) {
  const weights = themeWeights(themes, volumes, knowledge, examCounts);
  const days = allocateDays(weights, totalDays - reserve);
  return Object.fromEntries(themes.map((t, i) => [t, days[i]]));
}

// Ordem sugerida: o tema de maior peso (mais conteúdo ou mais cobrado na prova, e menos conhecimento) primeiro; empate em ordem alfabética.
export function recommendOrder(themes, volumes, knowledge, examCounts = null) {
  const w = themeWeights(themes, volumes, knowledge, examCounts);
  return themes
    .map((t, i) => [t, w[i]])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);
}

// Mantém a ordem que a pessoa montou, tirando temas que sumiram e pondo no fim os que apareceram.
export function reconcileOrder(order, themes) {
  const known = new Set(themes);
  const kept = (order || []).filter((t) => known.has(t));
  const have = new Set(kept);
  return kept.concat(themes.filter((t) => !have.has(t)));
}

// Monta os blocos: cada tema ocupa os próximos `dias` dias de estudo, na ordem, e os últimos 5% deles (arredondado)
// são a revisão do próprio tema; o que sobrar no fim é a revisão geral (a reserva travada, mais os dias que a pessoa
// tirou dos temas). O ritmo por dia conta só os dias de conteúdo novo (os dias de revisão do tema não entram).
export function buildPlan({ order, days, studyDays, volumes }) {
  let cursor = 0;
  const blocks = [];
  for (const tema of order) {
    const n = Math.max(0, days[tema] || 0);
    if (!n) continue;
    const slice = studyDays.slice(cursor, cursor + n);
    cursor += n;
    if (!slice.length) break;
    const reviewDays = Math.min(themeReviewDays(slice.length), slice.length - 1);
    const contentDays = slice.length - reviewDays;
    const questions = volumes[tema]?.questions || 0;
    const flashcards = volumes[tema]?.flashcards || 0;
    blocks.push({
      tema,
      kind: "tema",
      days: slice.length,
      contentDays,
      reviewDays,
      dates: slice,
      start: slice[0],
      end: slice[slice.length - 1],
      reviewStart: reviewDays ? slice[contentDays] : null,
      questions,
      flashcards,
      perDayQuestions: Math.ceil(questions / contentDays),
      perDayFlashcards: Math.ceil(flashcards / contentDays),
    });
  }
  const rest = studyDays.slice(cursor);
  if (rest.length) {
    blocks.push({ tema: "Revisão geral", kind: "revisao", days: rest.length, contentDays: 0, reviewDays: rest.length, dates: rest, start: rest[0], end: rest[rest.length - 1], reviewStart: null, questions: 0, flashcards: 0 });
  }
  return blocks;
}

/* ---- Calendário ---- */
const MONTHS_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const monthOf = (s) => s.slice(0, 7);
export const addMonths = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
export const monthLabel = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} de ${y}`;
};
// Células do mês, de domingo a sábado: null antes do dia 1 e depois do último dia, para fechar as semanas.
export function monthGrid(ym) {
  const first = `${ym}-01`;
  const next = addMonths(ym, 1) + "-01";
  const count = diffDays(first, next);
  const cells = Array.from({ length: weekdayOf(first) }, () => null);
  for (let i = 0; i < count; i++) cells.push(addDaysStr(first, i));
  while (cells.length % 7) cells.push(null);
  return cells;
}
// Para cada dia de estudo do plano: o tema (ou a revisão geral) e o tipo do dia.
//   "tema" = conteúdo novo · "revisao-tema" = revisão e consolidação do tema · "revisao" = revisão geral e dias extras.
export function planDayMap(plan) {
  const map = {};
  for (const b of plan) {
    b.dates.forEach((date, i) => {
      map[date] = { tema: b.tema, kind: b.kind === "revisao" ? "revisao" : i < b.contentDays ? "tema" : "revisao-tema", block: b };
    });
  }
  return map;
}

// Conhecimento sugerido pelo desempenho no app (temaQuestionStats de lib/data/stats.js): só para temas com questões
// suficientes respondidas, para um acerto de poucas questões não enganar. Devolve { [tema]: 0 a 100 } em passos de 5.
export const MIN_ANSWERED_FOR_SUGGESTION = 5;
export function suggestKnowledge(temaQuestionStats) {
  const out = {};
  for (const s of temaQuestionStats || []) {
    if ((s.distinctAnswered || 0) < MIN_ANSWERED_FOR_SUGGESTION) continue;
    out[s.tema] = Math.min(100, Math.max(0, Math.round((s.accuracy || 0) / 5) * 5));
  }
  return out;
}

/* ---- Guardado no aparelho (protótipo: ainda não vai para o banco) ---- */
const storageKey = (userId) => `flashcardio_cronograma_v1_${userId}`;

export function loadSchedule(userId) {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    const data = raw ? JSON.parse(raw) : null;
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

export function saveSchedule(userId, data) {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function clearSchedule(userId) {
  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // sem armazenamento: nada a apagar
  }
}
