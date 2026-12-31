'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, ChevronRight, Clock, ListChecks } from 'lucide-react';
import { examenBlancApi } from '@/lib/api';
import {
  Identity, Loading, Part, Participation, RC_EXAM_KEY, RC_HOME, RC_ID_KEY, RC_TEST_KEY, Shell, TH as th,
  fmtDay, fmtHour, fmtNote, formatDuration, note20, partName, rcApi, readJson,
} from '../_lib';

// Phrase d'encouragement selon la note (comme les autres Challenges)
const encouragement = (score: number) =>
  score < 30 ? 'Début normal : vous avez identifié vos lacunes, maintenant on les travaille.'
    : score < 60 ? 'Bon début : vous avez les bases, avec du travail ciblé vous pouvez vite progresser.'
    : score < 75 ? 'Au-dessus de la moyenne : quelques ajustements et vous atteignez un niveau rassurant.'
    : 'Excellent niveau : continuez comme ça pour rester parmi les meilleurs.';

const card = `rounded-3xl border p-6 sm:p-8 text-center ${th.card}`;

// Écran affiché juste après « Terminer » : note tout de suite, rappel de la délibération, autres épreuves
export default function ChallengeTerminePage() {
  const router = useRouter();
  const [res, setRes] = useState<any>(null);
  const [part, setPart] = useState<Part | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [status, setStatus] = useState<Record<string, Participation>>({});
  const [isTest, setIsTest] = useState(false);

  useEffect(() => {
    const test = new URLSearchParams(window.location.search).get('mode') === 'test';
    setIsTest(test);
    const exam = readJson<any>(test ? RC_TEST_KEY : RC_EXAM_KEY);
    const id = readJson<Identity>(RC_ID_KEY);
    if (!exam?.sessionId) { router.replace(RC_HOME); return; }
    examenBlancApi.results(exam.sessionId).then((r) => setRes({ ...r.data, resultsAt: r.data.resultsAt ?? exam.resultsAt })).catch(() => router.replace(RC_HOME));
    if (test) { setPart({ id: exam.examenBlancId, title: exam.title ?? '' } as Part); return; } // test admin : une seule épreuve, pas de suite
    rcApi.challenge().then((r) => {
      setParts(r.data.parts);
      setPart(r.data.parts.find((p: Part) => p.id === exam.examenBlancId) ?? null);
    }).catch(() => {});
    if (id?.telephone) {
      rcApi.status(id.telephone).then((r) => {
        const map: Record<string, Participation> = {};
        for (const p of r.data.parts) map[p.examenBlancId] = p.participation;
        setStatus(map);
      }).catch(() => {});
    }
  }, [router]);

  if (!res) return <Loading />;

  const remaining = parts.filter((p) => p.isOpen && !status[p.id]?.isCompleted && p.id !== part?.id);
  const allDone = parts.length > 0 && parts.every((p) => status[p.id]?.isCompleted);
  const average = allDone ? Math.round((parts.reduce((s, p) => s + note20(status[p.id]!.score), 0) / parts.length) * 100) / 100 : null;

  return (
    <Shell>
      <div className="max-w-xl mx-auto pt-4 space-y-5">
        {isTest && <p className="text-center text-xs font-black tracking-wide bg-amber-400 text-gray-900 rounded-full py-1">MODE TEST ADMIN — hors classement</p>}
        {/* Note */}
        <section className={card}>
          <CheckCircle2 className="w-12 h-12 mx-auto text-white" />
          <h1 className="mt-3 text-2xl font-black text-white">Examen terminé avec succès</h1>
          {part && <p className="mt-1 text-white font-medium">{partName(part.title)}</p>}
          <p className="mt-5 text-6xl font-black text-white tabular-nums">
            {fmtNote(note20(res.score))}<span className="text-2xl text-white/75">/20</span>
          </p>
          <p className="mt-3 text-sm italic text-white max-w-xs mx-auto">{encouragement(res.score ?? 0)}</p>

          <div className="grid grid-cols-2 gap-3 mt-6">
            {[
              { icon: ListChecks, val: `${res.answeredQ}/${res.totalQ}`, label: 'Répondues' },
              { icon: Clock, val: formatDuration(res.timeTaken || 0), label: 'Temps' },
            ].map((s) => (
              <div key={s.label} className={`rounded-2xl border p-3 ${th.softCard}`}>
                <s.icon className="w-5 h-5 mx-auto mb-1 text-white" />
                <p className="text-white font-black text-lg tabular-nums">{s.val}</p>
                <p className="text-white text-xs">{s.label}</p>
              </div>
            ))}
          </div>

          <div className="mt-6 rounded-2xl border border-white/60 bg-white/30 p-4 space-y-2 text-white">
            <p className="text-sm">Correction détaillée disponible le<br /><strong>{fmtDay(res.resultsAt)} à {fmtHour(res.resultsAt)}</strong></p>
            <p className="text-sm">Classement national disponible le<br /><strong>{fmtDay(res.resultsAt)} à {fmtHour(res.resultsAt)}</strong></p>
          </div>
        </section>

        {/* Suite du challenge */}
        {remaining.length > 0 ? (
          <section className={card}>
            <h2 className="text-lg font-black text-white">Continuez le challenge</h2>
            <p className="mt-1 text-sm text-white">
              Il vous reste {remaining.length} épreuve{remaining.length > 1 ? 's' : ''} pour obtenir votre moyenne générale.
            </p>
            <div className="mt-5 space-y-3">
              {remaining.map((p) => (
                <Link key={p.id} href={`${RC_HOME}?start=${p.id}`}
                  className={`flex items-center justify-between gap-3 rounded-2xl px-5 py-4 text-start font-bold text-white shadow-lg ${th.shadow} transition-opacity duration-150 hover:opacity-90`}
                  style={{ background: th.accent }}>
                  <span>
                    <span className="block text-base">{partName(p.title)}</span>
                    <span className="block text-xs font-medium text-white/80 tabular-nums">{p.totalQ} QCM · {p.durationMin} min</span>
                  </span>
                  <ChevronRight className="w-5 h-5 flex-shrink-0" />
                </Link>
              ))}
            </div>
          </section>
        ) : average !== null && (
          <section className={card}>
            <p className="text-sm text-white">Vous avez terminé les {parts.length} épreuves</p>
            <p className="mt-1 text-white font-bold">Moyenne générale</p>
            <p className="mt-2 text-5xl font-black text-white tabular-nums">{fmtNote(average, 2)}<span className="text-2xl text-white/75">/20</span></p>
            <p className="mt-2 text-sm text-white tabular-nums">({parts.map((p) => fmtNote(note20(status[p.id]!.score))).join(' + ')}) ÷ {parts.length}</p>
          </section>
        )}

        <Link href={RC_HOME} className="block text-center text-sm font-medium text-white underline underline-offset-2 hover:opacity-80">
          Voir toutes mes épreuves
        </Link>
      </div>
    </Shell>
  );
}
