'use client';
// Quiz en images — outil admin temporaire : passer en revue, en mode quiz, les QCM Résidanat illustrés
// (image dans l'énoncé ou dans la correction). Même carte de question que l'entraînement des résidents.
// Correction calculée ici, rien n'est enregistré.
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Loader2, RotateCcw, Image as ImageIcon } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { QuestionCard } from '@/components/QuestionCard';
import { groupByDiscipline } from '@/lib/residanat-disciplines';

interface Q {
  id: string; text: string;
  choiceA: string; choiceB: string; choiceC: string; choiceD: string; choiceE?: string | null;
  correctAnswer: string; explanation: string; imageUrl?: string | null;
  subTheme: { name: string; order: number; theme: { id: string; name: string; order: number } };
}

const norm = (s: string) => s.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean).sort().join(',');
const chapKey = (q: Q) => `${q.subTheme.theme.id}:${q.subTheme.order}`;
const hasStatementImg = (q: Q) => (q.imageUrl ?? '').startsWith('http');

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export default function QuizImagesPage() {
  const [all, setAll] = useState<Q[] | null>(null);
  const [error, setError] = useState('');
  const [themeId, setThemeId] = useState<string>('all');
  const [chosen, setChosen] = useState<Set<string>>(new Set()); // chapitres cochés (aucun = tous)
  const [openDisc, setOpenDisc] = useState<Set<string>>(new Set()); // disciplines dépliées
  const [onlyStatement, setOnlyStatement] = useState(false);
  const [mix, setMix] = useState(true);
  const [queue, setQueue] = useState<Q[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [score, setScore] = useState({ ok: 0, done: 0 });

  useEffect(() => {
    adminApi.questionsWithImages('RESIDENT')
      .then((r) => setAll(r.data))
      .catch(() => setError('Impossible de charger les questions (serveur indisponible ou session expirée).'));
  }, []);

  const themes = useMemo(() => {
    const m = new Map<string, { id: string; name: string; order: number; count: number }>();
    for (const q of all ?? []) {
      const t = q.subTheme.theme;
      const e = m.get(t.id) ?? { ...t, count: 0 };
      e.count++; m.set(t.id, e);
    }
    return [...m.values()].sort((a, b) => a.order - b.order);
  }, [all]);

  const pool = useMemo(() => (all ?? []).filter((q) =>
    (themeId === 'all' || q.subTheme.theme.id === themeId) && (!onlyStatement || hasStatementImg(q))),
  [all, themeId, onlyStatement]);

  // Module → disciplines → chapitres : uniquement ceux qui ont des QCM illustrés
  const tree = useMemo(() => themes.map((t) => {
    const chapters = new Map<string, { key: string; name: string; order: number; count: number }>();
    for (const q of pool) {
      if (q.subTheme.theme.id !== t.id) continue;
      const c = chapters.get(chapKey(q)) ?? { key: chapKey(q), name: q.subTheme.name, order: q.subTheme.order, count: 0 };
      c.count++; chapters.set(c.key, c);
    }
    return { ...t, groups: groupByDiscipline(t.order, [...chapters.values()].sort((a, b) => a.order - b.order)) };
  }).filter((t) => t.groups.some((g) => g.subs.length)), [themes, pool]);

  // Une coche masquée par un filtre (module, image dans l'énoncé) ne compte pas
  const checked = pool.filter((q) => chosen.has(chapKey(q)));
  const selection = checked.length ? checked : pool;
  const nbChapters = new Set(checked.map(chapKey)).size;

  const toggle = (keys: string[]) => setChosen((prev) => {
    const next = new Set(prev);
    const allOn = keys.every((k) => next.has(k));
    keys.forEach((k) => (allOn ? next.delete(k) : next.add(k)));
    return next;
  });

  function start() {
    setQueue(mix ? shuffle(selection) : selection);
    setIdx(0);
    setScore({ ok: 0, done: 0 });
  }

  if (error) return <p className="p-6 text-sm text-red-600">{error}</p>;
  if (!all) return <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>;

  // ── Quiz en cours ──
  if (queue) {
    const q = queue[idx];
    if (!q) {
      return (
        <div className="max-w-xl mx-auto p-6 text-center space-y-4">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Terminé</h1>
          <p className="text-gray-600 dark:text-gray-300 tabular-nums">{score.ok} / {score.done} bonnes réponses</p>
          <button onClick={() => setQueue(null)} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700">
            <RotateCcw className="w-4 h-4" /> Nouveau quiz
          </button>
        </div>
      );
    }
    return (
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-3">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 text-gray-500 dark:text-gray-400 truncate">
            {q.subTheme.theme.name} · {String(q.subTheme.order).padStart(2, '0')} {q.subTheme.name}
          </span>
          <span className="flex items-center gap-3 shrink-0">
            <span className="font-semibold text-gray-700 dark:text-gray-200 tabular-nums">{score.ok}/{score.done}</span>
            <button onClick={() => setQueue(null)} className="text-gray-500 hover:text-gray-800 dark:hover:text-white underline">Quitter</button>
          </span>
        </div>
        <QuestionCard
          key={q.id}
          question={{
            id: q.id, text: q.text, choiceA: q.choiceA, choiceB: q.choiceB, choiceC: q.choiceC, choiceD: q.choiceD,
            choiceE: q.choiceE ?? undefined, imageUrl: q.imageUrl ?? undefined,
            theme: q.subTheme.theme.name, subTheme: q.subTheme.name,
            isMultiple: q.correctAnswer.split(',').length > 1,
          }}
          questionNumber={idx + 1}
          totalQuestions={queue.length}
          isLast={idx === queue.length - 1}
          onAnswer={async (answer) => {
            const isCorrect = norm(answer) === norm(q.correctAnswer);
            setScore((s) => ({ ok: s.ok + (isCorrect ? 1 : 0), done: s.done + 1 }));
            return { isCorrect, correctAnswer: q.correctAnswer, explanation: q.explanation, imageUrl: q.imageUrl ?? undefined };
          }}
          onNext={() => setIdx((i) => i + 1)}
        />
      </div>
    );
  }

  // ── Écran de choix ──
  const nbStatement = all.filter(hasStatementImg).length;
  const chip = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${active
      ? 'bg-blue-600 border-blue-600 text-white'
      : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-blue-400'}`;

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white">
          <ImageIcon className="w-5 h-5 text-blue-600" /> Quiz en images — Résidanat
        </h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {all.length} QCM illustrés : {nbStatement} avec l&apos;image dans l&apos;énoncé, {all.length - nbStatement} avec l&apos;image dans la correction.
          Rien n&apos;est enregistré.
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Module</h2>
        <div className="flex flex-wrap gap-2">
          <button className={chip(themeId === 'all')} onClick={() => setThemeId('all')}>Tous · {all.length}</button>
          {themes.map((t) => (
            <button key={t.id} className={chip(themeId === t.id)} onClick={() => setThemeId(t.id)}>{t.name} · {t.count}</button>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Disciplines et chapitres</h2>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {nbChapters === 0 ? 'Rien de coché : tous les chapitres' : `${nbChapters} chapitre${nbChapters > 1 ? 's' : ''} choisi${nbChapters > 1 ? 's' : ''}`}
            {nbChapters > 0 && <button type="button" onClick={() => setChosen(new Set())} className="ms-2 font-semibold text-blue-600 hover:underline">Effacer</button>}
          </span>
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
          {tree.map((t) => (
            <div key={t.id} className="divide-y divide-gray-100 dark:divide-gray-700">
              {themeId === 'all' && <p className="px-4 py-2 text-xs font-bold text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900/40">{t.name}</p>}
              {t.groups.map((g) => {
                const key = `${t.id}:${g.name}`;
                const keys = g.subs.map((c) => c.key);
                const on = keys.filter((k) => chosen.has(k)).length;
                const isOpen = openDisc.has(key);
                return (
                  <div key={key}>
                    <div className="flex items-center gap-3 px-4 py-2.5">
                      <input type="checkbox" aria-label={g.name} checked={on === keys.length}
                        ref={(el) => { if (el) el.indeterminate = on > 0 && on < keys.length; }} onChange={() => toggle(keys)} />
                      <button type="button" aria-expanded={isOpen}
                        onClick={() => setOpenDisc((p) => { const n = new Set(p); n.has(key) ? n.delete(key) : n.add(key); return n; })}
                        className="flex-1 min-w-0 flex items-center gap-2 text-left">
                        <span className="min-w-0 sm:flex sm:items-center sm:gap-2">
                          <span className="block text-sm font-semibold text-gray-900 dark:text-white">{g.name}</span>
                          <span className="block text-xs text-gray-500 dark:text-gray-400">{g.subs.length} chapitre{g.subs.length > 1 ? 's' : ''}</span>
                        </span>
                        <span className="ms-auto flex-shrink-0 text-xs tabular-nums text-gray-500 dark:text-gray-400">{g.subs.reduce((n, c) => n + c.count, 0)} QCM</span>
                        <ChevronDown className={`w-4 h-4 flex-shrink-0 text-gray-400 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                      </button>
                    </div>
                    {isOpen && (
                      <ul className="pb-2">
                        {g.subs.map((c) => (
                          <li key={c.key}>
                            <label className="flex items-center gap-3 ps-10 pe-4 py-2 text-sm text-gray-700 dark:text-gray-200 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40">
                              <input type="checkbox" checked={chosen.has(c.key)} onChange={() => toggle([c.key])} />
                              <span className="w-6 text-xs tabular-nums text-gray-500 dark:text-gray-400">{String(c.order).padStart(2, '0')}</span>
                              <span className="flex-1 min-w-0">{c.name}</span>
                              <span className="flex-shrink-0 text-xs tabular-nums text-gray-500 dark:text-gray-400">{c.count} QCM</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Options</h2>
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
          <input type="checkbox" checked={onlyStatement} onChange={(e) => setOnlyStatement(e.target.checked)} />
          Uniquement l&apos;image dans l&apos;énoncé
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
          <input type="checkbox" checked={mix} onChange={(e) => setMix(e.target.checked)} />
          Mélanger l&apos;ordre (sinon : par chapitre)
        </label>
      </section>

      <button
        onClick={start}
        disabled={selection.length === 0}
        className="w-full py-3 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {selection.length === 0 ? 'Aucune question' : `Commencer · ${selection.length} question${selection.length > 1 ? 's' : ''}`}
      </button>
    </div>
  );
}
