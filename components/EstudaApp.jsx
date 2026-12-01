"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useT, useThemeControl } from "@/components/theme/ThemeProvider";
import { Header } from "@/components/Header";
import { HomeScreen } from "@/components/screens/HomeScreen";
import { AccountScreen } from "@/components/screens/AccountScreen";
import { PushPrompt } from "@/components/screens/PushPrompt";
import { markPushPromptSeen, pushPromptSeen, shouldOfferPush } from "@/lib/push";
import { QuestionsFilterScreen } from "@/components/screens/QuestionsFilterScreen";
import { QuestionsSessionScreen } from "@/components/screens/QuestionsSessionScreen";
import { QuestionsResultsScreen } from "@/components/screens/QuestionsResultsScreen";
import { FlashcardsSelectScreen } from "@/components/screens/FlashcardsSelectScreen";
import { FlashcardsSessionScreen } from "@/components/screens/FlashcardsSessionScreen";
import { DailyMissionScreen, DailyDoneScreen } from "@/components/screens/DailyMissionScreen";
import { ChallengesScreen } from "@/components/screens/ChallengesScreen";
import { RankingScreen } from "@/components/screens/RankingScreen";
import { StatsScreen } from "@/components/screens/StatsScreen";
import { ScheduleScreen } from "@/components/screens/ScheduleScreen";
import { studyTheme, testResultByTheme } from "@/lib/schedule";
import { PaywallScreen } from "@/components/screens/PaywallScreen";
import { AdminStatsScreen } from "@/components/screens/AdminStatsScreen";
import { CouponOffer } from "@/components/screens/CouponOffer";
import { QuizReward } from "@/components/screens/QuizReward";
import { StreakSheet } from "@/components/screens/StreakSheet";
import { claimQuizReward } from "@/lib/data/quiz";
import { signOutAndLeave } from "@/lib/signOut";
import { fetchCouponOffer } from "@/lib/data/coupons";
import { PaymentReturn } from "@/components/screens/PaymentReturn";
import { ExpiryNotice } from "@/components/screens/ExpiryNotice";
import {
  ADMIN_DASHBOARD_EMAILS,
  EXPIRY_NOTICE_DAYS,
  FREE_CHALLENGES_PER_DAY,
  FREE_CHALLENGE_QUESTIONS,
  LOCKED_SCREENS,
  PAID_CHALLENGES_PER_DAY,
  PAID_CHALLENGE_QUESTIONS,
  calendarDaysLeft,
} from "@/lib/access";

import {
  fetchProfile,
  updateDisplayName,
  updateStatsVisibility,
  updateRankingVisibility,
  updateQuestionFontSize,
  updateFlashcardFontSize,
  resetStreak,
  fetchStats,
  fetchAccountTheme,
  updateAccountTheme,
} from "@/lib/data/profile";
import { withRetry, withTimeout } from "@/lib/data/chunk";
import {
  fetchAllQuestions,
  fetchQuestionTexts,
  applyQuestionFilters,
  fetchAttemptSets,
  deriveFilterOptions,
  fetchOptionsForQuestions,
  fetchOptionsWithAnswerKey,
  optionsAreAnnulled,
  fetchAttemptHistory,
  recordAnswer,
  fetchFavoriteIds,
  setFavorite,
} from "@/lib/data/questions";
import { fetchFlashcardCounts, fetchFlashcardsByTheme, fetchAllFlashcards, fetchFlashcardMeta, recordFlashcardView, sortLesson } from "@/lib/data/flashcards";
import { preloadFullStats } from "@/lib/data/stats";
import {
  countAnswered,
  createQuestionSession,
  deleteQuestionSession,
  fetchQuestionSessionFull,
  fetchQuestionSessions,
  packProgress,
  saveQuestionSession,
  unpackProgress,
} from "@/lib/data/sessions";
import { createCustomFlashcard, deleteCustomForever, fetchTrash, restoreFromTrash, sendToTrash, setFlashcardFavorite } from "@/lib/data/personal";
import { DROPDOWN_ALL } from "@/components/ui/Primitives";
import { fetchDailyMissionItems, completeDailyMission, expireDailyMission } from "@/lib/data/mission";
import {
  fetchFriends,
  fetchFriendsStreaks,
  addFriendByName,
  addFriendById,
  fetchIncomingFriendRequests,
  respondToFriendRequest,
} from "@/lib/data/friends";
import { fetchChallenges } from "@/lib/data/challenges";
import { prefetchReferral } from "@/lib/data/referral";
import { SwipeBack } from "@/components/SwipeBack";
import { shuffle, todayStr, msUntilNextDayBoundary, MISSION_GRACE_MS, effectiveStreak } from "@/lib/util";

const HIDDEN_HEADER_SCREENS = [
  "questions-session",
  "flashcards-session",
  "daily-session",
  "questions-results",
  "account",
  "stats",
  "admin-stats",
  "ranking",
  "questions-filters",
  "flashcards-select",
  "challenges",
  "plans",
  "schedule",
];

const nowMs = () => Date.now();

// Sessão de questões em duas etapas: ela abre com as primeiras SESSION_FIRST_BATCH questões prontas (texto e
// alternativas) e o resto chega em lotes de SESSION_BATCH, em segundo plano. O tempo para abrir não depende de a
// sessão ter 10 ou 500 questões.
const SESSION_FIRST_BATCH = 10;
const SESSION_BATCH = 50;

const DEFAULT_FILTERS = {
  temas: [],
  anos: [],
  instituicoes: [],
  favoritasOnly: false,
  somente: "", // "" = todas; "resolvidas" = só as já respondidas; "ineditas" = só as nunca respondidas
  apenasErradas: false, // só as que a última resposta foi errada (liga junto "resolvidas")
  modoProva: false,
  mostrarAntigas: false,
  esconderTemas: false, // não mostra o tema da questão enquanto ela não é respondida
  cronometro: false,
  minutos: 20,
  quantidade: "Todas",
  fontSize: "md",
};

export function EstudaApp({ userId, userEmail, access, paymentReturn, openPlans = false }) {
  const t = useT();
  const router = useRouter();
  const [supabase] = useState(() => {
    const client = createClient();
    // Sem assinatura ativa o app não lê as tabelas de questões/flashcards direto (ver lib/data/content.js).
    client.contentOpen = access.active;
    return client;
  });

  // /?prolongar=1 (link do e-mail e da notificação de vencimento) abre direto a tela de assinatura.
  const [screen, setScreen] = useState(openPlans ? "plans" : "home");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pushPrompt, setPushPrompt] = useState(null);
  const [profile, setProfile] = useState(null);
  const [streakOpen, setStreakOpen] = useState(false); // painel que abre no foguinho
  const [friendsStreaks, setFriendsStreaks] = useState(null); // sequência dos amigos, buscada antes de abrir o painel
  const [missionReward, setMissionReward] = useState(null); // { earned, used } da revisão que acabou de ser concluída
  const [allQuestions, setAllQuestions] = useState([]);
  // Textos (enunciado/comentários) já baixados, por id; e a promessa do download
  // em segundo plano, para a sessão de questões esperar por ele se precisar.
  const textsRef = useRef({});
  const textsBgRef = useRef(null);
  const [favorites, setFavorites] = useState([]);
  const [friends, setFriends] = useState([]);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [stats, setStats] = useState({ answered: 0, accuracy: 0 });
  const [themeCounts, setThemeCounts] = useState({});
  const [favoriteCounts, setFavoriteCounts] = useState({});
  const [flashFavorites, setFlashFavorites] = useState(() => new Set());
  const [challenges, setChallenges] = useState([]);
  const [challengeAnswering, setChallengeAnswering] = useState(false);
  const [accountFocus, setAccountFocus] = useState(null);
  // Tema escuro/claro guardado na conta: undefined = ainda não carregou (ou o banco ainda não tem a coluna),
  // null = a conta não tem tema registrado. themeSavedRef = o que a conta tem guardado agora.
  const { theme: currentTheme, setTheme } = useThemeControl();
  const [accountTheme, setAccountTheme] = useState(undefined);
  const themeSavedRef = useRef(undefined);

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  // ids das questões que a pessoa já respondeu (filtro "apenas resolvidas / inéditas"); null = ainda não carregou
  const [answeredIds, setAnsweredIds] = useState(null);
  const [wrongIds, setWrongIds] = useState(null);
  const [flashcardFontSize, setFlashcardFontSize] = useState("md");

  const [session, setSession] = useState(null);
  const [sessionQuestionsById, setSessionQuestionsById] = useState({});
  const [sessionOptionsByQuestion, setSessionOptionsByQuestion] = useState({});
  const [savedSession, setSavedSession] = useState(null);
  // Prova teste do Cronograma: ids das questões enquanto ela está em andamento (null = não há prova teste) e, ao terminar, o
  // resultado por tema, que o Cronograma lê ao reabrir. Ela roda como uma sessão em Modo Prova, sem ficar em "Sessões antigas".
  const [scheduleTest, setScheduleTest] = useState(null);
  const [scheduleTestResult, setScheduleTestResult] = useState(null);
  // Questões do dia, abertas pelo calendário do Cronograma: sessão comum (com a resposta na hora), sem ficar em "Sessões antigas".
  // Sair no meio ou terminar volta para o Cronograma; o que foi respondido já conta no histórico da pessoa.
  const [scheduleStudy, setScheduleStudy] = useState(null); // { ids, tema, day } enquanto as questões do dia estão abertas
  // Questões do dia que a pessoa deixou no meio (Voltar): o calendário mostra "Continuar" nesse dia e a sessão volta como estava.
  const [studySaved, setStudySaved] = useState(null);
  // Dia cujas questões foram terminadas ({ tema, day }): o Cronograma lê ao reabrir, marca o dia como concluído e sugere adiantar o próximo.
  const [scheduleStudyResult, setScheduleStudyResult] = useState(null);
  // Sessões antigas (últimas 10, guardadas no banco) e o registro da sessão em andamento.
  const [pastSessions, setPastSessions] = useState([]);
  const sessionRecordRef = useRef(null);
  // Para onde o botão Voltar das Estatísticas leva (Minha Conta, ou Questões quando vem de "Desempenho").
  const [statsReturn, setStatsReturn] = useState("account");
  // Painel de dados: aba aberta (fica guardada para voltar nela) e se a sessão de questão em andamento é
  // a temporária aberta pelo painel (uma questão só, sem histórico e sem "Continuar sessão").
  const [adminTab, setAdminTab] = useState("usuarios");
  const [tempSession, setTempSession] = useState(false);
  // Opções de exibição da sessão aberta: a da questão avulsa do painel não esconde nada; a prova teste vira Modo Prova (a
  // resposta só aparece no fim) e esconde o tema de cada questão, para não dar dica.
  const sessionFilters = tempSession
    ? { ...filters, modoProva: false, cronometro: false }
    : scheduleTest
      ? { ...filters, modoProva: true, cronometro: false, esconderTemas: true }
      : scheduleStudy
        ? { ...filters, modoProva: false, cronometro: false, esconderTemas: false }
        : filters;

  const [flashSession, setFlashSession] = useState(null);

  const [dailyItems, setDailyItems] = useState(null);
  const [dailyOptionsByQuestion, setDailyOptionsByQuestion] = useState({});
  const [dailySession, setDailySession] = useState(null);
  const dailyPrefetchRef = useRef(null);
  // Dia (virada à meia-noite de Brasília) a que pertence a missão guardada em
  // memória — serve pra descartá-la se o dia virar com a missão fechada.
  const dailyDateRef = useRef(null);

  const clearDaily = useCallback(() => {
    setDailySession(null);
    setDailyItems(null);
    setDailyOptionsByQuestion({});
    dailyPrefetchRef.current = null;
    dailyDateRef.current = null;
  }, []);

  const missionDone = profile ? profile.last_mission_date === todayStr() : false;

  // Monta a missão de hoje (questões + flashcards) assim que o app carrega, em segundo
  // plano — assim, ao clicar em "Missão Diária" ela já está pronta na hora. O mesmo
  // conjunto é reaproveitado se o usuário sair e voltar, sem sortear de novo.
  const prefetchDaily = useCallback(() => {
    if (dailyPrefetchRef.current) return dailyPrefetchRef.current;
    dailyDateRef.current = todayStr();
    const p = fetchDailyMissionItems(supabase, userId).then(({ questions, flashcards, options }) => {
      const items = [
        ...questions.map((q) => ({ type: "question", data: q })),
        ...flashcards.map((f) => ({ type: "flashcard", data: f })),
      ];
      setDailyItems(items);
      setDailyOptionsByQuestion(options);
      return items;
    });
    dailyPrefetchRef.current = p;
    return p;
  }, [supabase, userId]);

  useEffect(() => {
    if (profile && !missionDone) {
      prefetchDaily();
    }
  }, [profile, missionDone, prefetchDaily]);

  // Baixa os textos das questões `ids` que ainda não estão na memória e os
  // mescla em `allQuestions`. Em lotes pequenos, com nova tentativa.
  const hydrateTexts = useCallback(
    async (ids) => {
      const missing = ids.filter((id) => !textsRef.current[id]);
      if (!missing.length) return;
      const got = await fetchQuestionTexts(supabase, missing);
      Object.assign(textsRef.current, got);
      setAllQuestions((prev) => prev.map((q) => (got[q.id] ? { ...q, ...got[q.id] } : q)));
    },
    [supabase]
  );

  // Textos (enunciado e comentários) das questões `ids`, do mesmo cache que as sessões usam; o Cronograma lê para montar a prova teste.
  const loadQuestionTexts = useCallback(
    async (ids) => {
      await hydrateTexts(ids);
      return textsRef.current;
    },
    [hydrateTexts]
  );

  // Se o carregamento inicial falhar de vez, recarrega a página sozinho uma
  // vez (equivale a "fechar e abrir de novo", que resolvia) e, se persistir,
  // mostra uma tela com botão em vez de ficar eternamente em "Carregando…".
  const recoverFromLoadFailure = useCallback(() => {
    try {
      const last = Number(sessionStorage.getItem("estuda-auto-reload") || 0);
      if (Date.now() - last > 60000) {
        sessionStorage.setItem("estuda-auto-reload", String(Date.now()));
        window.location.reload();
        return;
      }
    } catch {
      // sessionStorage indisponível: cai direto na tela de erro
    }
    setLoadError(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let profileData, questions, favIds, friendsData;
      try {
        setLoadError(false);
        // Favoritas e amigos não são essenciais para abrir o app: se falharem, seguem vazios.
        [profileData, questions, favIds, friendsData] = await withRetry(
          () =>
            withTimeout(
              Promise.all([
                fetchProfile(supabase, userId),
                fetchAllQuestions(supabase),
                fetchFavoriteIds(supabase, userId).catch(() => []),
                fetchFriends(supabase).catch(() => []),
              ]),
              15000,
              "carregamento inicial"
            ),
          2
        );
      } catch {
        if (!cancelled) recoverFromLoadFailure();
        return;
      }
      if (cancelled) return;
      // Sem assinatura a sequência fica congelada: não soma nem zera. Ao assinar de novo, segue de onde parou.
      const correctedStreak = access.active ? effectiveStreak(profileData.streak, profileData.last_mission_date, profileData.bandages) : profileData.streak;
      if (correctedStreak !== profileData.streak) {
        profileData = { ...profileData, streak: correctedStreak };
        resetStreak(supabase, userId).catch(() => {});
      }
      setProfile(profileData);
      setFilters((f) => ({
        ...f,
        fontSize: profileData.question_font_size || "md",
        anos: deriveFilterOptions(questions).anos,
        instituicoes: deriveFilterOptions(questions).instituicoes,
      }));
      setFlashcardFontSize(profileData.flashcard_font_size || "md");
      setAllQuestions(questions);
      setFavorites(favIds);
      setFriends(friendsData);
      setLoading(false);
      // Não bloqueia o app: a caixa "Convidar amigos" da Minha Conta já abre pronta quando a pessoa chegar lá.
      prefetchReferral(supabase, userId).catch(() => {});
      // Não bloqueia o app: o balão de pendentes só precisa aparecer assim que chegar.
      fetchChallenges(supabase, userId)
        .then((data) => {
          if (!cancelled) setChallenges(data);
        })
        .catch(() => {});
      fetchAccountTheme(supabase, userId)
        .then((value) => {
          if (!cancelled) setAccountTheme(value);
        })
        .catch(() => {});
      // Os textos longos das questões chegam em segundo plano, em lotes de 300. Sem assinatura não há
      // o que baixar: a missão e os desafios buscam só as questões deles.
      const ids = supabase.contentOpen === false ? [] : questions.map((q) => q.id);
      textsBgRef.current = (async () => {
        for (let i = 0; i < ids.length && !cancelled; i += 300) {
          try {
            await hydrateTexts(ids.slice(i, i + 300));
          } catch {
            // se um lote falhar, startQuestions baixa o que faltar na hora de iniciar
          }
        }
      })();
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, userId, loadAttempt, hydrateTexts, recoverFromLoadFailure, access.active]);

  // Toda tela nova (e cada questão/flashcard seguinte) abre do topo, e não na altura em que a anterior estava.
  const questionIndex = session?.index;
  const flashIndex = flashSession?.index;
  const dailyIndex = dailySession?.index;
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [screen, questionIndex, flashIndex, dailyIndex]);

  // Convite para ativar o lembrete da missão diária: só depois de concluir a primeira missão diária (não
  // ao abrir o app pela primeira vez). Aparece uma vez por pessoa e aparelho, e só se o lembrete ainda não
  // estiver ativado (nem bloqueado) neste aparelho.
  const offerPush = useCallback(
    async (kind) => {
      if (pushPromptSeen(userId, kind) || !(await shouldOfferPush())) return;
      markPushPromptSeen(userId, kind);
      setPushPrompt(kind);
    },
    [userId]
  );
  const appReady = !loading && !!profile;

  // Cupom de boas-vindas: conta criada depois da data de corte, que ainda não usou nem dispensou o cupom,
  // vê uma janela perguntando se quer ativá-lo (o banco decide: supabase/cupom_boas_vindas.sql).
  const [couponOffer, setCouponOffer] = useState(null);
  useEffect(() => {
    if (!appReady) return;
    let cancelled = false;
    fetchCouponOffer(supabase).then((offer) => {
      if (!cancelled && offer) setCouponOffer(offer);
    });
    return () => {
      cancelled = true;
    };
  }, [appReady, supabase, userId]);

  // Quiz de boas-vindas: conta criada depois de responder o quiz na tela de entrada ganha de 3 a 10 dias, sem cupom. O banco
  // corrige as respostas guardadas no cadastro (supabase/quiz_boas_vindas.sql). Conta criada SEM o quiz ganha o mínimo (3 dias, o de
  // 0 acertos; supabase/quiz_sem_quiz_dias_minimos.sql, status ok_sem_quiz). A consulta roda uma vez por conta e aparelho.
  const [quizReward, setQuizReward] = useState(null);
  useEffect(() => {
    if (!appReady) return;
    const key = `flashcardio_quiz_checked_${userId}`;
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      // sem armazenamento: consulta a cada abertura
    }
    let cancelled = false;
    claimQuizReward(supabase).then((r) => {
      if (cancelled || !r) return;
      try {
        localStorage.setItem(key, "1");
      } catch {
        // ignora
      }
      if (r.status === "ok" || r.status === "ok_sem_quiz") setQuizReward(r);
    });
    return () => {
      cancelled = true;
    };
  }, [appReady, supabase, userId]);

  // Aviso de vencimento: ao abrir o app, nos dias 7, 3, 1 e 0 antes de a assinatura acabar, uma vez por dia.
  const [expiryDays, setExpiryDays] = useState(null);
  const expiresAt = access.active ? access.expiresAt : null;
  useEffect(() => {
    if (!appReady || !expiresAt || openPlans) return;
    let cancelled = false;
    (async () => {
      const days = calendarDaysLeft(expiresAt);
      if (!EXPIRY_NOTICE_DAYS.includes(days) || cancelled) return;
      const key = `flashcardio_expiry_notice_${userId}_${todayStr()}`;
      try {
        if (localStorage.getItem(key)) return;
      } catch {
        // sem armazenamento: mostra mesmo assim
      }
      setExpiryDays(days);
    })();
    return () => {
      cancelled = true;
    };
  }, [appReady, expiresAt, userId, openPlans]);
  const closeExpiryNotice = (goToPlans) => {
    try {
      localStorage.setItem(`flashcardio_expiry_notice_${userId}_${todayStr()}`, "1");
    } catch {
      // sem armazenamento: o aviso pode voltar na próxima abertura
    }
    setExpiryDays(null);
    if (goToPlans) setScreen("plans");
  };

  useEffect(() => {
    if (screen === "account") {
      fetchStats(supabase, userId).then(setStats);
      fetchFriends(supabase).then(setFriends);
      fetchIncomingFriendRequests(supabase).then(setIncomingRequests);
    }
    if (screen === "challenges") {
      fetchChallenges(supabase, userId).then(setChallenges);
      fetchFriends(supabase).then(setFriends);
    }
    if (screen === "questions-filters") {
      fetchQuestionSessions(supabase, userId).then(setPastSessions);
      fetchAttemptSets(supabase, userId)
        .then(({ answered, wrong }) => {
          setAnsweredIds(answered);
          setWrongIds(wrong);
        })
        .catch(() => {});
    }
    if (screen === "flashcards-select") {
      fetchFlashcardCounts(supabase, { trash: true, custom: true }).then(({ themeCounts, favoriteCounts, favorites }) => {
        setThemeCounts(themeCounts);
        setFavoriteCounts(favoriteCounts);
        setFlashFavorites(favorites);
      });
    }
  }, [screen, supabase, userId]);

  // Busca a sequência dos amigos assim que a lista de amigos chega, para o painel do foguinho abrir com tudo pronto.
  useEffect(() => {
    if (!friends.length) return;
    let cancelled = false;
    fetchFriendsStreaks(supabase, friends.map((f) => f.id)).then((list) => {
      if (!cancelled && list) setFriendsStreaks(list);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, friends]);

  // Ao entrar em Minha Conta, já busca as estatísticas pessoais para a tela de Estatísticas abrir pronta.
  // Refaz quando as questões terminam de carregar (as contas por tema dependem delas).
  useEffect(() => {
    if (screen !== "account" || !allQuestions.length) return;
    preloadFullStats(supabase, userId, Object.fromEntries(allQuestions.map((q) => [q.id, q])), () => fetchFlashcardMeta(supabase));
  }, [screen, supabase, userId, allQuestions]);

  // Tema na conta: se a conta já tem um tema, ele vale (o tema segue a pessoa entre aparelhos); se não tem,
  // guarda o que a pessoa está usando agora; e a partir daí grava toda vez que ela troca o tema.
  useEffect(() => {
    if (accountTheme === undefined) return;
    if (themeSavedRef.current === undefined) {
      themeSavedRef.current = accountTheme;
      if (accountTheme && accountTheme !== currentTheme) {
        setTheme(accountTheme);
        return;
      }
    }
    if (themeSavedRef.current !== currentTheme) {
      themeSavedRef.current = currentTheme;
      updateAccountTheme(supabase, userId, currentTheme).catch(() => {});
    }
  }, [accountTheme, currentTheme, setTheme, supabase, userId]);

  // Dificulta a cópia do conteúdo das questões/flashcards (proteção básica,
  // não é à prova de usuários avançados). Campos de formulário continuam
  // funcionando normalmente.
  useEffect(() => {
    const isFormField = (el) => el?.closest?.("input, textarea, [contenteditable='true']");
    const blockCopy = (e) => {
      if (isFormField(e.target)) return;
      e.preventDefault();
    };
    const blockContextMenu = (e) => {
      if (isFormField(e.target)) return;
      e.preventDefault();
    };
    document.addEventListener("copy", blockCopy);
    document.addEventListener("cut", blockCopy);
    document.addEventListener("contextmenu", blockContextMenu);
    return () => {
      document.removeEventListener("copy", blockCopy);
      document.removeEventListener("cut", blockCopy);
      document.removeEventListener("contextmenu", blockContextMenu);
    };
  }, []);

  const refreshChallenges = useCallback(async () => {
    const data = await fetchChallenges(supabase, userId);
    setChallenges(data);
  }, [supabase, userId]);

  const refreshFriends = useCallback(async () => {
    const [friendsData, requestsData] = await Promise.all([
      fetchFriends(supabase),
      fetchIncomingFriendRequests(supabase),
    ]);
    setFriends(friendsData);
    setIncomingRequests(requestsData);
  }, [supabase]);

  const toggleFav = useCallback(
    (qid) => {
      setFavorites((f) => {
        const isFav = f.includes(qid);
        setFavorite(supabase, userId, qid, !isFav).catch(() => {});
        return isFav ? f.filter((x) => x !== qid) : [...f, qid];
      });
    },
    [supabase, userId]
  );

  /* ---- Questões ---- */
  // Andamento do carregamento da sessão aberta: base = linha leve de cada questão (por id), loaded = ids que já estão
  // na tela, pending = ids em download (id -> promessa), mostrarAntigas = se cada lote traz também a última resposta.
  // Trocar o objeto (nova sessão, Voltar, finalizar) faz o que ainda estiver chegando ser descartado.
  const sessionLoadRef = useRef(null);

  // Baixa o que a tela precisa das questões `ids`: textos, alternativas (sem o gabarito) e, só com "mostrar respostas
  // antigas", a última resposta da pessoa em cada uma. Devolve tudo pronto para entrar na sessão.
  const fetchSessionBatch = async (ids, base, mostrarAntigas) => {
    await hydrateTexts(ids);
    const questions = ids.map((id) => ({ ...base[id], ...textsRef.current[id] }));
    const [options, hist] = await Promise.all([
      fetchOptionsForQuestions(supabase, ids),
      mostrarAntigas ? fetchAttemptHistory(supabase, userId, ids) : Promise.resolve({}),
    ]);
    const selected = {};
    const answers = {};
    const prefilled = {};
    if (mostrarAntigas) {
      const attemptedIds = ids.filter((id) => hist[id]?.length);
      if (attemptedIds.length) {
        const answerKeyOptions = await fetchOptionsWithAnswerKey(supabase, attemptedIds);
        for (const id of attemptedIds) {
          const correctOption = answerKeyOptions[id]?.find((o) => o.correta)?.letra;
          const lastAttempt = hist[id][hist[id].length - 1];
          if (correctOption && lastAttempt) {
            selected[id] = lastAttempt.selected;
            answers[id] = {
              selected: lastAttempt.selected,
              correct: lastAttempt.correct,
              correct_option: correctOption,
              annulled: optionsAreAnnulled(answerKeyOptions[id]),
            };
            prefilled[id] = true;
          }
        }
      }
    }
    return { questions, options, selected, answers, prefilled };
  };

  // Garante na sessão aberta as questões `ids` que ainda não chegaram: junta com o lote que já estiver em download
  // (nunca baixa a mesma questão duas vezes) e só termina quando todas chegaram. Rejeita se algum download falhar;
  // se a sessão foi trocada ou fechada no meio do caminho, termina em silêncio.
  const loadSessionIds = async (ids, run = sessionLoadRef.current) => {
    if (!run || sessionLoadRef.current !== run) return;
    const todo = ids.filter((id) => run.base[id] && !run.loaded.has(id) && !run.pending.has(id));
    const jobs = new Set(ids.map((id) => run.pending.get(id)).filter(Boolean));
    if (todo.length) {
      const job = (async () => {
        try {
          const batch = await fetchSessionBatch(todo, run.base, run.mostrarAntigas);
          if (sessionLoadRef.current !== run) return;
          setSessionQuestionsById((prev) => ({ ...prev, ...Object.fromEntries(batch.questions.map((q) => [q.id, q])) }));
          setSessionOptionsByQuestion((prev) => ({ ...prev, ...batch.options }));
          if (run.mostrarAntigas) {
            // O que a pessoa já fez na sessão vale mais: ela só mexe em questões que já chegaram.
            setSession((s) =>
              s && {
                ...s,
                selected: { ...batch.selected, ...s.selected },
                answers: { ...batch.answers, ...s.answers },
                prefilled: { ...batch.prefilled, ...s.prefilled },
              }
            );
          }
          todo.forEach((id) => run.loaded.add(id));
        } finally {
          todo.forEach((id) => run.pending.delete(id));
        }
      })();
      todo.forEach((id) => run.pending.set(id, job));
      jobs.add(job);
    }
    const results = await Promise.allSettled([...jobs]);
    const failed = results.find((r) => r.status === "rejected");
    if (failed && sessionLoadRef.current === run) throw failed.reason;
  };

  // Segunda etapa: traz, em ordem e em segundo plano, o que falta da sessão. Se um lote falhar de vez (3 tentativas),
  // para por aqui: a tela pede de novo a questão em que a pessoa estiver quando ela chegar nela.
  const loadRestOfSession = async (run, ids) => {
    for (let i = 0; i < ids.length; i += SESSION_BATCH) {
      if (sessionLoadRef.current !== run) return;
      try {
        await withRetry(() => loadSessionIds(ids.slice(i, i + SESSION_BATCH), run), 3, 1000);
      } catch {
        return;
      }
    }
  };

  const startQuestions = async () => {
    sessionLoadRef.current = null;
    // Sorteia primeiro e só depois corta na quantidade escolhida (5, 10, ... ou "Todas").
    // "Apenas resolvidas / inéditas / que errei": confere na hora o histórico da pessoa (não depende do que a tela carregou antes).
    let answeredNow = null;
    let wrongNow = null;
    if (filters.somente || filters.apenasErradas) {
      try {
        ({ answered: answeredNow, wrong: wrongNow } = await fetchAttemptSets(supabase, userId));
        setAnsweredIds(answeredNow);
        setWrongIds(wrongNow);
      } catch {
        throw new Error("Não foi possível conferir quais questões você já respondeu. Tente de novo.");
      }
    }
    const sorted = shuffle(applyQuestionFilters(allQuestions, filters, favorites, answeredNow, wrongNow));
    const filtered = Number.isInteger(filters.quantidade) ? sorted.slice(0, filters.quantidade) : sorted;
    await beginSession(filtered, filters, true);
  };

  // Abre uma sessão com as questões `filtered` (linhas leves de allQuestions, já na ordem) e as opções `f` (mostrarAntigas,
  // cronometro, minutos). record = guardar a sessão em "Sessões antigas" (a prova teste do Cronograma não guarda).
  const beginSession = async (filtered, f, record) => {
    sessionLoadRef.current = null;
    const ids = filtered.map((q) => q.id);
    const run = {
      base: Object.fromEntries(filtered.map((q) => [q.id, q])),
      loaded: new Set(),
      pending: new Map(),
      mostrarAntigas: !!f.mostrarAntigas,
    };

    // Etapa 1: só as primeiras questões ficam prontas antes de abrir (textos e alternativas; com "mostrar respostas
    // antigas", também a última resposta delas). Não espera o download dos textos de todas as questões do app.
    const firstIds = ids.slice(0, SESSION_FIRST_BATCH);
    const first = await fetchSessionBatch(firstIds, run.base, run.mostrarAntigas);
    firstIds.forEach((id) => run.loaded.add(id));

    const newSession = {
      ids,
      index: 0,
      selected: first.selected,
      answers: first.answers,
      prefilled: first.prefilled,
      struck: {},
      startedAt: f.cronometro ? nowMs() : null,
      durationMs: f.cronometro ? f.minutos * 60 * 1000 : null,
    };
    sessionLoadRef.current = run;
    setSessionQuestionsById(Object.fromEntries(first.questions.map((q) => [q.id, q])));
    setSessionOptionsByQuestion(first.options);
    setSession(newSession);
    if (record) startSessionRecord(ids, newSession);
    else sessionRecordRef.current = null;
    setScreen("questions-session");

    // Etapa 2: o resto chega atrás, em lotes (e a tela pede na hora a questão em que a pessoa estiver, se ela chegar antes).
    if (ids.length > SESSION_FIRST_BATCH) loadRestOfSession(run, ids.slice(SESSION_FIRST_BATCH));
  };

  // Começa a prova teste do Cronograma com as questões `ids` (já escolhidas e embaralhadas pela tela do Cronograma).
  const startScheduleTest = async (ids) => {
    const byId = Object.fromEntries(allQuestions.map((q) => [q.id, q]));
    const rows = ids.map((id) => byId[id]).filter(Boolean);
    if (!rows.length) throw new Error("Não foi possível montar a prova teste.");
    setScheduleTest({ ids: rows.map((q) => q.id) });
    setScheduleTestResult(null);
    try {
      await beginSession(rows, { mostrarAntigas: false, cronometro: false }, false);
    } catch (e) {
      setScheduleTest(null);
      throw e;
    }
  };

  // Abre as questões do dia (a parte de questões do dia do Cronograma, depois dos flashcards quando a pessoa faz flashcards).
  const openStudyQuestions = async (study) => {
    const byId = Object.fromEntries(allQuestions.map((q) => [q.id, q]));
    const rows = (study.ids || []).map((id) => byId[id]).filter(Boolean);
    if (!rows.length) {
      // Só havia flashcards hoje: o dia termina aqui.
      setScheduleStudyResult({ tema: study.tema, day: study.day });
      setScheduleStudy(null);
      setScreen("schedule");
      return;
    }
    setScheduleStudy({ ...study, ids: rows.map((q) => q.id), phase: "questions" });
    await beginSession(rows, { mostrarAntigas: false, cronometro: false }, false);
  };

  // Abre o dia do Cronograma: com flashcards, começa por eles e, ao concluir, abre as questões; sem flashcards, vai direto às questões.
  const startScheduleStudy = async (ids, meta = {}) => {
    const study = { ids, tema: meta.tema, day: meta.day };
    const cards = meta.flashCards || [];
    if (!cards.length && !ids.some((id) => allQuestions.some((q) => q.id === id))) throw new Error("Não foi possível montar as questões do dia.");
    setStudySaved(null);
    if (cards.length) {
      setScheduleStudy({ ...study, phase: "flashcards" });
      setFlashSession({
        ids: cards.map((c) => c.id),
        index: 0,
        flipped: {},
        viewed: {},
        cardsById: Object.fromEntries(cards.map((c) => [c.id, c])),
        fontSize: flashcardFontSize || "md",
      });
      setScreen("flashcards-session");
      return;
    }
    try {
      await openStudyQuestions(study);
    } catch (e) {
      setScheduleStudy(null);
      throw e;
    }
  };

  // Cria o registro da sessão no histórico (as 10 últimas ficam guardadas). Se não
  // der para guardar (ex.: SQL ainda não rodado), a sessão segue normal, só sem histórico.
  const startSessionRecord = (ids, newSession) => {
    sessionRecordRef.current = null;
    createQuestionSession(supabase, userId, {
      filters,
      ids,
      progress: packProgress(newSession),
      answered: countAnswered(newSession),
    }).then((id) => {
      sessionRecordRef.current = id;
    });
  };

  const persistSession = useCallback(
    (s, finished = false) => {
      const id = sessionRecordRef.current;
      if (!id || !s) return;
      saveQuestionSession(supabase, id, { progress: packProgress(s), answered: countAnswered(s), finished });
    },
    [supabase]
  );

  // Salva o andamento da sessão aos poucos (depois de uma pausa nas ações).
  useEffect(() => {
    if (screen !== "questions-session" || !session) return;
    const timer = setTimeout(() => persistSession(session), 1200);
    return () => clearTimeout(timer);
  }, [screen, session, persistSession]);

  // Reabre uma sessão do histórico e continua de onde parou.
  const openStoredSession = async (row) => {
    const full = await fetchQuestionSessionFull(supabase, row.id);
    const known = new Set(allQuestions.map((q) => q.id));
    const ids = (full.question_ids || []).filter((id) => known.has(id));
    if (!ids.length) throw new Error("As questões dessa sessão não estão mais disponíveis.");
    if (textsBgRef.current) await textsBgRef.current;
    await hydrateTexts(ids);
    const byId = Object.fromEntries(allQuestions.map((q) => [q.id, q]));
    const pool = ids.map((id) => (textsRef.current[id] ? { ...byId[id], ...textsRef.current[id] } : byId[id]));
    const options = await fetchOptionsForQuestions(supabase, ids);
    sessionLoadRef.current = null; // esta sessão já vem inteira: descarta o que a anterior ainda estiver baixando
    const saved = full.filters || {};
    setFilters((f) => ({ ...f, modoProva: !!saved.modoProva, mostrarAntigas: !!saved.mostrarAntigas, esconderTemas: !!saved.esconderTemas }));
    const restored = unpackProgress(full.progress, ids);
    setSessionQuestionsById(Object.fromEntries(pool.map((q) => [q.id, q])));
    setSessionOptionsByQuestion(options);
    setSession({
      ids,
      index: restored.index,
      selected: restored.selected,
      answers: restored.answers,
      prefilled: restored.prefilled,
      struck: restored.struck,
      startedAt: null,
      durationMs: null,
    });
    sessionRecordRef.current = full.id;
    setScreen("questions-session");
  };

  const deleteSession = async (row) => {
    await deleteQuestionSession(supabase, row.id);
    if (sessionRecordRef.current === row.id) sessionRecordRef.current = null;
    setPastSessions((list) => list.filter((s) => s.id !== row.id));
  };

  const resumeSavedSession = (saved) => {
    sessionRecordRef.current = saved.recordId ?? null;
    setSession(saved.session);
    setSessionQuestionsById(saved.questionsById);
    setSessionOptionsByQuestion(saved.optionsByQuestion);
    setScreen("questions-session");

    // Se a pessoa saiu antes de o resto da sessão chegar, retoma o download do que ficou faltando.
    const ids = saved.session.ids;
    const wanted = new Set(ids);
    const run = {
      base: Object.fromEntries(allQuestions.filter((q) => wanted.has(q.id)).map((q) => [q.id, q])),
      loaded: new Set(ids.filter((id) => saved.questionsById[id] && saved.optionsByQuestion[id])),
      pending: new Map(),
      mostrarAntigas: !!saved.mostrarAntigas,
    };
    sessionLoadRef.current = run;
    const missing = ids.filter((id) => !run.loaded.has(id));
    if (missing.length) loadRestOfSession(run, missing);
  };

  const continueQuestions = () => {
    if (!savedSession) return;
    resumeSavedSession(savedSession);
  };

  // "Continuar" do calendário: volta para as questões do dia de onde a pessoa parou.
  const continueScheduleStudy = () => {
    if (!studySaved) return;
    setScheduleStudy({ ids: studySaved.session.ids, tema: studySaved.tema, day: studySaved.day });
    resumeSavedSession(studySaved);
    setStudySaved(null);
  };

  // Abre uma questão sozinha, vinda do painel de dados. Não cria registro no histórico de sessões, não
  // mexe na sessão guardada ("Continuar") e, ao sair, volta para o painel.
  const openTempQuestion = async (qid) => {
    const base = allQuestions.find((q) => q.id === qid);
    if (!base) throw new Error("Essa questão não está mais disponível.");
    if (textsBgRef.current) await textsBgRef.current;
    await hydrateTexts([qid]);
    const q = textsRef.current[qid] ? { ...base, ...textsRef.current[qid] } : base;
    const options = await fetchOptionsForQuestions(supabase, [qid]);
    sessionRecordRef.current = null;
    sessionLoadRef.current = null;
    setSessionQuestionsById({ [qid]: q });
    setSessionOptionsByQuestion(options);
    setSession({ ids: [qid], index: 0, selected: {}, answers: {}, prefilled: {}, struck: {}, startedAt: null, durationMs: null });
    setTempSession(true);
    setScreen("questions-session");
  };

  const leaveTempSession = () => {
    setSession(null);
    setTempSession(false);
    setScreen("admin-stats");
  };

  const backFromSession = () => {
    if (tempSession) {
      leaveTempSession();
      return;
    }
    if (scheduleTest || scheduleStudy) {
      // Sair no meio da prova teste descarta a prova e volta para o Cronograma. Nas questões do dia, a sessão fica guardada (com o que já
      // foi respondido) para o "Continuar" do calendário.
      if (scheduleStudy && session && (session.index > 0 || countAnswered(session) > 0)) {
        setStudySaved({ tema: scheduleStudy.tema, day: scheduleStudy.day, session, questionsById: sessionQuestionsById, optionsByQuestion: sessionOptionsByQuestion });
      }
      sessionLoadRef.current = null;
      setSession(null);
      setScheduleTest(null);
      setScheduleStudy(null);
      setScreen("schedule");
      return;
    }
    persistSession(session);
    setSavedSession({
      session,
      questionsById: sessionQuestionsById,
      optionsByQuestion: sessionOptionsByQuestion,
      recordId: sessionRecordRef.current,
      mostrarAntigas: !!sessionLoadRef.current?.mostrarAntigas,
    });
    sessionLoadRef.current = null; // o que ainda estava chegando é descartado; "Continuar" retoma de onde parou
    setSession(null);
    setScreen("questions-filters");
  };

  const answerQuestion = async (qid, selected) => {
    const result = await recordAnswer(supabase, qid, selected, false);
    return { selected, ...result };
  };

  const finishQuestions = async () => {
    if (tempSession) {
      leaveTempSession();
      return;
    }
    if (sessionFilters.modoProva) {
      // A revisão mostra todas as questões: espera as que ainda estão chegando. Se alguma não chegar, só ela fica fora.
      await loadSessionIds(session.ids).catch(() => {});
      const withKey = await fetchOptionsWithAnswerKey(supabase, session.ids);
      setSessionOptionsByQuestion(withKey);
    }
    sessionLoadRef.current = null;
    if (scheduleStudy) {
      setScheduleStudyResult({ tema: scheduleStudy.tema, day: scheduleStudy.day });
      setStudySaved(null);
    }
    if (scheduleTest) {
      // Prova teste: guarda o resultado por tema para o Cronograma preencher o conhecimento ao reabrir.
      const temaOf = Object.fromEntries(allQuestions.map((q) => [q.id, studyTheme(q.tema) || q.tema]));
      setScheduleTestResult({ byTheme: testResultByTheme(scheduleTest.ids, temaOf, session.answers), size: scheduleTest.ids.length });
    }
    // Sessão concluída não fica em "Sessões antigas": o registro é apagado ao finalizar.
    const finishedId = sessionRecordRef.current;
    sessionRecordRef.current = null;
    if (finishedId) deleteQuestionSession(supabase, finishedId).catch(() => {});
    setSavedSession(null);
    setScreen("questions-results");
  };

  /* ---- Flashcards ---- */
  const startFlashcards = async (tema, qtd, aleatorio, tamanho, favoritasOnly = false) => {
    // Personalização: tira o que a pessoa mandou para a lixeira e inclui os flashcards que ela criou.
    const personal = { trash: true, custom: true };
    let pool =
      tema === DROPDOWN_ALL
        ? await fetchAllFlashcards(supabase, personal)
        : await fetchFlashcardsByTheme(supabase, tema, personal);
    if (favoritasOnly) pool = pool.filter((f) => flashFavorites.has(f.id));
    // Com "Todos" os temas e quantidade limitada, embaralha sempre (senão ficaria
    // presa aos primeiros temas). Nos demais casos, sem Aleatorizar, segue a ordem
    // de aula: por tema, na sequência didática (ordem).
    if (aleatorio || (tema === DROPDOWN_ALL && qtd !== "Todos")) pool = shuffle(pool);
    else pool = sortLesson(pool);
    if (qtd !== "Todos") pool = pool.slice(0, qtd);
    setFlashSession({
      ids: pool.map((f) => f.id),
      index: 0,
      flipped: {},
      viewed: {},
      cardsById: Object.fromEntries(pool.map((f) => [f.id, f])),
      fontSize: tamanho || "md",
    });
    setScreen("flashcards-session");
  };

  const finishFlashcards = async () => {
    if (scheduleStudy?.phase === "flashcards") {
      // Flashcards do dia concluídos: abre as questões do dia (o flashcard fica na tela até elas chegarem).
      try {
        await openStudyQuestions(scheduleStudy);
      } catch {
        setScheduleStudy(null);
        setScreen("schedule");
      }
      setFlashSession(null);
      return;
    }
    setFlashSession(null);
    setScreen("home");
  };

  // Voltar dos flashcards do dia: descarta e volta para o Cronograma (o que já foi visto fica no histórico).
  const backFromStudyFlashcards = () => {
    setFlashSession(null);
    setScheduleStudy(null);
    setScreen("schedule");
  };

  // Recarrega as contagens por tema/favoritos (depois de criar, mandar para a lixeira ou restaurar).
  const refreshFlashcardCounts = useCallback(async () => {
    const { themeCounts, favoriteCounts, favorites } = await fetchFlashcardCounts(supabase, { trash: true, custom: true });
    setThemeCounts(themeCounts);
    setFavoriteCounts(favoriteCounts);
    setFlashFavorites(favorites);
  }, [supabase]);

  // Estrela do flashcard (só da própria pessoa): atualiza na hora e desfaz se der erro.
  const toggleFlashcardFavorite = async (card) => {
    const next = !flashFavorites.has(card.id);
    const apply = (on) => {
      setFlashFavorites((s) => {
        const copy = new Set(s);
        if (on) copy.add(card.id);
        else copy.delete(card.id);
        return copy;
      });
      setFavoriteCounts((c) => ({ ...c, [card.tema]: Math.max(0, (c[card.tema] || 0) + (on ? 1 : -1)) }));
    };
    apply(next);
    try {
      await setFlashcardFavorite(supabase, userId, card.id, next);
    } catch {
      apply(!next);
    }
  };

  const createCustomCard = async (data) => {
    const card = await createCustomFlashcard(supabase, userId, data);
    await refreshFlashcardCounts();
    return card;
  };

  const restoreCard = async (card) => {
    await restoreFromTrash(supabase, userId, card.id);
    await refreshFlashcardCounts();
  };

  const deleteCustomCardForever = async (card) => {
    await deleteCustomForever(supabase, userId, card.id);
    await refreshFlashcardCounts();
  };

  // Manda o flashcard atual para a lixeira (só dessa pessoa) e o tira da sessão em andamento.
  const trashCurrentFlashcard = async (card) => {
    await sendToTrash(supabase, userId, card);
    const remaining = flashSession.ids.filter((id) => id !== card.id);
    if (remaining.length === 0) {
      finishFlashcards();
      return;
    }
    setFlashSession((s) => {
      const ids = s.ids.filter((id) => id !== card.id);
      const removedAt = s.ids.indexOf(card.id);
      const index = Math.min(removedAt < s.index ? s.index - 1 : s.index, ids.length - 1);
      const { [card.id]: _f, ...flipped } = s.flipped;
      const { [card.id]: _c, ...cardsById } = s.cardsById;
      return { ...s, ids, index, flipped, cardsById };
    });
  };

  const viewFlashcard = useCallback(
    (flashcardId) => {
      recordFlashcardView(supabase, userId, flashcardId).catch(() => {});
    },
    [supabase, userId]
  );

  /* ---- Missão diária ---- */
  const startDaily = async () => {
    if (missionDone) {
      setScreen("daily-done");
      return;
    }
    // O dia virou com a missão fechada (fora da tela da missão): os "acréscimos"
    // só valem pra quem continua com ela aberta. Descarta a missão e a sessão
    // de ontem — vale a missão do dia novo.
    const stale = dailyDateRef.current !== null && dailyDateRef.current !== todayStr();
    if (stale) clearDaily();
    // Reaproveita o que já foi pré-carregado em segundo plano; só espera se o
    // usuário clicou antes desse carregamento terminar.
    if (stale || !dailyItems) {
      await prefetchDaily();
    }
    setDailySession((s) => s || { index: 0, selected: {}, answers: {}, flipped: {}, viewed: {} });
    setScreen("daily-session");
  };

  const dailyAnswer = async (qid, selected) => {
    const result = await recordAnswer(supabase, qid, selected, true);
    return { selected, ...result };
  };

  const finishDaily = async () => {
    const { streak, last_mission_date, bandages, bandage_earned, bandage_used } = await completeDailyMission(supabase);
    setProfile((p) => ({ ...p, streak: access.active ? streak : p.streak, last_mission_date, bandages: bandages ?? p.bandages }));
    // Avisos da tela "Missão concluída": ganhou uma bandagem agora, ou uma bandagem cobriu um dia perdido.
    setMissionReward({ earned: !!bandage_earned, used: !!bandage_used });
    // Limpa a sessão concluída — se não, um eventual desalinhamento no cálculo
    // de "hoje" (ex.: logo após mudar a virada do dia) deixaria a próxima
    // entrada na Missão Diária caindo de volta no último item já respondido.
    clearDaily();
    setScreen("daily-done");
    offerPush("mission");
  };

  // Se a virada do dia acontece com a pessoa ainda dentro da missão (sem ter
  // concluído), fecha a missão, zera a streak e volta pra tela inicial —
  // perder o prazo quebra a sequência.
  const expireDaily = useCallback(async () => {
    try {
      const { streak } = await expireDailyMission(supabase);
      setProfile((p) => ({ ...p, streak: access.active ? streak : p.streak }));
    } catch {
      // melhor deixar a streak como está do que travar o usuário na missão vencida
    }
    clearDaily();
    setScreen("home");
  }, [supabase, clearDaily, access.active]);

  useEffect(() => {
    if (screen !== "daily-session") return;
    // Dá alguns minutos de tolerância após a virada do dia: se a pessoa já
    // estava respondendo a missão, ela pode terminar dentro desse prazo
    // sem perder a sequência. Só expira se passar desse tempo.
    const timer = setTimeout(expireDaily, msUntilNextDayBoundary() + MISSION_GRACE_MS);
    return () => clearTimeout(timer);
  }, [screen, expireDaily]);

  /* ---- Conta ---- */
  const saveDisplayName = async (name) => {
    await updateDisplayName(supabase, userId, name);
    setProfile((p) => ({ ...p, name }));
  };

  const saveStatsVisibility = async (visible) => {
    await updateStatsVisibility(supabase, userId, visible);
    setProfile((p) => ({ ...p, stats_visible_to_friends: visible }));
  };

  const saveRankingVisibility = async (visible) => {
    await updateRankingVisibility(supabase, userId, visible);
    setProfile((p) => ({ ...p, ranking_visible: visible }));
  };

  const saveQuestionFontSize = (size) => {
    setFilters((f) => ({ ...f, fontSize: size }));
    updateQuestionFontSize(supabase, userId, size).catch(() => {});
  };

  const saveFlashcardFontSize = (size) => {
    setFlashcardFontSize(size);
    updateFlashcardFontSize(supabase, userId, size).catch(() => {});
  };

  const addFriend = async (target) => {
    // target: texto digitado (nome exato ou código) ou { id, name } de uma sugestão
    const result = typeof target === "string" ? await addFriendByName(supabase, target) : await addFriendById(supabase, target);
    if (result.status === "accepted") {
      setFriends((f) => [...f, result.friend]);
    }
    return result;
  };

  const respondRequest = async (requesterId, accept) => {
    await respondToFriendRequest(supabase, requesterId, accept);
    await refreshFriends();
  };

  const goToAccountFriends = () => {
    setAccountFocus("friends");
    setScreen("account");
  };

  const signOut = () => signOutAndLeave(supabase);

  const temas = useMemo(() => deriveFilterOptions(allQuestions).temas, [allQuestions]);

  if (loadError) {
    return (
      <div style={{ padding: 60, textAlign: "center", color: t.textMuted }}>
        <div style={{ marginBottom: 16 }}>Não foi possível carregar. Confira sua conexão e tente de novo.</div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setLoadAttempt((n) => n + 1);
          }}
          style={{ padding: "12px 22px", fontSize: 15, fontWeight: 600, borderRadius: 10, border: `1px solid ${t.textMuted}`, background: "transparent", color: t.text, cursor: "pointer" }}
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (loading || !profile) {
    return (
      <div style={{ padding: 60, textAlign: "center", color: t.textMuted }}>Carregando…</div>
    );
  }

  // Sem assinatura ativa, Questões e Flashcards mostram a tela de assinatura no lugar.
  // A Missão diária e os Desafios têm as próprias telas e continuam livres.
  const paywalled = !access.active && LOCKED_SCREENS.includes(screen);
  // O Cronograma ainda é protótipo: só a conta administradora (a mesma do Painel de dados) abre; para as outras o cartão fica travado.
  const isAdminUser = ADMIN_DASHBOARD_EMAILS.includes((userEmail || "").toLowerCase());
  const showHeader = !HIDDEN_HEADER_SCREENS.includes(screen) && !challengeAnswering;
  return (
    <div id="swipe-root">
      <SwipeBack rootId="swipe-root" />
      {pushPrompt && <PushPrompt supabase={supabase} userId={userId} kind={pushPrompt} onClose={() => setPushPrompt(null)} />}
      <PaymentReturn status={paymentReturn} active={access.active} expiresAt={access.expiresAt} />
      {screen === "home" && quizReward && <QuizReward reward={quizReward} onClose={() => window.location.replace("/")} />}
      {screen === "home" && couponOffer && !quizReward && <CouponOffer supabase={supabase} offer={couponOffer} onClose={() => setCouponOffer(null)} />}
      {screen === "home" && expiryDays !== null && (
        <ExpiryNotice access={access} days={expiryDays} onExtend={() => closeExpiryNotice(true)} onLater={() => closeExpiryNotice(false)} />
      )}
      {showHeader && <Header streak={profile.streak} onNavigate={setScreen} missionDone={missionDone} onOpenStreak={() => setStreakOpen(true)} />}
      {streakOpen && <StreakSheet supabase={supabase} profile={profile} streak={profile.streak} subscribed={access.active} friends={friends} cachedStreaks={friendsStreaks} onLoaded={setFriendsStreaks} onClose={() => setStreakOpen(false)} />}

      {(paywalled || screen === "plans") && <PaywallScreen access={access} onBack={() => setScreen("home")} />}

      {screen === "home" && (
        <HomeScreen
          name={profile.name}
          locked={!access.active}
          onNavigate={setScreen}
          missionDone={missionDone}
          onOpenDaily={() => (missionDone ? setScreen("daily-done") : startDaily())}
          pendingChallengesCount={challenges.filter((c) => c.status === "pending" && c.myAnswered < c.qtd).length}
          scheduleLocked={!isAdminUser}
        />
      )}

      {screen === "schedule" && isAdminUser && (
        <ScheduleScreen
          supabase={supabase}
          userId={userId}
          allQuestions={allQuestions}
          onBack={() => setScreen("home")}
          onStartTest={startScheduleTest}
          onStartStudy={startScheduleStudy}
          resumeStudy={studySaved ? { tema: studySaved.tema, day: studySaved.day, answered: countAnswered(studySaved.session), total: studySaved.session.ids.length } : null}
          onContinueStudy={continueScheduleStudy}
          studyResult={scheduleStudyResult}
          onStudyResultUsed={() => setScheduleStudyResult(null)}
          loadTexts={loadQuestionTexts}
          testResult={scheduleTestResult}
          onTestResultUsed={() => setScheduleTestResult(null)}
        />
      )}

      {screen === "account" && (
        <AccountScreen
          supabase={supabase}
          userId={userId}
          userEmail={userEmail}
          profile={profile}
          stats={stats}
          allQuestions={allQuestions}
          friends={friends}
          incomingRequests={incomingRequests}
          access={access}
          initialFocus={accountFocus}
          onFocusConsumed={() => setAccountFocus(null)}
          onNavigate={(s) => {
            if (s === "stats") setStatsReturn("account");
            setScreen(s);
          }}
          onSaveName={saveDisplayName}
          onSaveStatsVisibility={saveStatsVisibility}
          onSaveRankingVisibility={saveRankingVisibility}
          onAddFriend={addFriend}
          onRespondRequest={respondRequest}
          onRefreshFriends={refreshFriends}
          onSignOut={signOut}
        />
      )}

      {screen === "ranking" && <RankingScreen supabase={supabase} userId={userId} onNavigate={setScreen} friends={friends} />}

      {screen === "admin-stats" && ADMIN_DASHBOARD_EMAILS.includes((userEmail || "").toLowerCase()) && (
        <AdminStatsScreen supabase={supabase} onBack={() => setScreen("account")} tab={adminTab} onTab={setAdminTab} onOpenQuestion={openTempQuestion} />
      )}

      {screen === "stats" && (
        <StatsScreen
          supabase={supabase}
          userId={userId}
          allQuestions={allQuestions}
          challenges={challenges}
          onNavigate={(s) => {
            // O botão Voltar das Estatísticas volta para onde a pessoa veio (Minha Conta ou Questões).
            const back = s === "account" ? statsReturn : s;
            setStatsReturn("account");
            setScreen(back);
          }}
        />
      )}

      {!paywalled && screen === "questions-filters" && (
        <QuestionsFilterScreen
          allQuestions={allQuestions}
          favorites={favorites}
          answeredIds={answeredIds}
          wrongIds={wrongIds}
          filters={filters}
          setFilters={setFilters}
          onSetFontSize={saveQuestionFontSize}
          onStart={startQuestions}
          onContinue={continueQuestions}
          hasSavedSession={!!savedSession}
          pastSessions={pastSessions}
          onResumeSession={openStoredSession}
          onDeleteSession={deleteSession}
          onNavigate={setScreen}
        />
      )}

      {!paywalled && screen === "questions-session" && session && (
        <QuestionsSessionScreen
          supabase={supabase}
          userId={userId}
          session={session}
          setSession={setSession}
          questionsById={sessionQuestionsById}
          optionsByQuestion={sessionOptionsByQuestion}
          filters={sessionFilters}
          favorites={favorites}
          onToggleFav={toggleFav}
          onAnswer={answerQuestion}
          onFinish={finishQuestions}
          onBack={backFromSession}
          onNeedQuestions={(ids) => loadSessionIds(ids)}
        />
      )}

      {!paywalled && screen === "questions-results" && session && (
        <QuestionsResultsScreen
          session={session}
          questionsById={sessionQuestionsById}
          optionsByQuestion={sessionOptionsByQuestion}
          filters={sessionFilters}
          backLabel={scheduleTest || scheduleStudy ? "Voltar ao cronograma" : undefined}
          onNavigate={(s) => {
            setSession(null);
            if (scheduleTest || scheduleStudy) {
              setScheduleTest(null);
              setScheduleStudy(null);
              setScreen("schedule");
            } else {
              setScreen(s);
            }
          }}
        />
      )}

      {!paywalled && screen === "flashcards-select" && (
        <FlashcardsSelectScreen
          themeCounts={themeCounts}
          favoriteCounts={favoriteCounts}
          tamanho={flashcardFontSize}
          onSetTamanho={saveFlashcardFontSize}
          onStart={startFlashcards}
          onNavigate={setScreen}
          hasSavedFlashSession={!!flashSession}
          onContinueFlashcards={() => setScreen("flashcards-session")}
          onCreateCustom={createCustomCard}
          onLoadTrash={() => fetchTrash(supabase, userId)}
          onRestore={restoreCard}
          onDeleteForever={deleteCustomCardForever}
        />
      )}

      {!paywalled && screen === "flashcards-session" && flashSession && (
        <FlashcardsSessionScreen
          supabase={supabase}
          userId={userId}
          session={flashSession}
          setSession={setFlashSession}
          onNavigate={(s) => (scheduleStudy?.phase === "flashcards" ? backFromStudyFlashcards() : setScreen(s))}
          onFinish={finishFlashcards}
          onView={viewFlashcard}
          onTrash={trashCurrentFlashcard}
          favorites={flashFavorites}
          onToggleFavorite={toggleFlashcardFavorite}
          fontSize={flashcardFontSize}
        />
      )}

      {screen === "daily-session" && dailyItems && dailySession && (
        <DailyMissionScreen
          items={dailyItems}
          optionsByQuestion={dailyOptionsByQuestion}
          session={dailySession}
          setSession={setDailySession}
          onAnswer={dailyAnswer}
          onFinishDaily={finishDaily}
          onNavigate={setScreen}
          favorites={favorites}
          onToggleFav={toggleFav}
          onView={viewFlashcard}
          questionFontSize={filters.fontSize}
          flashcardFontSize={flashcardFontSize}
        />
      )}

      {screen === "daily-done" && (
        <DailyDoneScreen supabase={supabase} userId={userId} streak={profile.streak} friends={friends} onNavigate={setScreen} canChooseFormat={access.active} reward={missionReward} />
      )}

      {screen === "challenges" && (
        <ChallengesScreen
          supabase={supabase}
          userId={userId}
          friends={friends}
          challenges={challenges}
          temas={temas}
          onRefreshChallenges={refreshChallenges}
          onNavigate={setScreen}
          onGoToAccountFriends={goToAccountFriends}
          dailyLimit={access.active ? PAID_CHALLENGES_PER_DAY : FREE_CHALLENGES_PER_DAY}
          maxQuestions={access.active ? PAID_CHALLENGE_QUESTIONS : FREE_CHALLENGE_QUESTIONS}
          isFree={!access.active}
          onAnsweringChange={setChallengeAnswering}
          onOfferPush={offerPush}
          fontSize={filters.fontSize}
        />
      )}
    </div>
  );
}
