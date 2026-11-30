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
// Parte dos dias de estudo que sobra no fim para a revisão geral (a pessoa pode mexer: os dias que sobram viram revisão).
export const REVIEW_SHARE = 0.1;
export const MIN_DAYS_FOR_REVIEW = 30;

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
// peso = tempo de conteúdo do tema x fator do conhecimento (de 1,5 para quem não sabe nada a 0,5 para quem domina).
export function themeWeight(volume, knowledge) {
  const effort = Math.max((volume?.questions || 0) * MIN_PER_QUESTION + (volume?.flashcards || 0) * MIN_PER_FLASHCARD, MIN_THEME_EFFORT);
  const k = Math.min(100, Math.max(0, knowledge ?? DEFAULT_KNOWLEDGE));
  return effort * (1.5 - k / 100);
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

export const defaultReserve = (totalDays) => (totalDays >= MIN_DAYS_FOR_REVIEW ? Math.max(3, Math.round(totalDays * REVIEW_SHARE)) : 0);

// Distribuição automática: { [tema]: dias }. O que não vai para os temas (reserva) fica para a revisão geral.
export function autoDays(themes, volumes, knowledge, totalDays) {
  const reserve = defaultReserve(totalDays);
  const weights = themes.map((t) => themeWeight(volumes[t], knowledge[t]));
  const days = allocateDays(weights, totalDays - reserve);
  return Object.fromEntries(themes.map((t, i) => [t, days[i]]));
}

// Ordem sugerida: o tema de maior peso (mais conteúdo e menos conhecimento) primeiro; empate em ordem alfabética.
export function recommendOrder(themes, volumes, knowledge) {
  return [...themes]
    .map((t) => [t, themeWeight(volumes[t], knowledge[t])])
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

// Monta os blocos: cada tema ocupa os próximos `dias` dias de estudo, na ordem; o que sobrar é a revisão geral.
export function buildPlan({ order, days, studyDays, volumes }) {
  let cursor = 0;
  const blocks = [];
  for (const tema of order) {
    const n = Math.max(0, days[tema] || 0);
    if (!n) continue;
    const slice = studyDays.slice(cursor, cursor + n);
    cursor += n;
    if (!slice.length) break;
    const questions = volumes[tema]?.questions || 0;
    const flashcards = volumes[tema]?.flashcards || 0;
    blocks.push({
      tema,
      kind: "tema",
      days: slice.length,
      start: slice[0],
      end: slice[slice.length - 1],
      questions,
      flashcards,
      perDayQuestions: Math.ceil(questions / slice.length),
      perDayFlashcards: Math.ceil(flashcards / slice.length),
    });
  }
  const rest = studyDays.slice(cursor);
  if (rest.length) blocks.push({ tema: "Revisão geral", kind: "revisao", days: rest.length, start: rest[0], end: rest[rest.length - 1], questions: 0, flashcards: 0 });
  return blocks;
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
