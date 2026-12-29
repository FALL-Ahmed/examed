'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { examenBlancApi } from '@/lib/api';
import { CorrectionReview } from '../../concours/_results-view';
import { Loading, RC_HOME, Shell, errMsg, fmtDay, fmtHour, fmtNote, formatDuration, note20, partName, rcApi } from '../_lib';

// Résultat détaillé d'une épreuve : note tout de suite, correction question par question après la clôture
function Inner() {
  const params = useSearchParams();
  const sessionId = params.get('s') || '';
  const partId = params.get('e') || '';
  const [res, setRes] = useState<any>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sessionId) { setError('Résultat introuvable.'); return; }
    examenBlancApi.results(sessionId).then((r) => setRes(r.data)).catch((e) => setError(errMsg(e, 'Résultat introuvable.')));
    rcApi.challenge().then((c) => setTitle(partName(c.data.parts.find((p: any) => p.id === partId)?.title || ''))).catch(() => {});
  }, [sessionId, partId]);

  if (error) {
    return (
      <Shell>
        <div className="mt-10 rounded-2xl border border-white/10 bg-white/5 p-6 text-center">
          <p>{error}</p>
          <Link href={RC_HOME} className="mt-4 inline-block text-sm text-violet-300 underline underline-offset-2 hover:text-white">Retour au challenge</Link>
        </div>
      </Shell>
    );
  }
  if (!res) return <Loading />;

  const stats = [
    { label: 'Entièrement justes', value: `${res.correctQ}/${res.totalQ}` },
    { label: 'Questions répondues', value: `${res.answeredQ}/${res.totalQ}` },
    { label: 'Temps', value: formatDuration(res.timeTaken || 0) },
    ...(!res.locked ? [{ label: 'Classement', value: `${res.classement} / ${res.completedParticipants}` }] : []),
  ];

  return (
    <Shell>
      <Link href={RC_HOME} className="inline-flex items-center gap-1 rounded-lg text-sm text-white/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
        <ChevronLeft className="w-4 h-4" /> Mes épreuves
      </Link>

      <section className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-6 sm:p-8">
        <p className="text-sm text-white/60">{res.participant?.prenom} {res.participant?.nom}</p>
        <h1 className="mt-1 text-2xl font-bold">{title || 'Résultat'}</h1>
        <p className="mt-4 text-6xl font-bold tabular-nums leading-none">
          {fmtNote(note20(res.score))}<span className="text-2xl text-white/40">/20</span>
        </p>
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label}>
              <dt className="text-xs text-white/50">{s.label}</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {res.locked ? (
        <p className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-white/70">
          La correction détaillée et le classement seront disponibles le {fmtDay(res.resultsAt)} à {fmtHour(res.resultsAt)}, après la clôture du challenge.
        </p>
      ) : res.questions?.length > 0 && (
        <div className="mt-6"><CorrectionReview questions={res.questions} isAr={false} accent="#7c3aed" /></div>
      )}
    </Shell>
  );
}

export default function ChallengeResidanatResultPage() {
  return <Suspense fallback={<Loading />}><Inner /></Suspense>;
}
