'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight, Loader2, Play, Timer, BookOpen, Search, X, SlidersHorizontal } from 'lucide-react';
import { themesApi, attemptsApi } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { rememberSeries } from '@/lib/series';
import { groupByDiscipline } from '@/lib/residanat-disciplines';

/**
 * Écran d'accueil des résidents (style « banque de questions ») :
 * on coche un ou plusieurs chapitres, on choisit le mode et le nombre de questions, puis on lance la série.
 */
type Sub = { id: string; name: string; order: number; _count?: { questions: number } };
type Theme = { id: string; name: string; order: number; subThemes: Sub[] };
type Stat = { attempted: number; correct: number };

const SEL_KEY = 'res_home_selection_v2';
const SERIES_SIZE = 50; // Résidanat : séries de 50 questions, sans choix

/** Case à cocher avec état « partiel » */
function Check({ checked, partial, onChange, label }: { checked: boolean; partial?: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={partial ? 'mixed' : checked} aria-label={label} onClick={onChange}
      className={`w-4 h-4 flex-shrink-0 rounded-[4px] border flex items-center justify-center transition-colors duration-150
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40 focus-visible:ring-offset-1
        ${checked || partial ? 'bg-sky-700 border-sky-700' : 'bg-card border-gray-400/70 hover:border-sky-700'}`}>
      {checked && <svg viewBox="0 0 12 12" className="w-2.5 h-2.5"><path d="M2.5 6.5l2.2 2.2L9.5 3.8" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      {!checked && partial && <span className="w-2 h-[1.5px] bg-white rounded" />}
    </button>
  );
}

/** Minuscules sans accents, pour la recherche */
const norm = (s: string) => Array.from(s.normalize('NFD'))
  .filter((c) => { const n = c.charCodeAt(0); return n < 0x300 || n > 0x36f; }) // retire les accents
  .join('').toLowerCase();

/** Progression : « faites / total » en chiffres alignés + barre fine (vert = justes, rouge = fausses) */
const Progress = ({ done, total, correct }: { done: number; total: number; correct: number }) => (
  <span className="flex items-center gap-3 flex-shrink-0">
    <span className="hidden sm:flex w-16 h-1 rounded-full bg-secondary overflow-hidden" aria-hidden>
      {total > 0 && done > 0 && <>
        <span className="h-full bg-emerald-600/80" style={{ width: `${(correct / total) * 100}%` }} />
        <span className="h-full bg-rose-500/70" style={{ width: `${((done - correct) / total) * 100}%` }} />
      </>}
    </span>
    <span className="sm:w-[5.5rem] text-right text-xs tabular-nums text-muted-foreground whitespace-nowrap rounded-full bg-secondary px-2 py-0.5 sm:bg-transparent sm:p-0">
      <span className={done > 0 ? 'text-foreground font-medium' : ''}>{fmt(done)}</span> / {fmt(total)}
    </span>
  </span>
);

/** Nombre au format français avec espace insécable classique (rendu identique partout) */
const fmt = (n: number) => n.toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0');

const fieldLabel = 'block text-[13px] font-medium text-foreground mb-2';

export function ResidentHome() {
  const router = useRouter();
  const { user } = useAuthStore();
  const [themes, setThemes] = useState<Theme[]>([]);
  const [stats, setStats] = useState<Record<string, Stat>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [openDisc, setOpenDisc] = useState<Set<string>>(new Set()); // disciplines dépliées (repliées par défaut)
  const [mode, setMode] = useState<'standard' | 'timed'>('standard');
  const [source, setSource] = useState<'new' | 'all'>('new');
  const count = SERIES_SIZE;
  const [minutes, setMinutes] = useState(75);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hint, setHint] = useState('');
  useEffect(() => { setHint(''); }, [selected, source]);

  useEffect(() => {
    Promise.all([themesApi.all('fr'), attemptsApi.subThemeStats().catch(() => ({ data: [] }))])
      .then(([t, s]) => {
        const sorted: Theme[] = [...t.data].sort((a: Theme, b: Theme) => a.order - b.order)
          .map((th: Theme) => ({ ...th, subThemes: [...th.subThemes].sort((a, b) => a.order - b.order) }));
        setThemes(sorted);
        setStats(Object.fromEntries((s.data as any[]).map((r) => [r.subThemeId, { attempted: r.attempted, correct: r.correct }])));
        // Modules repliés par défaut : l'étudiant déplie celui qu'il veut (la recherche déplie automatiquement)
        // Rien n'est coché à l'arrivée : plus de sélection mémorisée (une ancienne sélection oubliée gênait).
        // On efface aussi l'ancienne sélection stockée par les versions précédentes.
        try { localStorage.removeItem(SEL_KEY); } catch {}
      })
      .catch(() => setError('Impossible de charger les chapitres.'))
      .finally(() => setLoading(false));
  }, []);

  const allSubs = useMemo(() => themes.flatMap((t) => t.subThemes), [themes]);
  const total = (s: Sub) => s._count?.questions ?? 0;
  const done = (s: Sub) => Math.min(stats[s.id]?.attempted ?? 0, total(s));
  const sumTotal = (subs: Sub[]) => subs.reduce((a, s) => a + total(s), 0);
  const sumDone = (subs: Sub[]) => subs.reduce((a, s) => a + done(s), 0);
  const good = (s: Sub) => Math.min(stats[s.id]?.correct ?? 0, done(s));
  const sumGood = (subs: Sub[]) => subs.reduce((a, s) => a + good(s), 0);

  const chosen = allSubs.filter((s) => selected.has(s.id));
  const found = source === 'new' ? sumTotal(chosen) - sumDone(chosen) : sumTotal(chosen);
  const effectiveCount = Math.min(count, found);

  function toggle(ids: string[]) {
    setSelected((prev) => {
      const next = new Set(prev);
      const allOn = ids.every((id) => next.has(id));
      ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
      return next;
    });
  }

  async function start() {
    if (starting) return;
    if (selected.size === 0 || !effectiveCount) {
      setHint(selected.size === 0
        ? 'Cochez au moins un chapitre dans la liste.'
        : 'Aucune question disponible : vous avez déjà tout fait. Choisissez « Toutes » dans les réglages.');
      if (selected.size === 0) document.getElementById('res-chapitres')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    setStarting(true); setError(''); setHint('');
    try {
      const base = { subThemeIds: [...selected], count: effectiveCount, language: 'FR', excludeAnswered: source === 'new' };
      if (mode === 'standard') {
        const { data } = await attemptsApi.start({ mode: 'PRACTICE', ...base });
        rememberSeries(data.attemptId, { mode: 'PRACTICE', subThemeIds: base.subThemeIds, count: SERIES_SIZE, language: 'FR' });
        localStorage.setItem('practice_state', JSON.stringify({ session: data, currentIndex: 0, answers: Array(data.questions.length).fill(null) }));
        router.push('/practice');
      } else {
        const { data } = await attemptsApi.start({ mode: 'EXAM', ...base, durationMinutes: minutes });
        rememberSeries(data.attemptId, { mode: 'EXAM', subThemeIds: base.subThemeIds, count: SERIES_SIZE, durationMinutes: minutes, language: 'FR' });
        localStorage.setItem('exam_state', JSON.stringify({ attemptId: data.attemptId, session: data, answers: {}, marked: {}, currentIndex: 0, remainingSeconds: data.timeLimit ?? null, savedAt: Date.now() }));
        router.push(`/exam/${data.attemptId}`);
      }
    } catch (err: any) {
      setError(err.response?.data?.message === 'Aucune question disponible'
        ? 'Aucune question disponible avec ces critères. Cochez d’autres chapitres ou choisissez « Toutes les questions ».'
        : err.response?.data?.message || 'Impossible de lancer la série.');
      setStarting(false);
    }
  }

  if (loading) return <div className="flex justify-center py-24"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  const allIds = allSubs.map((s) => s.id);
  const allOn = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someOn = allIds.some((id) => selected.has(id));
  const doneAll = sumDone(allSubs), totalAll = sumTotal(allSubs), goodAll = sumGood(allSubs);
  const rate = doneAll ? Math.round((goodAll / doneAll) * 100) : null;
  const q = norm(query.trim());
  const ctaLabel = selected.size === 0 ? 'Sélectionnez un chapitre'
    : effectiveCount ? `Commencer · ${effectiveCount} question${effectiveCount > 1 ? 's' : ''}` : 'Aucune question disponible';

  const segBtn = (on: boolean) => `flex items-center justify-center gap-1.5 h-9 rounded transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40
    ${on ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-muted-foreground hover:text-foreground'}`;
  const modeToggle = (
    <>
      <div role="radiogroup" aria-label="Mode" className="grid grid-cols-2 p-1 rounded-md bg-secondary text-[13px] font-medium">
        {([['standard', 'Entraînement', BookOpen], ['timed', 'Examen', Timer]] as const).map(([v, l, Icon]) => (
          <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)} className={segBtn(mode === v)}>
            <Icon className="w-3.5 h-3.5" /> {l}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {mode === 'standard' ? 'Correction et explication après chaque question.' : 'Toutes les questions d’abord, correction à la fin — comme le jour du concours.'}
      </p>
    </>
  );
  const sourceToggle = (
    <>
      <div role="radiogroup" aria-label="Quelles questions" className="grid grid-cols-2 p-1 rounded-md bg-secondary text-[13px] font-medium">
        {([['new', 'Jamais faites'], ['all', 'Toutes']] as const).map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={source === v} onClick={() => setSource(v)} className={segBtn(source === v)}>{l}</button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {source === 'new' ? 'Seulement les questions que vous n’avez encore jamais faites.' : 'Toutes les questions du chapitre, y compris celles déjà faites (pour réviser).'}
      </p>
    </>
  );

  const cta = (
    <button onClick={start} disabled={starting}
      className="btn-shine w-full inline-flex items-center justify-center gap-2 h-11 px-5 rounded-md bg-sky-500 text-white text-sm font-bold shadow-[0_2px_10px_rgba(14,165,233,0.45)] disabled:shadow-none
        transition-colors duration-150 hover:bg-sky-600 active:bg-sky-700
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40 focus-visible:ring-offset-2
        disabled:bg-secondary disabled:text-muted-foreground disabled:cursor-not-allowed">
      {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : selected.size > 0 && effectiveCount ? <Play className="w-4 h-4" /> : null}
      {ctaLabel}
    </button>
  );

  return (
    <div className="w-full">
      {/* En-tête : titre + état d'avancement global */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 mb-8">
        <div>
          <p className="text-[13px] text-muted-foreground">Résidanat{user?.fullName ? ` · ${user.fullName.split(' ')[0]}` : ''}</p>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-foreground mt-1">Banque de questions</h1>
        </div>
        <dl className="flex gap-10">
          <div>
            <dt className="text-[13px] text-muted-foreground">Questions faites</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-foreground">{fmt(doneAll)}<span className="text-sm font-normal text-muted-foreground"> / {fmt(totalAll)}</span></dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted-foreground">Taux de réussite</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-foreground">{rate === null ? '—' : `${rate} %`}</dd>
          </div>
        </dl>
      </header>

      {error && <p role="alert" className="mb-6 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-4 py-2.5">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-8 items-start">
        <div className="min-w-0">
        {/* Mobile : carte collée sous la barre du haut — nombre de questions, réglages et lancement toujours visibles */}
        <div className="lg:hidden sticky top-14 z-20 -mx-4 px-4 pt-2 pb-3 bg-background">
          <div className="bg-card border border-border rounded-lg px-4 py-3 shadow-[0_2px_8px_rgba(16,24,40,0.06)]">
            <div className="flex items-center gap-2">
              <span className="h-10 inline-flex items-center px-3 rounded-md border border-border bg-secondary text-sm font-semibold tabular-nums text-foreground">
                {selected.size > 0 ? effectiveCount : SERIES_SIZE} questions
              </span>
              <button type="button" onClick={() => setSettingsOpen(true)} aria-label="Réglages de la série"
                className="h-10 w-10 flex items-center justify-center rounded-md border border-border text-muted-foreground transition-colors duration-150 hover:text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40">
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              <button onClick={start} disabled={starting}
                className="btn-shine ms-auto inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-sky-500 text-white text-sm font-bold shadow-[0_2px_10px_rgba(14,165,233,0.45)] transition-colors duration-150 hover:bg-sky-600 active:bg-sky-700 disabled:shadow-none
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40 disabled:bg-secondary disabled:text-muted-foreground">
                {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Commencer <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <button type="button" onClick={() => setSettingsOpen(true)} className="mt-2 text-left text-xs text-muted-foreground">
              {mode === 'standard' ? 'Entraînement' : `Examen · ${minutes} min`} · {source === 'new' ? 'questions jamais faites' : 'toutes les questions'}
              {' · '}<span className="font-medium text-sky-700">Modifier</span>
            </button>
            {hint && <p role="alert" className="mt-2 text-[13px] font-medium text-amber-700">{hint}</p>}
          </div>
        </div>

        <section id="res-chapitres" aria-label="Chapitres" className="scroll-mt-40 mt-2 lg:mt-0 bg-card border border-border rounded-lg">
          <h2 className="lg:hidden px-4 pt-4 text-[15px] font-semibold text-foreground">Chapitres</h2>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-border">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <label htmlFor="res-search" className="sr-only">Rechercher un chapitre</label>
              <input id="res-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un chapitre — diabète, asthme…"
                className="w-full h-9 ps-9 pe-9 rounded-md border border-border bg-background text-sm transition-colors duration-150
                  focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/15" />
              {query && <button type="button" onClick={() => setQuery('')} aria-label="Effacer la recherche" className="absolute end-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>}
            </div>
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {selected.size === 0 ? 'Aucun chapitre sélectionné' : `${selected.size} chapitre${selected.size > 1 ? 's' : ''} sélectionné${selected.size > 1 ? 's' : ''}`}
            </span>
            {selected.size > 0 && (
              <button type="button" onClick={() => setSelected(new Set())} className="text-[13px] font-medium text-sky-700 hover:text-sky-900 hover:underline underline-offset-2">Effacer</button>
            )}
          </div>

          <div className="flex items-center gap-3 px-4 h-12 border-b border-border">
            <Check checked={allOn} partial={!allOn && someOn} onChange={() => toggle(allIds)} label="Tout le programme" />
            <button type="button" onClick={() => toggle(allIds)} className="flex-1 text-left text-sm font-medium text-foreground">Tout le programme</button>
            <Progress done={doneAll} total={totalAll} correct={goodAll} />
          </div>

          {themes.map((th) => {
            const visible = q ? th.subThemes.filter((s) => norm(s.name).includes(q)) : th.subThemes;
            if (q && !visible.length) return null;
            const ids = th.subThemes.map((s) => s.id);
            const on = ids.filter((id) => selected.has(id)).length;
            const isOpen = open.has(th.id) || !!q;
            return (
              <div key={th.id} className="border-b border-border last:border-b-0">
                <div className="flex items-center gap-3 px-4 min-h-[48px] py-2 bg-secondary/50">
                  <Check checked={on === ids.length} partial={on > 0 && on < ids.length} onChange={() => toggle(ids)} label={th.name} />
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen((p) => { const n = new Set(p); n.has(th.id) ? n.delete(th.id) : n.add(th.id); return n; })}
                    className="flex-1 flex items-center gap-2 text-left min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40">
                    <span className="text-[13px] sm:text-sm font-semibold leading-snug text-foreground sm:truncate">{th.name}</span>
                    <span className="hidden sm:inline text-[13px] text-muted-foreground flex-shrink-0 tabular-nums">{groupByDiscipline(th.order, th.subThemes).filter((g) => g.name).length} disciplines · {th.subThemes.length} chapitres</span>
                    <ChevronDown className={`w-4 h-4 ms-auto flex-shrink-0 text-muted-foreground transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                  </button>
                  <Progress done={sumDone(th.subThemes)} total={sumTotal(th.subThemes)} correct={sumGood(th.subThemes)} />
                </div>
                {isOpen && (
                  <div>
                    {/* Disciplines du module (programme officiel), chacune repliable et cochable en entier */}
                    {groupByDiscipline(th.order, th.subThemes).map((g) => {
                      const gVisible = q ? g.subs.filter((s) => norm(s.name).includes(q)) : g.subs;
                      if (q && !gVisible.length) return null;
                      const key = `${th.id}:${g.name}`;
                      const gIds = g.subs.map((s) => s.id);
                      const gOn = gIds.filter((id) => selected.has(id)).length;
                      const gOpen = openDisc.has(key) || !!q || !g.name;
                      return (
                        <div key={key} className="border-t border-border/60">
                          {g.name && (
                            <div className="flex items-center gap-3 ps-6 pe-4 min-h-[44px] py-2">
                              <Check checked={gOn === gIds.length} partial={gOn > 0 && gOn < gIds.length} onChange={() => toggle(gIds)} label={g.name} />
                              <button type="button" aria-expanded={gOpen}
                                onClick={() => setOpenDisc((p) => { const n = new Set(p); n.has(key) ? n.delete(key) : n.add(key); return n; })}
                                className="flex-1 flex items-center gap-2 text-left min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40">
                                <span className="min-w-0 sm:flex sm:items-center sm:gap-2">
                                  <span className="block text-[13px] sm:text-sm font-bold leading-snug text-foreground">{g.name}</span>
                                  <span className="block text-xs text-muted-foreground sm:flex-shrink-0 tabular-nums">{g.subs.length} chapitre{g.subs.length > 1 ? 's' : ''}</span>
                                </span>
                                <ChevronDown className={`w-4 h-4 ms-auto flex-shrink-0 text-muted-foreground transition-transform duration-200 ${gOpen ? '' : '-rotate-90'}`} />
                              </button>
                              <Progress done={sumDone(g.subs)} total={sumTotal(g.subs)} correct={sumGood(g.subs)} />
                            </div>
                          )}
                          {gOpen && (
                            <ul>
                              {gVisible.map((s) => {
                                const isOn = selected.has(s.id);
                                return (
                                  <li key={s.id} className={`flex items-center gap-3 ${g.name ? 'ps-10' : 'ps-4'} pe-4 min-h-[44px] py-2 border-t border-border/40 transition-colors duration-100 ${isOn ? 'bg-sky-700/[0.06]' : 'hover:bg-secondary/40'}`}>
                                    <Check checked={isOn} onChange={() => toggle([s.id])} label={s.name} />
                                    <span className="w-6 text-xs tabular-nums text-muted-foreground">{String(s.order).padStart(2, '0')}</span>
                                    <button type="button" onClick={() => toggle([s.id])} className="flex-1 text-left text-[13px] sm:text-sm leading-snug text-foreground min-w-0">{s.name}</button>
                                    <Progress done={done(s)} total={total(s)} correct={good(s)} />
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </section>

        </div>

        {/* Réglages de la série + lancement */}
        <aside className="hidden lg:block lg:sticky lg:top-6 bg-card border border-border rounded-lg p-5">
          <div className="hidden lg:block">
          <h2 className="text-base font-semibold text-foreground">Nouvelle série</h2>
            <p className="mt-1 text-[13px] text-muted-foreground tabular-nums">
              {selected.size === 0 ? 'Sélectionnez un ou plusieurs chapitres dans la liste.' : `${fmt(found)} question${found > 1 ? 's' : ''} disponible${found > 1 ? 's' : ''} dans votre sélection.`}
            </p>
          </div>

          <div className="lg:mt-6 space-y-6">
            <div className="hidden lg:block">
            <div>
                <span className={fieldLabel}>Mode</span>
                <div role="radiogroup" aria-label="Mode" className="grid grid-cols-2 p-1 rounded-md bg-secondary text-[13px] font-medium">
                  {([['standard', 'Entraînement', BookOpen], ['timed', 'Examen', Timer]] as const).map(([v, l, Icon]) => (
                    <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                      className={`flex items-center justify-center gap-1.5 h-8 rounded transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40
                        ${mode === v ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-muted-foreground hover:text-foreground'}`}>
                      <Icon className="w-3.5 h-3.5" /> {l}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {mode === 'standard' ? 'Correction et explication après chaque question.' : 'Toutes les questions d’abord, correction à la fin — comme le jour du concours.'}
                </p>
                <span className={`${fieldLabel} mt-5`}>Quelles questions ?</span>
                <div role="radiogroup" aria-label="Quelles questions" className="grid grid-cols-2 p-1 rounded-md bg-secondary text-[13px] font-medium">
                  {([['new', 'Jamais faites'], ['all', 'Toutes']] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={source === v} onClick={() => setSource(v)}
                      className={`h-8 rounded transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700/40
                        ${source === v ? 'bg-card text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-muted-foreground hover:text-foreground'}`}>
                      {l}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {source === 'new' ? 'Seulement les questions que vous n’avez encore jamais faites.' : 'Toutes les questions du chapitre, y compris celles déjà faites (pour réviser).'}
                </p>
              </div>
            </div>



            {mode === 'timed' && (
              <div>
                <label htmlFor="res-duree" className={fieldLabel}>Durée</label>
                <select id="res-duree" value={minutes} onChange={(e) => setMinutes(parseInt(e.target.value))}
                  className="w-full h-9 px-3 rounded-md border border-border bg-background text-sm focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/15">
                  {[...new Set([10, 15, 20, 30, 45, 60, 75, 90, 120, 150, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} minutes</option>)}
                </select>
              </div>
            )}

            <div className="hidden lg:block">{cta}{hint && <p role="alert" className="mt-2 text-[13px] font-medium text-amber-700">{hint}</p>}</div>
          </div>

        </aside>
      </div>


      {/* Mobile : panneau de réglages (mode, questions, durée) */}
      {settingsOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setSettingsOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="res-settings-title" onClick={(e) => e.stopPropagation()}
            className="w-full bg-card rounded-t-2xl px-5 pt-5 pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+1rem))] shadow-[0_-8px_30px_rgba(16,24,40,0.12)]">
            <div className="flex items-center justify-between">
              <h2 id="res-settings-title" className="text-base font-semibold text-foreground">Réglages de la série</h2>
              <button type="button" onClick={() => setSettingsOpen(false)} aria-label="Fermer" className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary"><X className="w-5 h-5" /></button>
            </div>
            <div className="mt-5 space-y-6">
              <div>
                <span className={fieldLabel}>Mode</span>
                {modeToggle}
              </div>
              <div>
                <span className={fieldLabel}>Quelles questions ?</span>
                {sourceToggle}
              </div>
              {mode === 'timed' && (
                <div>
                  <label htmlFor="res-duree-m" className={fieldLabel}>Durée</label>
                  <select id="res-duree-m" value={minutes} onChange={(e) => setMinutes(parseInt(e.target.value))}
                    className="w-full h-10 px-3 rounded-md border border-border bg-background text-sm focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/15">
                    {[...new Set([10, 15, 20, 30, 45, 60, 75, 90, 120, 150, minutes])].sort((x, y) => x - y).map((m) => <option key={m} value={m}>{m} minutes</option>)}
                  </select>
                </div>
              )}
            </div>
            <button type="button" onClick={() => setSettingsOpen(false)}
              className="mt-7 w-full h-11 rounded-md bg-sky-700 text-white text-sm font-semibold transition-colors duration-150 hover:bg-sky-800">Valider</button>
          </div>
        </div>
      )}
    </div>
  );
}
