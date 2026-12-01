import { inChunks } from "./chunk";
import { fetchFlashcardFavorites, fetchPersonalState } from "./personal";
import { fetchAllPages, isContentOpen, rpcAll, rpcMissing } from "./content";

// Colunas novas vêm de SQLs: incidencia (flashcards_incidencia_favoritos.sql), imagem
// (flashcards_dificuldade_imagem.sql), imagem_legenda (flashcards_legendas_imagem.sql) e ordem/aula (flashcards_aulas.sql).
// Se algum ainda não tiver sido rodado, o app cai para o conjunto de colunas anterior em vez de quebrar.
const COLUMN_SETS = [
  "id, tema, pergunta, resposta, incidencia, imagem_url, imagem_credito, imagem_lado, imagem_legenda, ordem, aula",
  "id, tema, pergunta, resposta, incidencia, imagem_url, imagem_credito, imagem_lado, ordem, aula",
  "id, tema, pergunta, resposta, imagem_url, imagem_credito, imagem_lado, ordem, aula",
  "id, tema, pergunta, resposta, imagem_url, imagem_credito, imagem_lado",
  "id, tema, pergunta, resposta",
];
let columnSetIndex = 0;

async function selectFlashcards(supabase, build) {
  for (; columnSetIndex < COLUMN_SETS.length; columnSetIndex++) {
    const { data, error } = await build(supabase.from("flashcards").select(COLUMN_SETS[columnSetIndex]));
    if (!error) return data;
    const isMissingColumn = /incidencia|imagem_|ordem|aula|42703|does not exist/i.test(`${error.code || ""} ${error.message || ""}`);
    if (!isMissingColumn || columnSetIndex === COLUMN_SETS.length - 1) throw error;
  }
  throw new Error("Não foi possível carregar os flashcards.");
}

// Ordem de "aula": por tema e, dentro dele, pela sequência didática (ordem). Cards sem ordem vão ao fim.
export function sortLesson(cards) {
  return [...cards].sort(
    (a, b) =>
      (a.tema || "").localeCompare(b.tema || "") ||
      (a.ordem ?? 1e9) - (b.ordem ?? 1e9) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export async function fetchFlashcardThemeCounts(supabase) {
  const { themeCounts } = await fetchFlashcardCounts(supabase);
  return themeCounts;
}

// Personalização (só da própria pessoa): tira do resultado o que ela mandou para a
// lixeira (trash) e acrescenta os flashcards que ela criou (custom). Os cards do
// banco nunca mudam para os demais usuários.
async function applyPersonal(supabase, cards, { trash = false, custom = false, tema = null } = {}) {
  if (!trash && !custom) return cards;
  const { trashed, custom: mine } = await fetchPersonalState(supabase);
  let out = trash ? cards.filter((c) => !trashed.has(c.id)) : cards;
  if (custom) out = out.concat(mine.filter((c) => !trashed.has(c.id) && (!tema || c.tema === tema)));
  return out;
}

// Contagem por tema e, dentro de cada tema, dos cards favoritados pela pessoa.
// opts: { trash, custom } (ver applyPersonal).
export async function fetchFlashcardCounts(supabase, opts) {
  const [data, favorites] = await Promise.all([fetchAllFlashcards(supabase, opts), fetchFlashcardFavorites(supabase)]);
  const themeCounts = {};
  const favoriteCounts = {};
  for (const f of data) {
    themeCounts[f.tema] = (themeCounts[f.tema] || 0) + 1;
    if (favorites.has(f.id)) favoriteCounts[f.tema] = (favoriteCounts[f.tema] || 0) + 1;
  }
  return { themeCounts, favoriteCounts, favorites };
}

export async function fetchFlashcardsByTheme(supabase, tema, opts) {
  const cards = await selectFlashcards(supabase, (q) => q.eq("tema", tema));
  return applyPersonal(supabase, cards, { ...opts, tema });
}

// Pagina a consulta: o PostgREST corta a resposta em 1000 linhas por
// padrão, e o app já passou disso (1045 flashcards) — sem paginação, os
// últimos ~45 flashcards ficavam invisíveis pra missão diária e estatísticas.
export async function fetchAllFlashcards(supabase, opts) {
  // Sem assinatura: só id e tema (as estatísticas só precisam disso); o conteúdo não vem.
  if (!isContentOpen(supabase)) {
    const meta = await rpcAll(supabase, "list_flashcard_meta");
    if (meta) return meta;
  }
  const all = await fetchAllPages((from, to) => selectFlashcards(supabase, (q) => q.order("id").range(from, to)), 1000, 2);
  return applyPersonal(supabase, all, opts);
}

// Só id e tema de todos os flashcards, sem o texto dos cards: é tudo o que as estatísticas precisam (de que tema é cada
// flashcard visto e quantos há por tema). Bem mais leve que fetchAllFlashcards, que traz pergunta, resposta e imagem.
export async function fetchFlashcardMeta(supabase) {
  if (!isContentOpen(supabase)) {
    const meta = await rpcAll(supabase, "list_flashcard_meta");
    if (meta) return meta;
  }
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase.from("flashcards").select("id, tema").order("id").range(from, to);
    if (error) throw error;
    return data;
  });
}

export async function fetchFlashcardsByIds(supabase, ids) {
  if (!ids.length) return [];
  return inChunks(ids, async (chunk) => {
    if (!isContentOpen(supabase)) {
      const { data, error } = await supabase.rpc("get_flashcards_content", { p_ids: chunk });
      if (!error) return data;
      if (!rpcMissing(error)) throw error;
    }
    return selectFlashcards(supabase, (q) => q.in("id", chunk));
  });
}

// Ids dos flashcards que a pessoa já viu (para o Cronograma começar pelos que ela ainda não viu).
export async function fetchViewedFlashcardIds(supabase, userId) {
  const rows = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase.from("user_flashcard_views").select("flashcard_id").eq("user_id", userId).order("flashcard_id").range(from, to);
    if (error) throw error;
    return data;
  });
  return new Set(rows.map((r) => r.flashcard_id));
}

export async function recordFlashcardView(supabase, userId, flashcardId) {
  // Flashcards criados pela própria pessoa não entram no histórico de "vistos" do banco.
  const { error } = await supabase.from("user_flashcard_views").insert({ user_id: userId, flashcard_id: flashcardId });
  if (error) throw error;
}
