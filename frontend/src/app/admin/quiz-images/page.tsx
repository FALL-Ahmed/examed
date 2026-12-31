'use client';
// Quiz en images — outil admin temporaire : passer en revue, en mode quiz, les QCM Résidanat illustrés
// (image dans l'énoncé ou dans la correction). Même carte de question que l'entraînement des résidents.
// Correction calculée ici, rien n'est enregistré.
import { useEffect, useMemo, useState } from 'react';
import { Loader2, RotateCcw, Image as ImageIcon } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { QuestionCard } from '@/components/QuestionCard';

interface Q {
  id: string; text: string;
  choiceA: string; choiceB: string; choiceC: string; choiceD: string; choiceE?: string | null;
  correctAnswer: string; explanation: string; imageUrl?: string | null;
  subTheme: { name: string; order: number; theme: { id: string; name: string; order: number } };
}

const norm = (s: string) => s.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean).sort().join(',');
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

  const selection = useMemo(() => (all ?? []).filter((q) =>
    (themeId === 'all' || q.subTheme.theme.id === themeId) && (!onlyStatement || hasStatementImg(q))),
  [all, themeId, onlyStatement]);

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
          <span className="text-gray-500 dark:text-gray-400 truncate">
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
