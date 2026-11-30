"use client";

import { useMemo, useRef, useState } from "react";
import { BookOpen, Hash, ChevronLeft, ChevronRight, Clock, Award, History, Settings, Trash2, Lock, RotateCw } from "lucide-react";
import { useT } from "@/components/theme/ThemeProvider";
import { ScreenHeader, ExpandBox, Chip, FontSizePicker, Toggle, PrimaryButton, DropdownList } from "@/components/ui/Primitives";
import { applyQuestionFilters, deriveFilterOptions, parseInstituicao } from "@/lib/data/questions";
import { MAX_SESSIONS } from "@/lib/data/sessions";

const SESSOES_POR_PAGINA = 2;
const QTD_OPTIONS = [5, 10, 15, 20, 25, 50, 100, "Todas"];

// "Válvula, Hipertensão +2" / "Todos os temas" quando todas as opções estavam marcadas.
function resumir(lista, totalOpcoes, rotuloTodos, max = 2) {
  const itens = lista || [];
  if (!itens.length) return "—";
  if (totalOpcoes && itens.length >= totalOpcoes) return rotuloTodos;
  const mostrados = itens.slice(0, max).join(", ");
  return itens.length > max ? `${mostrados} +${itens.length - max}` : mostrados;
}

function resumirAnos(lista, totalOpcoes) {
  const itens = [...(lista || [])].sort((a, b) => a - b);
  if (!itens.length) return "—";
  if (totalOpcoes && itens.length >= totalOpcoes) return "Todos os anos";
  return itens.length > 3 ? `${itens[0]}–${itens[itens.length - 1]} (${itens.length} anos)` : itens.join(", ");
}

function formatarData(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString("pt-BR")} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

// "um tema e ano", "um ano e uma instituição", "um tema, ano e uma instituição":
// o artigo só se repete quando muda o gênero.
function juntarFaltando(itens) {
  const partes = itens.map((it, i) => {
    const artigo = it.fem ? "uma" : "um";
    const anterior = itens[i - 1];
    return i > 0 && anterior.fem === it.fem ? it.nome : `${artigo} ${it.nome}`;
  });
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}` : partes[0];
}

export function QuestionsFilterScreen({
  allQuestions,
  favorites,
  answeredIds = null,
  wrongIds = null,
  filters,
  setFilters,
  onSetFontSize,
  onStart,
  onContinue,
  hasSavedSession,
  pastSessions = [],
  onResumeSession,
  onDeleteSession,
  onNavigate,
}) {
  const t = useT();
  const [open, setOpen] = useState({});
  const [openingId, setOpeningId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [sessionError, setSessionError] = useState("");
  const [pagina, setPagina] = useState(0);
  const [startError, setStartError] = useState("");
  // Enquanto as primeiras questões baixam, o botão mostra "Carregando…" e não aceita outro toque.
  // A ref fecha a brecha entre o toque e a tela repintar com o botão desabilitado.
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);

  // Sessões antigas: 2 por página (até 10 sessões = 5 páginas).
  const totalPaginas = Math.max(1, Math.ceil(pastSessions.length / SESSOES_POR_PAGINA));
  const paginaSegura = Math.min(pagina, totalPaginas - 1);
  const sessoesDaPagina = pastSessions.slice(paginaSegura * SESSOES_POR_PAGINA, (paginaSegura + 1) * SESSOES_POR_PAGINA);
  const irParaPagina = (n) => {
    setConfirmDeleteId(null);
    setPagina(Math.min(Math.max(0, n), totalPaginas - 1));
  };

  // Continua uma sessão do histórico de onde parou.
  const abrirSessao = async (row) => {
    setOpeningId(row.id);
    setSessionError("");
    try {
      await onResumeSession(row);
    } catch (err) {
      setSessionError(err.message || "Não foi possível abrir essa sessão.");
    } finally {
      setOpeningId(null);
    }
  };

  const apagarSessao = async (row) => {
    setDeletingId(row.id);
    setSessionError("");
    try {
      await onDeleteSession(row);
      setConfirmDeleteId(null);
    } catch (err) {
      setSessionError(err.message || "Não foi possível deletar essa sessão.");
    } finally {
      setDeletingId(null);
    }
  };
  const { temas: TEMAS, anos, instituicoes } = useMemo(() => deriveFilterOptions(allQuestions), [allQuestions]);
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  // Anos e instituições se filtram entre si: escolhendo só o INCOR, os anos mostram apenas os
  // que têm prova do INCOR; escolhendo certos anos, as instituições mostram só as que têm prova
  // nesses anos. O que já estava marcado e deixou de existir sai da seleção.
  const { yearsByInst, instByYear } = useMemo(() => {
    const yi = new Map();
    const iy = new Map();
    for (const q of allQuestions) {
      if (!yi.has(q.instituicao)) yi.set(q.instituicao, new Set());
      yi.get(q.instituicao).add(q.ano);
      if (!iy.has(q.ano)) iy.set(q.ano, new Set());
      iy.get(q.ano).add(q.instituicao);
    }
    return { yearsByInst: yi, instByYear: iy };
  }, [allQuestions]);

  const anosDisponiveis = useMemo(
    () => (filters.instituicoes.length ? anos.filter((a) => filters.instituicoes.some((i) => yearsByInst.get(i)?.has(a))) : anos),
    [anos, filters.instituicoes, yearsByInst]
  );
  const instituicoesDisponiveis = useMemo(
    () => (filters.anos.length ? instituicoes.filter((i) => filters.anos.some((a) => instByYear.get(a)?.has(i))) : instituicoes),
    [instituicoes, filters.anos, instByYear]
  );

  const changeInstituicoes = (novas) =>
    setFilters((f) => {
      if (!novas.length) return { ...f, instituicoes: novas };
      const anosOk = new Set();
      novas.forEach((i) => yearsByInst.get(i)?.forEach((y) => anosOk.add(y)));
      return { ...f, instituicoes: novas, anos: f.anos.filter((a) => anosOk.has(a)) };
    });

  const changeAnos = (novos) =>
    setFilters((f) => {
      if (!novos.length) return { ...f, anos: novos };
      const instOk = new Set();
      novos.forEach((a) => instByYear.get(a)?.forEach((i) => instOk.add(i)));
      return { ...f, anos: novos, instituicoes: f.instituicoes.filter((i) => instOk.has(i)) };
    });

  // Filtros obrigatórios que estão sem nenhuma seleção (ordem: tema, ano, instituição).
  const faltando = [
    filters.temas.length === 0 && { nome: "tema", fem: false },
    filters.anos.length === 0 && { nome: "ano", fem: false },
    filters.instituicoes.length === 0 && { nome: "instituição", fem: true },
  ].filter(Boolean);

  const previewCount = useMemo(
    () => applyQuestionFilters(allQuestions, filters, favorites, answeredIds, wrongIds).length,
    [allQuestions, filters, favorites, answeredIds, wrongIds]
  );

  // "Apenas resolvidas / inéditas / que errei": quantas questões, dentro dos temas, provas e anos escolhidos, a pessoa já respondeu,
  // quantas nunca respondeu e quantas errou na última vez.
  const { resolvidasCount, ineditasCount, erradasCount } = useMemo(() => {
    if (!answeredIds) return { resolvidasCount: null, ineditasCount: null, erradasCount: null };
    const base = applyQuestionFilters(allQuestions, { ...filters, somente: "", apenasErradas: false }, favorites);
    let resolvidas = 0;
    let erradas = 0;
    for (const q of base) {
      if (answeredIds.has(q.id)) resolvidas++;
      if (wrongIds?.has(q.id)) erradas++;
    }
    return { resolvidasCount: resolvidas, ineditasCount: base.length - resolvidas, erradasCount: wrongIds ? erradas : null };
  }, [allQuestions, filters, favorites, answeredIds, wrongIds]);
  const historicoPronto = (!filters.somente && !filters.apenasErradas) || (!!answeredIds && !!wrongIds);
  // Quantas questões entram de fato na sessão (limitada pela quantidade escolhida).
  const sessionCount = Number.isInteger(filters.quantidade) ? Math.min(filters.quantidade, previewCount) : previewCount;

  const subSomente = (descricao, n) => (!answeredIds || n == null ? "Carregando o seu histórico…" : faltando.length ? descricao : `${descricao} · ${n} agora`);

  const iniciar = async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setStartError("");
    try {
      await onStart();
    } catch (err) {
      setStartError(err?.message || "Não foi possível iniciar as questões.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  };

  return (
    <div style={{ maxWidth: 640, margin: "0 auto", paddingBottom: 90 }}>
      <ScreenHeader title="Questões" onBack={() => onNavigate("home")} />
      <div style={{ padding: "18px 22px" }}>
        <ExpandBox title="Temas" icon={<BookOpen size={17} color={t.primary} />} open={open.temas} onToggle={() => toggle("temas")} badge={filters.temas.length}>
          <DropdownList
            options={TEMAS}
            selected={filters.temas}
            onChange={(temas) => setFilters((f) => ({ ...f, temas }))}
            multi
            selectedBackground={false}
            allLabel="Todos"
          />
        </ExpandBox>

        <ExpandBox title="Instituições" icon={<Award size={17} color={t.primary} />} open={open.instituicoes} onToggle={() => toggle("instituicoes")} badge={filters.instituicoes.length}>
          <DropdownList
            options={instituicoesDisponiveis}
            selected={filters.instituicoes}
            onChange={changeInstituicoes}
            multi
            selectedBackground={false}
            allLabel="Todos"
            groupBy={parseInstituicao}
          />
        </ExpandBox>

        <ExpandBox title="Anos" icon={<Clock size={17} color={t.primary} />} open={open.anos} onToggle={() => toggle("anos")} badge={filters.anos.length}>
          <DropdownList
            options={anosDisponiveis}
            selected={filters.anos}
            onChange={changeAnos}
            multi
            selectedBackground={false}
            allLabel="Todos"
          />
        </ExpandBox>

        <ExpandBox title="Quantidade" icon={<Hash size={17} color={t.primary} />} open={open.qtd} onToggle={() => toggle("qtd")}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {QTD_OPTIONS.map((o) => (
              <Chip key={o} active={filters.quantidade === o} onClick={() => setFilters((f) => ({ ...f, quantidade: o }))}>
                {o}
              </Chip>
            ))}
          </div>
        </ExpandBox>

        <ExpandBox title="Configurações" icon={<Settings size={17} color={t.primary} />} open={open.config} onToggle={() => toggle("config")}>
          <Toggle
            checked={filters.favoritasOnly}
            onChange={(v) => setFilters((f) => ({ ...f, favoritasOnly: v }))}
            label="Somente questões favoritas"
            sub={`${favorites.length} marcadas`}
          />
          <Toggle
            checked={filters.cronometro}
            onChange={(v) => setFilters((f) => ({ ...f, cronometro: v }))}
            label="Ativar cronômetro"
            sub="Conta o tempo total da sessão"
          />
          {filters.cronometro && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
              <span style={{ fontSize: 13, color: t.textMuted }}>Minutos:</span>
              <input
                type="number"
                min={1}
                value={filters.minutos}
                onChange={(e) => setFilters((f) => ({ ...f, minutos: Math.max(1, Number(e.target.value) || 1) }))}
                style={{ width: 70, padding: "6px 8px", borderRadius: 8, border: `1px solid ${t.border}`, background: t.surfaceAlt, color: t.text, fontSize: 16 }}
              />
            </div>
          )}
          <Toggle
            checked={!!filters.esconderTemas}
            onChange={(v) => setFilters((f) => ({ ...f, esconderTemas: v }))}
            label="Esconder Temas"
            sub="O tema não aparece enquanto você resolve, para não sugerir a resposta. Ele é mostrado depois que você responde"
          />
          <FontSizePicker value={filters.fontSize} onChange={onSetFontSize} withXL />
        </ExpandBox>

        <ExpandBox title="Modos" icon={<Lock size={17} color={t.primary} />} open={open.provas} onToggle={() => toggle("provas")}>
          <Toggle
            checked={filters.modoProva}
            onChange={(v) => setFilters((f) => ({ ...f, modoProva: v }))}
            label="Ativar Modo Prova"
            sub="Respostas só aparecem ao final, em uma revisão completa"
          />
          <Toggle
            checked={filters.somente === "resolvidas"}
            onChange={(v) => setFilters((f) => ({ ...f, somente: v ? "resolvidas" : "", apenasErradas: v ? f.apenasErradas : false }))}
            label="Apenas questões já resolvidas"
            sub={subSomente("Só questões que você já respondeu, dentro dos filtros escolhidos", resolvidasCount)}
          />
          <Toggle
            checked={!!filters.apenasErradas}
            onChange={(v) => setFilters((f) => ({ ...f, apenasErradas: v, somente: v ? "resolvidas" : f.somente }))}
            label="Apenas questões que errei"
            sub={subSomente("Só as que a sua última resposta foi errada; liga junto as já resolvidas", erradasCount)}
          />
          <Toggle
            checked={filters.somente === "ineditas"}
            onChange={(v) => setFilters((f) => ({ ...f, somente: v ? "ineditas" : "", apenasErradas: false }))}
            label="Apenas questões inéditas"
            sub={subSomente("Só questões que você ainda não respondeu, dentro dos filtros escolhidos", ineditasCount)}
          />
          <Toggle
            checked={filters.mostrarAntigas}
            onChange={(v) => setFilters((f) => ({ ...f, mostrarAntigas: v }))}
            label="Mostrar Respostas Antigas"
            sub="Questões já respondidas abrem resolvidas, com sua resposta e o gabarito"
          />
        </ExpandBox>

        <ExpandBox
          title="Sessões Antigas"
          icon={<History size={17} color={t.primary} />}
          open={open.sessoes}
          onToggle={() => toggle("sessoes")}
          badge={pastSessions.length}
        >
          {sessionError && <div style={{ fontSize: 12, color: t.red, marginBottom: 10 }}>{sessionError}</div>}
          {pastSessions.length === 0 ? (
            <div style={{ fontSize: 12.5, color: t.textMuted, lineHeight: 1.5 }}>
              Suas últimas {MAX_SESSIONS} sessões aparecem aqui, da mais nova para a mais antiga, para continuar de onde parou.
            </div>
          ) : (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {sessoesDaPagina.map((s) => {
                  const f = s.filters || {};
                  const incompleta = !s.finished && s.answered < s.total;
                  const busy = openingId === s.id || deletingId === s.id;
                  const confirmando = confirmDeleteId === s.id;
                  return (
                    <div
                      key={s.id}
                      style={{ background: t.name === "light" ? t.bg : t.surfaceAlt, border: `1px solid ${t.border}`, borderRadius: 12, padding: "12px 14px" }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 700, color: t.text, lineHeight: 1.35 }}>
                            {resumir(f.temas, TEMAS.length, "Todos os temas")}
                          </div>
                          <div style={{ fontSize: 12, color: t.textMuted, marginTop: 3, lineHeight: 1.4 }}>
                            {resumir(f.instituicoes, instituicoes.length, "Todas as provas")} · {resumirAnos(f.anos, anos.length)}
                          </div>
                          <div style={{ fontSize: 11.5, color: t.textMuted, marginTop: 3 }}>{formatarData(s.updated_at)}</div>
                        </div>
                        <div style={{ textAlign: "right", flexShrink: 0 }}>
                          <div style={{ fontSize: 17, fontWeight: 800, color: t.primary, lineHeight: 1 }}>
                            {s.answered}/{s.total}
                          </div>
                          <div style={{ fontSize: 10.5, color: t.textMuted, marginTop: 3 }}>questões</div>
                        </div>
                      </div>
                      {confirmando ? (
                        <div style={{ marginTop: 10 }}>
                          <div style={{ fontSize: 12.5, color: t.text, marginBottom: 8 }}>Deletar esta sessão?</div>
                          <div style={{ display: "flex", gap: 8 }}>
                            <div style={{ flex: 1 }}>
                              <PrimaryButton
                                small
                                full
                                variant="ghost"
                                color={t.name === "light" ? t.surface : undefined}
                                disabled={busy}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Cancelar
                              </PrimaryButton>
                            </div>
                            <div style={{ flex: 1 }}>
                              <PrimaryButton small full disabled={busy} color={t.red} onClick={() => apagarSessao(s)}>
                                {deletingId === s.id ? "Deletando..." : "Sim, deletar"}
                              </PrimaryButton>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                          <div style={{ flex: 1 }}>
                            <PrimaryButton
                              small
                              full
                              variant="ghost"
                              color={t.name === "light" ? t.surface : undefined}
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(s.id)}
                            >
                              <Trash2 size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
                              Deletar
                            </PrimaryButton>
                          </div>
                          {incompleta && (
                            <div style={{ flex: 1 }}>
                              <PrimaryButton small full disabled={busy} onClick={() => abrirSessao(s)}>
                                {openingId === s.id ? "Abrindo..." : "Continuar"}
                              </PrimaryButton>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {totalPaginas > 1 && (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "8px 10px", marginTop: 12 }}>
                  <PrimaryButton
                    small
                    variant="ghost"
                    color={t.name === "light" ? t.surface : undefined}
                    disabled={paginaSegura === 0}
                    onClick={() => irParaPagina(paginaSegura - 1)}
                  >
                    <ChevronLeft size={14} style={{ verticalAlign: -3 }} /> Anterior
                  </PrimaryButton>
                  <span style={{ fontSize: 12.5, color: t.textMuted, fontWeight: 600, whiteSpace: "nowrap" }}>
                    Página {paginaSegura + 1} de {totalPaginas}
                  </span>
                  <PrimaryButton
                    small
                    variant="ghost"
                    color={t.name === "light" ? t.surface : undefined}
                    disabled={paginaSegura >= totalPaginas - 1}
                    onClick={() => irParaPagina(paginaSegura + 1)}
                  >
                    Próxima <ChevronRight size={14} style={{ verticalAlign: -3 }} />
                  </PrimaryButton>
                </div>
              )}
            </>
          )}
        </ExpandBox>

        <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 12.5, color: t.textMuted, textAlign: "center" }}>
            {faltando.length
              ? `Selecione ao menos ${juntarFaltando(faltando)}`
              : !historicoPronto
                ? "Carregando o seu histórico de questões…"
                : previewCount === 0 && (filters.somente || filters.apenasErradas)
                  ? filters.apenasErradas
                    ? "Nenhuma questão errada com esses filtros: a sua última resposta foi certa em todas"
                    : filters.somente === "resolvidas"
                      ? "Você ainda não respondeu nenhuma questão com esses filtros"
                      : "Não há questões inéditas com esses filtros: você já respondeu todas"
                  : sessionCount < previewCount
                ? `${sessionCount} questões nesta sessão (de ${previewCount} encontradas)`
                : `${previewCount} questões encontradas`}
          </div>
          {hasSavedSession && (
            <PrimaryButton full variant="ghost" color={t.name === "light" ? t.surface : undefined} onClick={onContinue} disabled={starting}>
              <RotateCw size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
              Continuar Sessão
            </PrimaryButton>
          )}
          {startError && <div style={{ fontSize: 12.5, color: t.red, textAlign: "center" }}>{startError}</div>}
          <PrimaryButton full disabled={faltando.length > 0 || previewCount === 0 || !historicoPronto || starting} onClick={iniciar}>
            {starting ? "Carregando…" : "Iniciar Questões"}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}
