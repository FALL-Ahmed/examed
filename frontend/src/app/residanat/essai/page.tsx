'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ChevronDown, Loader2, Lock } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { QuestionCard } from '@/components/QuestionCard';
import { publicApi, settingsApi } from '@/lib/api';
import { groupByDiscipline } from '@/lib/residanat-disciplines';
import { useFrench } from '../../challenge-residanat/_lib';

// Essai gratuit du Résidanat, sans compte. Les chapitres ouverts sont décidés par le serveur (RESIDENT_FREE_CHAPTERS).
const REGISTER = '/register?concours=residanat';
const SERIES = 20;

type Chapter = { id: string; name: string; order: number; questions: number; free?: boolean };
type Module = { id: string; name: string; order: number; chapters: Chapter[] };

type Locked = { title: string; module: string; chapters: Chapter[] };

const fmt = (n: number) => n.toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0');
const norm = (s: string) => s.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean).sort().join(',');

export default function EssaiResidanatPage() {
  useFrench();
  const router = useRouter();
  const [data, setData] = useState<{ modules: Module[]; totalQuestions: number; totalChapters: number } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState<string | null>(null);
  const [chapter, setChapter] = useState<{ module: Module; chapter: Chapter } | null>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [idx, setIdx] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [locked, setLocked] = useState<Locked | null>(null);
  const track = useRef<any>(null);

  useEffect(() => {
    // Inscriptions Résidanat fermées (switch admin) → l'essai n'est plus accessible non plus
    settingsApi.features().then((r) => { if (r.data.residanatRegistrationEnabled === false) router.replace('/'); }).catch(() => {});
    publicApi.residanatFree().then((r) => setData(r.data)).catch(() => setError('Impossible de charger les chapitres. Vérifiez votre connexion et rechargez la page.'));
  }, [router]);

  useEffect(() => {
    if (!locked) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLocked(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked]);

  // Tout le programme, disciplines ouvertes à l'essai en premier ; le reste est grisé avec un cadenas
  const disciplines = useMemo(() => (data?.modules ?? []).flatMap((m) =>
    groupByDiscipline(m.order, m.chapters).map((g) => ({
      key: `${m.id}:${g.name}`, module: m, name: g.name, chapters: g.subs, freeCount: g.subs.filter((c) => c.free).length,
    }))).sort((a, b) => Number(b.freeCount > 0) - Number(a.freeCount > 0)), [data]);
  const freeChapters = disciplines.flatMap((d) => d.chapters.filter((c) => c.free));
  const freeQ = freeChapters.reduce((n, c) => n + c.questions, 0);
  const freeC = freeChapters.length;

  const event = (eventType: string, extra?: any) => { if (track.current) publicApi.trackFreePracticeEvent({ ...track.current, eventType, ...extra }); };

  async function start(module: Module, c: Chapter) {
    if (starting) return;
    setStarting(c.id); setError('');
    try {
      const { data: qs } = await publicApi.freePractice(module.id, module.name, SERIES, 'fr', c.id);
      if (!qs.length) throw new Error();
      track.current = {
        sessionId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        themeId: module.id, themeName: module.name, subThemeId: c.id, subThemeName: c.name, lang: 'fr',
      };
      try { localStorage.setItem('albourour_source', 'free-practice'); } catch {}
      event('start', { count: qs.length });
      setChapter({ module, chapter: c }); setQuestions(qs); setIdx(0); setCorrect(0);
      window.scrollTo({ top: 0 });
    } catch {
      setError('Impossible de lancer la série. Réessayez.');
    } finally { setStarting(null); }
  }

  function next() {
    if (idx + 1 === questions.length) event('complete', { count: questions.length });
    setIdx(idx + 1);
    window.scrollTo({ top: 0 });
  }

  const q = questions[idx];
  const finished = questions.length > 0 && !q;
  const cta = (label: string) => (
    <Link href={REGISTER} onClick={() => event('cta_click')}
      className="inline-flex w-full sm:w-auto items-center justify-center gap-2 h-12 px-6 rounded-md bg-sky-600 text-white text-sm font-bold hover:bg-sky-700 transition-colors duration-150">
      {label} <ArrowRight className="w-4 h-4" />
    </Link>
  );

  const premiumTag = (
    <span className="flex-shrink-0 inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
      <Lock className="w-3.5 h-3.5" /> Premium
    </span>
  );

  return (
    <div className="min-h-screen bg-background" dir="ltr">
      <header className="sticky top-0 z-20 bg-card border-b border-border h-14 flex items-center justify-between px-4">
        <Link href="/residanat"><BrandLogo /></Link>
        <Link href={REGISTER} className="text-xs font-bold px-3 py-2 rounded-md text-white bg-sky-600 hover:bg-sky-700 transition-colors duration-150">S&apos;inscrire</Link>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-6">
        {error && <p role="alert" className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-4 py-2.5">{error}</p>}

        {q && chapter ? (
          <>
            <div className="flex items-center justify-between gap-3 mb-3 text-sm">
              <span className="min-w-0 truncate text-muted-foreground">{chapter.chapter.name}</span>
              <button type="button" onClick={() => setQuestions([])} className="flex-shrink-0 underline underline-offset-2 text-muted-foreground hover:text-foreground">Quitter</button>
            </div>
            <QuestionCard key={q.id} hideFavorite
              question={{ ...q, choiceE: q.choiceE ?? undefined, imageUrl: q.imageUrl ?? undefined, theme: chapter.module.name, subTheme: chapter.chapter.name, isMultiple: q.correctAnswer.split(',').length > 1 }}
              questionNumber={idx + 1} totalQuestions={questions.length} isLast={idx === questions.length - 1}
              onAnswer={async (answer) => {
                const isCorrect = norm(answer) === norm(q.correctAnswer);
                if (isCorrect) setCorrect((n) => n + 1);
                event('answer', { questionN: idx + 1, isCorrect });
                return { isCorrect, correctAnswer: q.correctAnswer, explanation: q.explanation, imageUrl: q.imageUrl ?? undefined };
              }}
              onNext={next}
            />
          </>
        ) : finished && chapter ? (
          <section className="bg-card border border-border rounded-lg p-6 text-center">
            <p className="text-sm text-muted-foreground">{chapter.chapter.name}</p>
            <p className="mt-2 text-4xl font-bold tabular-nums text-foreground">{correct} / {questions.length}</p>
            <p className="mt-1 text-sm text-muted-foreground">réponses justes</p>
            {data && (
              <p className="mt-6 text-sm text-foreground">
                Avec un compte Résident, vous accédez aux {data.totalChapters} chapitres du programme et à {fmt(data.totalQuestions)} questions corrigées.
              </p>
            )}
            <div className="mt-4">{cta('Créer mon compte Résident')}</div>
            <div className="mt-5 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-medium">
              <button type="button" onClick={() => start(chapter.module, chapter.chapter)} disabled={!!starting} className="text-sky-700 hover:underline underline-offset-2">Refaire une série sur ce chapitre</button>
              <button type="button" onClick={() => setQuestions([])} className="text-sky-700 hover:underline underline-offset-2">Choisir un autre chapitre</button>
            </div>
          </section>
        ) : !data ? (
          !error && <div className="flex justify-center py-24"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Essai gratuit du Résidanat</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {fmt(freeQ)} questions corrigées dans {freeC} chapitres, sans compte et sans paiement. Choisissez une discipline, puis un chapitre : vous faites une série de {SERIES} questions.
            </p>

            <div className="mt-6 bg-card border border-border rounded-lg divide-y divide-border overflow-hidden">
              {disciplines.map((d) => {
                const isLocked = !d.freeCount;
                const isOpen = !isLocked && open.has(d.key);
                return (
                  <section key={d.key}>
                    <button type="button" aria-expanded={isLocked ? undefined : isOpen} aria-haspopup={isLocked ? 'dialog' : undefined}
                      onClick={() => isLocked
                        ? setLocked({ title: d.name, module: d.module.name, chapters: d.chapters })
                        : setOpen((p) => { const n = new Set(p); n.has(d.key) ? n.delete(d.key) : n.add(d.key); return n; })}
                      className={`w-full flex items-center gap-3 px-4 py-4 text-left transition-colors duration-150 ${isLocked ? 'bg-secondary/50 hover:bg-secondary' : 'hover:bg-secondary/40'}`}>
                      <span className="flex-1 min-w-0">
                        <span className="block text-xs text-muted-foreground">{d.module.name}</span>
                        <span className={`block font-bold ${isLocked ? 'text-muted-foreground' : 'text-foreground'}`}>{d.name}</span>
                        <span className="block text-xs text-muted-foreground tabular-nums">
                          {d.chapters.length} chapitre{d.chapters.length > 1 ? 's' : ''} · {fmt(d.chapters.reduce((n, c) => n + c.questions, 0))} questions
                          {d.freeCount > 0 && d.freeCount < d.chapters.length && ` · ${d.freeCount} gratuit${d.freeCount > 1 ? 's' : ''}`}
                        </span>
                      </span>
                      {isLocked ? premiumTag : <ChevronDown className={`w-4 h-4 flex-shrink-0 text-muted-foreground transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />}
                    </button>
                    {isOpen && (
                      <ul className="border-t border-border">
                        {d.chapters.map((c) => (
                          <li key={c.id} className="border-b border-border/50 last:border-b-0">
                            <button type="button" disabled={!!starting} aria-haspopup={c.free ? undefined : 'dialog'}
                              onClick={() => c.free ? start(d.module, c) : setLocked({ title: c.name, module: d.name, chapters: [] })}
                              className={`w-full flex items-center gap-3 px-4 min-h-[48px] py-2 text-left transition-colors duration-150 disabled:opacity-60 ${c.free ? 'hover:bg-secondary/40' : 'bg-secondary/50 hover:bg-secondary'}`}>
                              <span className="w-6 text-xs tabular-nums text-muted-foreground">{String(c.order).padStart(2, '0')}</span>
                              <span className={`flex-1 min-w-0 text-sm ${c.free ? 'text-foreground' : 'text-muted-foreground'}`}>{c.name}</span>
                              {!c.free ? premiumTag : starting === c.id
                                ? <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
                                : <span className="flex-shrink-0 text-sm font-semibold text-sky-700">Commencer</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>

            <p className="mt-8 mb-3 text-sm text-foreground">Pour accéder à tout le programme ({data.totalChapters} chapitres, {fmt(data.totalQuestions)} questions) :</p>
            {cta('Créer mon compte Résident')}
          </>
        )}
      </main>

      {locked && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setLocked(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="locked-title" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm max-h-[85vh] flex flex-col bg-card border border-border rounded-lg p-5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Lock className="w-3.5 h-3.5" /> Réservé aux abonnés Premium</p>
            <h2 id="locked-title" className="mt-2 text-lg font-bold text-foreground">{locked.title}</h2>
            <p className="text-xs text-muted-foreground">{locked.module}</p>
            {locked.chapters.length > 0 && (
              <ul className="mt-4 min-h-0 overflow-y-auto border-y border-border divide-y divide-border/50">
                {locked.chapters.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 py-2 text-sm text-muted-foreground">
                    <span className="flex-1 min-w-0">{c.name}</span>
                    <Lock className="w-3.5 h-3.5 flex-shrink-0" />
                  </li>
                ))}
              </ul>
            )}
            {data && (
              <p className="mt-4 text-sm leading-relaxed text-foreground">
                Passez Premium pour ouvrir les {data.totalChapters} chapitres du programme et leurs {fmt(data.totalQuestions)} questions corrigées.
              </p>
            )}
            <Link href={REGISTER} autoFocus onClick={() => event('cta_click')}
              className="mt-4 flex items-center justify-center gap-2 h-12 flex-shrink-0 rounded-md bg-sky-600 text-white text-sm font-bold hover:bg-sky-700 transition-colors duration-150">
              Passer Premium <ArrowRight className="w-4 h-4" />
            </Link>
            <button type="button" onClick={() => setLocked(null)} className="mt-1 h-11 flex-shrink-0 text-sm text-muted-foreground hover:text-foreground">Continuer l&apos;essai gratuit</button>
          </div>
        </div>
      )}
    </div>
  );
}
