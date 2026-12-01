// Cronograma anual (protótipo, só para a conta administradora). Aqui ficam as contas, sem tela e sem banco:
// datas em "AAAA-MM-DD" (sempre em UTC, para o fuso do aparelho não mexer no dia), pesos dos temas, distribuição dos dias
// de estudo, ordem sugerida e montagem do cronograma. A tela é components/screens/ScheduleScreen.jsx.

// Quanto tempo de estudo cada item de conteúdo pede, em minutos: uma questão (ler, responder e conferir o comentário)
// e um flashcard. Só servem para comparar um tema com outro: o tema com mais conteúdo recebe mais dias.
export const MIN_PER_QUESTION = 3;
export const MIN_PER_FLASHCARD = 0.5;
// Tema sem nenhum conteúdo ainda conta como meia hora, para não ficar com peso zero.
const MIN_THEME_EFFORT = 30;

// Conhecimento prévio de cada tema, de 0 a 100 (na prova teste, é o percentual de acerto). Quem não informa nada começa em 0:
// estuda 100% dos dias que o tema pede.
export const DEFAULT_KNOWLEDGE = 0;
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

// Quanto do tempo total cada tema pede (soma 1), sem olhar o conhecimento da pessoa: são os "dias basais" do tema.
export function themeShares(themes, volumes, examCounts = null) {
  const effort = themes.map((t) => Math.max((volumes[t]?.questions || 0) * MIN_PER_QUESTION + (volumes[t]?.flashcards || 0) * MIN_PER_FLASHCARD, MIN_THEME_EFFORT));
  const totalEffort = effort.reduce((a, b) => a + b, 0) || 1;
  const examTotal = examCounts ? themes.reduce((sum, t) => sum + (examCounts[t] || 0), 0) : 0;
  const trust = examTrust(examTotal);
  return themes.map((t, i) => {
    const content = effort[i] / totalEffort;
    const exam = examTotal > 0 ? (examCounts[t] || 0) / examTotal : 0;
    return (1 - trust) * content + trust * exam;
  });
}

// Fator do conhecimento sobre os dias basais: quem não sabe nada (0) estuda 100% dos dias do tema; quem acertou tudo na
// prova teste (100) ainda estuda 50%. Os dias que sobram desse desconto vão para a revisão geral e os dias extras.
export const MIN_KNOWLEDGE_FACTOR = 0.5;
export const knowledgeFactor = (k) => 1 - (1 - MIN_KNOWLEDGE_FACTOR) * (Math.min(100, Math.max(0, k ?? DEFAULT_KNOWLEDGE)) / 100);

// Peso de cada tema para ordenar (mais conteúdo ou mais cobrado na prova, e menos conhecimento, primeiro).
export function themeWeights(themes, volumes, knowledge, examCounts = null) {
  const shares = themeShares(themes, volumes, examCounts);
  return themes.map((t, i) => shares[i] * knowledgeFactor(knowledge[t]));
}

// Reparte `total` dias entre os pesos (maior resto), com um mínimo por tema quando os dias dão para isso.
export const minDaysFor = (total, n, minDays = MIN_DAYS_PER_THEME) => (total >= n * minDays ? minDays : total >= n ? 1 : 0);

// Dias que um tema precisa no ritmo da pessoa: as questões dele (na prova escolhida) divididas pelas questões por dia, no mínimo 1.
export const needDays = (questions, perDay) => Math.max(1, Math.ceil((questions || 0) / Math.max(1, perDay || 1)));

// Mínimo de dias de cada tema (na ordem de `themes`): 2, ou 1 se as questões do tema cabem em um dia no ritmo da pessoa. Quanto mais
// questões por dia, menos temas precisam de 2 dias. Se nem esse mínimo cabe nos dias que há, cai para 1 dia (ou 0) para todos.
export function themeMinDays(themes, pool, perDay, total) {
  const wanted = themes.map((t) => Math.min(MIN_DAYS_PER_THEME, needDays(pool[t], perDay)));
  if (total >= wanted.reduce((a, b) => a + b, 0)) return wanted;
  return themes.map(() => minDaysFor(total, themes.length));
}
// Quantos dias, no mínimo, os temas pedem juntos nesse ritmo (para avisar quando os dias não bastam).
export const minDaysRequired = (themes, pool, perDay) => themes.reduce((sum, t) => sum + Math.min(MIN_DAYS_PER_THEME, needDays(pool[t], perDay)), 0);

// `minDays`: um número (o mesmo mínimo para todos) ou uma lista com o mínimo de cada tema.
export function allocateDays(weights, total, minDays = MIN_DAYS_PER_THEME) {
  const n = weights.length;
  if (!n || total <= 0) return weights.map(() => 0);
  const mins = Array.isArray(minDays) ? minDays : weights.map(() => minDaysFor(total, n, minDays));
  const rest = total - mins.reduce((a, b) => a + b, 0);
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (rest * w) / sum);
  const days = raw.map(Math.floor);
  let left = rest - days.reduce((a, b) => a + b, 0);
  const byRemainder = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let j = 0; left > 0; j = (j + 1) % n, left--) days[byRemainder[j][1]] += 1;
  return days.map((d, i) => d + mins[i]);
}

// Dias travados para a revisão geral: 10% do total, arredondado (sem mínimo: com 4 dias de estudo ou menos dá 0).
export const lockedReserve = (totalDays) => Math.round(Math.max(0, totalDays) * REVIEW_SHARE);
// Com muitos dias de estudo (mais de 100), a reserva de revisão geral é sempre feita; a pessoa só escolhe se quer a reserva nos planos mais curtos.
export const RESERVE_OPTIONAL_MAX_DAYS = 100;
export const reserveIsOptional = (totalDays) => totalDays <= RESERVE_OPTIONAL_MAX_DAYS;

// Dias de revisão do tema dentro de um bloco de `days` dias: 5%, arredondado. Blocos de menos de 10 dias dão 0
// (meio dia ou menos): a tela avisa para usar o último dia para revisar.
export const themeReviewDays = (days) => Math.round(Math.max(0, days) * THEME_REVIEW_SHARE);

// Distribuição automática: { [tema]: dias }. A reserva travada fica de fora, para a revisão geral.
// `reserve` = dias deixados de fora para a revisão geral (padrão: os 10% travados; 0 quando a pessoa desliga a reserva).
// 1) divide os dias (menos a reserva) entre os temas pelo conteúdo e pela prova: são os dias basais de cada tema;
// 2) aplica o conhecimento: cada tema fica com 50% a 100% dos seus dias basais (nunca abaixo do mínimo por tema);
// 3) os dias que sobram do passo 2 não são redistribuídos: viram revisão geral e dias extras no fim.
// `need` (opcional) = { pool: { tema: questões }, perDay }: o mínimo de cada tema passa a depender das questões por dia.
export function autoDays(themes, volumes, knowledge, totalDays, reserve = lockedReserve(totalDays), examCounts = null, need = null) {
  const available = totalDays - reserve;
  const mins = need ? themeMinDays(themes, need.pool, need.perDay, available) : themes.map(() => minDaysFor(available, themes.length));
  const base = allocateDays(themeShares(themes, volumes, examCounts), available, mins);
  return Object.fromEntries(themes.map((t, i) => [t, Math.min(base[i], Math.max(mins[i], Math.round(base[i] * knowledgeFactor(knowledge[t]))))]));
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
// Quantas questões por dia a pessoa quer fazer (ela escolhe nas configurações): é o teto de cada dia de conteúdo; o tema que tem menos
// questões que isso nos seus dias faz menos por dia.
export const QUESTIONS_PER_DAY = { min: 5, max: 100, step: 5, def: 30 };
export const cleanQuestionsPerDay = (n) => (Number.isInteger(n) && n >= QUESTIONS_PER_DAY.min && n <= QUESTIONS_PER_DAY.max ? n : QUESTIONS_PER_DAY.def);

// Flashcards por dia (se a pessoa quiser fazer flashcards): quantos por dia de conteúdo, no máximo.
export const FLASHCARDS_PER_DAY = { min: 5, max: 60, step: 5, def: 20 };
export const cleanFlashcardsPerDay = (n) => (Number.isInteger(n) && n >= FLASHCARDS_PER_DAY.min && n <= FLASHCARDS_PER_DAY.max ? n : FLASHCARDS_PER_DAY.def);

export function buildPlan({ order, days, studyDays, volumes, maxPerDay = 0, maxFlashPerDay = 0 }) {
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
      perDayQuestions: maxPerDay > 0 ? Math.min(maxPerDay, Math.ceil(questions / contentDays)) : Math.ceil(questions / contentDays),
      perDayFlashcards: maxFlashPerDay > 0 ? Math.min(maxFlashPerDay, Math.ceil(flashcards / contentDays)) : Math.ceil(flashcards / contentDays),
    });
  }
  const rest = studyDays.slice(cursor);
  if (rest.length) {
    blocks.push({ tema: "Revisão geral", kind: "revisao", days: rest.length, contentDays: 0, reviewDays: rest.length, dates: rest, start: rest[0], end: rest[rest.length - 1], reviewStart: null, questions: 0, flashcards: 0 });
  }
  return blocks;
}

/* ---- Editar o cronograma: o que já passou fica ---- */
// Ao editar, os dias que já passaram (antes de hoje) ficam como estão e continuam contando; só o que ainda falta é refeito a partir de hoje.
// Devolve os blocos congelados (cada bloco só com as datas antes de hoje; os que já estavam congelados seguem iguais), os temas concluídos
// (todo o bloco já passou e a pessoa não disse "ainda não terminei"; esses não voltam ao plano) e quantos dias cada tema em andamento já
// estudou (crédito: ele continua no plano, com esses dias a menos).
export function freezePlan(plan, today, checkins = {}) {
  const blocks = [];
  const done = new Set();
  const credit = {};
  for (const b of plan) {
    const past = b.dates.filter((d) => d < today);
    if (!past.length) continue;
    const full = past.length === b.dates.length;
    const content = Math.min(b.contentDays, past.length);
    const partial = b.frozen ? !!b.partial : !full;
    blocks.push({
      ...b,
      frozen: true,
      partial,
      dates: past,
      days: past.length,
      contentDays: content,
      reviewDays: past.length - content,
      start: past[0],
      end: past[past.length - 1],
      reviewStart: past.length > content ? past[content] : null,
    });
    if (b.kind !== "tema") continue;
    if (partial) credit[b.tema] = (credit[b.tema] || 0) + past.length;
    else if (!notFinished(checkins[checkinKey(b)])) done.add(b.tema);
  }
  // Um tema concluído não tem crédito a descontar.
  for (const t of done) delete credit[t];
  return { blocks, done: [...done], credit };
}

/* ---- Temas do cronograma ---- */
// Só entram no cronograma os temas que têm questões no banco. "Outros Temas" não é um tema (as questões dele precisam ser encaixadas nos
// temas de verdade) e um nome antigo com a mesma matéria é tratado como o tema certo. Devolve o nome do tema, ou null se não vale.
const THEME_ALIASES = { "Doenças Sistêmicas e Coração": "Dçs. Sistêmicas e Coração" };
export function studyTheme(name) {
  const n = String(name || "").trim();
  if (!n || /^outros?\s+temas?$/i.test(n)) return null;
  return THEME_ALIASES[n] || n;
}

/* ---- Questões do estudo ---- */
// Com prova escolhida, o estudo de cada tema usa só as questões dela ("não" a outras provas); se a pessoa quer questões de outras provas
// (para variar o jeito de cobrar), entra também uma parte extra delas. Tema sem nenhuma questão da prova fica sem questões (0) com "não",
// e com "sim" usa as de outras provas.
export const OTHER_EXAMS_SHARE = 0.25;
export function studyQuestions(bankCount, examCount, withOthers) {
  if (!(examCount > 0)) return withOthers ? bankCount : 0;
  if (!withOthers) return Math.min(examCount, bankCount);
  return Math.min(bankCount, examCount + Math.ceil(examCount * OTHER_EXAMS_SHARE));
}

// Questões do dia de um tema: as que a pessoa ainda não fez e as que fez e errou (as já acertadas ficam de fora). Em dia de conteúdo novo
// as inéditas vêm primeiro; em dia de revisão do tema, as erradas. `rows` = [{ id, instituicao }] do tema; `exams` = provas escolhidas
// (vazio = todas); com `withOthers`, cerca de 1 em cada 5 vem de outras provas. Devolve os ids em ordem de prioridade: quem chama
// pega os `n` primeiros que servirem (pulando anuladas) e, se faltar, segue na lista.
export function pickDayQuestions({ rows, exams = [], withOthers = false, answered, wrong, n, reviewDay = false, rand = Math.random }) {
  const shuffled = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  // Com prova escolhida, "minhas" = as dessa(s) prova(s) (pode ser nenhuma, se o tema não aparece nela); só entram as de outras provas
  // se a pessoa pediu (withOthers).
  const mine = exams.length ? rows.filter((r) => exams.includes(r.instituicao)) : rows;
  const others = exams.length ? rows.filter((r) => !exams.includes(r.instituicao)) : [];
  const ordered = (list) => {
    const fresh = shuffled(list.filter((r) => !answered.has(r.id)));
    const missed = shuffled(list.filter((r) => answered.has(r.id) && wrong.has(r.id)));
    return (reviewDay ? [...missed, ...fresh] : [...fresh, ...missed]).map((r) => r.id);
  };
  const mineIds = ordered(mine);
  const otherIds = withOthers ? ordered(others) : [];
  const take = Math.min(otherIds.length, Math.round((Math.max(0, n) * OTHER_EXAMS_SHARE) / (1 + OTHER_EXAMS_SHARE)));
  const head = shuffled([...mineIds.slice(0, Math.max(0, n - take)), ...otherIds.slice(0, take)]);
  return [...head, ...mineIds.slice(Math.max(0, n - take)), ...otherIds.slice(take)];
}

/* ---- Pergunta do último dia de cada tema ---- */
// Cada bloco de tema termina em um dia; a resposta fica guardada com esta chave (se o bloco mudar de fim, a pergunta volta no novo fim).
export const checkinKey = (b) => `${b.tema}|${b.end}`;

// Respostas guardadas: "sim" (terminou), "+N" (pediu N dias a mais; o tema ganha um novo último dia) e "nao:AAAA-MM-DD" (ainda não terminou e
// o plano ficou como estava, no dia indicado).
export const notFinished = (answer) => typeof answer === "string" && answer.startsWith("nao");

// "Terminei" vale para o tema (chave = o nome dele): continua valendo mesmo que as datas do plano mudem depois.
export const isDone = (checkins, tema) => checkins?.[tema] === "sim";

// Temas cujo último dia de estudo já chegou (hoje ou antes) e que ainda não foram respondidos, na ordem do plano. Quem respondeu
// "ainda não terminei" volta a ser perguntado nos dias seguintes, até dizer que terminou.
export function pendingCheckins(plan, checkins, today) {
  return plan.filter((b) => {
    if (b.kind !== "tema" || b.frozen || b.end > today || isDone(checkins, b.tema)) return false;
    const answer = checkins?.[checkinKey(b)];
    return !answer || (notFinished(answer) && answer.slice(4) < today);
  });
}
export const pendingCheckin = (plan, checkins, today) => pendingCheckins(plan, checkins, today)[0] || null;

// Quantos dias dá para tirar de uns temas (deixando pelo menos 1 dia em cada).
export const takeCapacity = (days, donors) => donors.reduce((sum, d) => sum + Math.max(0, (days[d] || 0) - 1), 0);

// Tira `n` dias dos temas `donors`, na proporção dos dias de cada um e sem deixar nenhum com menos de 1 dia. Devolve os dias de todos os
// temas depois da retirada, ou null se não há tanto para tirar.
export function takeDays(days, donors, n) {
  if (!Number.isInteger(n) || n < 0 || n > takeCapacity(days, donors)) return null;
  const out = { ...days };
  if (n === 0) return out;
  const cap = donors.map((d) => Math.max(0, (days[d] || 0) - 1));
  const total = donors.reduce((sum, d) => sum + (days[d] || 0), 0);
  const quota = donors.map((d) => (n * (days[d] || 0)) / total);
  const take = quota.map((q, i) => Math.min(cap[i], Math.floor(q)));
  let left = n - take.reduce((a, b) => a + b, 0);
  // O que sobrou vai de um em um, começando por quem tem a maior parte fracionária (e ainda pode dar).
  const byFraction = donors.map((_, i) => i).sort((a, b) => quota[b] - Math.floor(quota[b]) - (quota[a] - Math.floor(quota[a])) || cap[b] - cap[a] || a - b);
  while (left > 0) {
    let moved = false;
    for (const i of byFraction) {
      if (left <= 0) break;
      if (take[i] < cap[i]) {
        take[i] += 1;
        left -= 1;
        moved = true;
      }
    }
    if (!moved) return null;
  }
  donors.forEach((d, i) => {
    out[d] = (days[d] || 0) - take[i];
  });
  return out;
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

/* ---- Prova teste ---- */
// Prova de várias questões de vários temas, para medir o que a pessoa já sabe de cada tema. O percentual de acerto de cada
// tema vira o conhecimento dele (ver knowledgeFactor: quem acerta tudo ainda estuda 50% dos dias basais do tema).
export const TEST_SIZES = [50, 75, 100, 120];
export const TEST_RECOMMENDED = 120;
export const TEST_MIN_PER_QUESTION = 2; // só para avisar quanto tempo a prova leva

// Quantas questões de cada tema entram na prova: na proporção das questões que cada tema tem no banco (e, com uma prova do
// banco escolhida, misturada com a incidência dela, como no cálculo dos dias). Todo tema que tem questões entra com ao
// menos uma, quando o tamanho da prova dá; nenhum tema recebe mais questões do que tem. bankCounts[tema] = questões no banco.
export function testAllocation(themes, bankCounts, examCounts, total) {
  const out = Object.fromEntries(themes.map((t) => [t, 0]));
  const usable = themes.filter((t) => (bankCounts[t] || 0) > 0);
  if (!usable.length || total <= 0) return out;
  const bankTotal = usable.reduce((sum, t) => sum + bankCounts[t], 0);
  const examTotal = examCounts ? usable.reduce((sum, t) => sum + (examCounts[t] || 0), 0) : 0;
  const trust = examTrust(examTotal);
  const share = (t) => (1 - trust) * (bankCounts[t] / bankTotal) + (examTotal > 0 ? trust * ((examCounts[t] || 0) / examTotal) : 0);
  let remaining = Math.min(total, bankTotal);
  let pool = [...usable];
  while (remaining > 0 && pool.length) {
    const alloc = allocateDays(pool.map(share), remaining, 1);
    const capped = pool.filter((t, i) => alloc[i] >= bankCounts[t] - out[t]);
    if (!capped.length) {
      pool.forEach((t, i) => (out[t] += alloc[i]));
      break;
    }
    for (const t of capped) {
      remaining -= bankCounts[t] - out[t];
      out[t] = bankCounts[t];
    }
    pool = pool.filter((t) => !capped.includes(t));
  }
  return out;
}

// Palavras que não dizem nada sobre o assunto da questão.
const STOPWORDS = new Set("assinale alternativa alternativas afirmativa afirmativas correta corretas incorreta incorretas verdadeira falsa questao assim ainda apenas".split(" "));
// "Termos" de uma questão: as palavras de conteúdo (sem acento, 5+ letras, cortadas em 7 para juntar plural e flexões).
export function termsOf(...texts) {
  const out = new Set();
  for (const text of texts) {
    const words = String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .match(/[a-z]{5,}/g);
    for (const w of words || []) if (!STOPWORDS.has(w)) out.add(w.slice(0, 7));
  }
  return out;
}
// Questões com várias afirmativas (I, II, III…) e casos longos juntam mais assuntos numa pergunta só.
export function breadthBonus(enunciado) {
  const text = String(enunciado || "");
  const assertions = (text.match(/(^|\n)\s*(I{1,3}|IV|V|VI{0,3})\s*[.)\-–:]/g) || []).length;
  let bonus = 1;
  if (assertions >= 3) bonus *= 1.25;
  if (text.length > 600) bonus *= 1.1;
  return bonus;
}
// Escolhe `k` questões que cobrem o máximo de assunto do tema: a cada passo leva a que traz mais termos novos (cada termo vale
// mais quanto mais raro no tema), com um bônus para questões amplas e um desconto para as que a pessoa já respondeu.
// cands = [{ id, terms: Set, bonus, seen }]. Devolve os ids na ordem de escolha.
export function pickByCoverage(cands, k) {
  const df = new Map();
  for (const c of cands) for (const t of c.terms) df.set(t, (df.get(t) || 0) + 1);
  const n = cands.length || 1;
  const weight = (t) => (df.get(t) >= 2 ? Math.log(1 + n / df.get(t)) : 0.5 * Math.log(1 + n)); // termo que só aparece uma vez pode ser ruído
  const covered = new Set();
  const left = [...cands].sort((a, b) => (a.id < b.id ? -1 : 1));
  const picked = [];
  while (picked.length < k && left.length) {
    let bestIndex = 0;
    let bestScore = -1;
    left.forEach((c, i) => {
      let gain = 0;
      for (const t of c.terms) if (!covered.has(t)) gain += weight(t);
      const score = gain * (c.bonus || 1) * (c.seen ? 0.7 : 1);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    });
    const [c] = left.splice(bestIndex, 1);
    for (const t of c.terms) covered.add(t);
    picked.push(c.id);
  }
  return picked;
}

// Resultado por tema: acertos entre TODAS as questões do tema na prova (em branco conta como erro). pct (de 5 em 5) fica
// null se a pessoa não respondeu nenhuma do tema (aí o conhecimento dele não muda). answers[id] = { correct }.
export function testResultByTheme(ids, temaOf, answers) {
  const by = {};
  for (const id of ids) {
    const tema = temaOf[id];
    if (!tema) continue;
    const b = (by[tema] ||= { tema, total: 0, answered: 0, right: 0, pct: null });
    b.total += 1;
    if (answers[id]) {
      b.answered += 1;
      if (answers[id].correct) b.right += 1;
    }
  }
  for (const b of Object.values(by)) if (b.answered) b.pct = Math.min(100, Math.max(0, Math.round(((b.right / b.total) * 100) / 5) * 5));
  return by;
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
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    // sem armazenamento: nada a apagar
  }
}

// Rascunho: o que a pessoa já preencheu quando ela sai do Cronograma para fazer a prova teste e volta depois.
const draftKey = (userId) => `flashcardio_cronograma_rascunho_v1_${userId}`;
export function saveScheduleDraft(userId, data) {
  try {
    window.localStorage.setItem(draftKey(userId), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
export function loadScheduleDraft(userId) {
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    const data = raw ? JSON.parse(raw) : null;
    window.localStorage.removeItem(draftKey(userId)); // vale uma vez só
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}
