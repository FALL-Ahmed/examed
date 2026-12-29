'use client';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Clock, Loader2, Play, RotateCcw } from 'lucide-react';
import { WILAYAS } from '../concours/_shared';
import {
  Identity, Loading, Part, Participation, RC_EXAM_KEY, RC_HOME, RC_ID_KEY, Shell,
  errMsg, fmtDay, fmtHour, fmtNote, note20, partName, rcApi, readJson,
} from './_lib';

const inputCls = 'w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white placeholder:text-white/30 ' +
  'focus:outline-none focus:ring-2 focus:ring-violet-400 focus:border-violet-400';
const btnBase = 'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 font-semibold text-white ' +
  'transition-[background-color,opacity] duration-150 disabled:opacity-50 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1040]';
const btnPrimary = `${btnBase} bg-violet-600 hover:bg-violet-500`;

function useCountdown(target?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!target) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [target]);
  const left = target ? Math.max(0, new Date(target).getTime() - now) : 0;
  return { left, h: Math.floor(left / 3600000), m: Math.floor((left % 3600000) / 60000), s: Math.floor((left % 60000) / 1000) };
}

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const justFinished = params.get('fin') === '1';

  const [parts, setParts] = useState<Part[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [status, setStatus] = useState<Record<string, Participation> | null>(null);
  const [finishedId, setFinishedId] = useState<string | null>(null);

  // Formulaire : numéro d'abord, puis nom/prénom si le numéro est nouveau
  const [step, setStep] = useState<'phone' | 'details'>('phone');
  const [phone, setPhone] = useState('');
  const [prenom, setPrenom] = useState('');
  const [nom, setNom] = useState('');
  const [ville, setVille] = useState('');
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState('');

  const [confirmPart, setConfirmPart] = useState<Part | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [startErr, setStartErr] = useState('');

  const loadStatus = useCallback(async (tel: string) => {
    const r = await rcApi.status(tel);
    const map: Record<string, Participation> = {};
    for (const p of r.data.parts) map[p.examenBlancId] = p.participation;
    setStatus(map);
    return r.data;
  }, []);

  useEffect(() => {
    rcApi.challenge().then((r) => setParts(r.data.parts)).catch(() => setLoadErr('Impossible de charger le challenge. Vérifiez votre connexion et rechargez la page.'));
    const id = readJson<Identity>(RC_ID_KEY);
    if (id?.telephone) {
      setIdentity(id);
      loadStatus(id.telephone).catch(() => setStatus({}));
    }
    if (justFinished) setFinishedId(readJson<any>(RC_EXAM_KEY)?.examenBlancId ?? null);
  }, [loadStatus, justFinished]);

  const first = parts?.[0];
  const notYetOpen = !!first && Date.now() < new Date(first.startsAt).getTime();
  const allClosed = !!parts?.length && parts.every((p) => p.isClosed);
  const cd = useCountdown(notYetOpen ? first?.startsAt : undefined);
  useEffect(() => { if (notYetOpen && cd.left === 0 && first) rcApi.challenge().then((r) => setParts(r.data.parts)).catch(() => {}); }, [cd.left, notYetOpen, first]);

  const done = useMemo(() => (parts ?? []).filter((p) => status?.[p.id]?.isCompleted), [parts, status]);
  const average = parts?.length && done.length === parts.length
    ? Math.round((done.reduce((s, p) => s + note20(status![p.id]!.score), 0) / parts.length) * 100) / 100
    : null;

  async function submitPhone(e: React.FormEvent) {
    e.preventDefault();
    setFormErr('');
    const digits = phone.replace(/\D/g, '').slice(-8);
    if (digits.length !== 8) { setFormErr('Entrez un numéro à 8 chiffres.'); return; }
    setBusy(true);
    try {
      const data = await loadStatus(digits);
      if (data.identity) {
        const id = { telephone: data.telephone, ...data.identity };
        localStorage.setItem(RC_ID_KEY, JSON.stringify(id));
        setIdentity(id);
      } else if (allClosed) {
        setStatus(null);
        setFormErr('Aucune participation trouvée avec ce numéro.');
      } else {
        setPhone(digits);
        setStep('details');
      }
    } catch (err) {
      setFormErr(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function submitDetails(e: React.FormEvent) {
    e.preventDefault();
    setFormErr('');
    if (!prenom.trim() || !nom.trim()) { setFormErr('Indiquez votre prénom et votre nom.'); return; }
    if (!ville) { setFormErr('Choisissez votre wilaya.'); return; }
    const id = { telephone: phone, prenom: prenom.trim(), nom: nom.trim(), ville };
    localStorage.setItem(RC_ID_KEY, JSON.stringify(id));
    setIdentity(id);
  }

  function changeNumber() {
    localStorage.removeItem(RC_ID_KEY);
    setIdentity(null);
    setStatus(null);
    setStep('phone');
    setPhone('');
    setFinishedId(null);
  }

  async function startPart(part: Part) {
    if (!identity) return;
    setStartErr('');
    setStartingId(part.id);
    try {
      const r = await rcApi.start({ ...identity, examenBlancId: part.id });
      const data = r.data;
      const answers: Record<string, string> = {};
      for (const q of data.questions ?? []) if (q.savedAnswer) answers[q.id] = q.savedAnswer;
      localStorage.setItem(RC_EXAM_KEY, JSON.stringify({ ...data, examenBlancId: part.id, target: 'RESIDENT', answers }));
      router.push(`${RC_HOME}/exam?target=RESIDENT`);
    } catch (err) {
      setStartErr(errMsg(err));
      setStartingId(null);
      setConfirmPart(null);
      loadStatus(identity.telephone).catch(() => {});
    }
  }

  if (loadErr) return <Shell><p className="mt-10 rounded-2xl border border-white/10 bg-white/5 p-6 text-center">{loadErr}</p></Shell>;
  if (!parts) return <Loading />;
  if (!parts.length) {
    return (
      <Shell>
        <div className="mt-10 rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
          <h1 className="text-xl font-semibold">Aucun challenge Résidanat en cours</h1>
          <p className="mt-2 text-white/60">Le prochain challenge sera annoncé sur nos réseaux.</p>
        </div>
      </Shell>
    );
  }

  const totalQ = parts.reduce((s, p) => s + p.totalQ, 0);
  const finished = finishedId ? parts.find((p) => p.id === finishedId && status?.[p.id]?.isCompleted) : undefined;
  const remaining = parts.filter((p) => !status?.[p.id]?.isCompleted && p.isOpen);

  return (
    <Shell>
      <header className="pt-4 pb-8">
        <p className="text-sm font-medium text-violet-300">Lancement de la plateforme Résidanat</p>
        <h1 className="mt-2 text-3xl sm:text-4xl font-bold leading-tight">Challenge Résidanat</h1>
        <p className="mt-3 max-w-[60ch] text-white/70 leading-relaxed">
          {parts.length} épreuves, {totalQ} QCM. Gratuit et ouvert à tous : votre numéro de téléphone vous donne accès aux {parts.length} épreuves,
          dans l&apos;ordre de votre choix.
        </p>
        <p className="mt-3 text-sm text-white/50">
          Ouvert du {fmtDay(first!.startsAt)} à {fmtHour(first!.startsAt)} au {fmtDay(first!.endsAt)} à {fmtHour(first!.endsAt)}.
        </p>
      </header>

      {notYetOpen && (
        <section className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center">
          <p className="text-sm text-white/60">Ouverture dans</p>
          <p className="mt-2 font-mono text-4xl font-bold tabular-nums">
            {String(cd.h).padStart(2, '0')}:{String(cd.m).padStart(2, '0')}:{String(cd.s).padStart(2, '0')}
          </p>
          <p className="mt-2 text-sm text-white/50">{fmtDay(first!.startsAt)} à {fmtHour(first!.startsAt)}</p>
        </section>
      )}

      {/* Proposition après une épreuve terminée */}
      {identity && finished && (
        <section className="mb-6 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-5">
          <p className="text-sm text-emerald-200">Épreuve terminée</p>
          <p className="mt-1 text-lg font-semibold">
            {partName(finished.title)} : <span className="tabular-nums">{fmtNote(note20(status![finished.id]!.score))}/20</span>
          </p>
          {remaining.length > 0 ? (
            <>
              <p className="mt-3 text-sm text-white/70">Continuez avec {remaining.length === 1 ? "l'épreuve restante" : 'une autre épreuve'} :</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {remaining.map((p) => (
                  <button key={p.id} onClick={() => setConfirmPart(p)} className={btnPrimary}>
                    {partName(p.title)} <ChevronRight className="w-4 h-4" />
                  </button>
                ))}
              </div>
            </>
          ) : average !== null && (
            <p className="mt-3 text-sm text-white/70">Vous avez terminé les {parts.length} épreuves. Votre moyenne générale est ci-dessous.</p>
          )}
        </section>
      )}

      {/* Identification */}
      {!identity && !notYetOpen && (
        <section className="rounded-2xl border border-white/10 bg-white/5 p-6">
          {step === 'phone' ? (
            <form onSubmit={submitPhone} noValidate>
              <h2 className="text-lg font-semibold">{allClosed ? 'Voir mes résultats' : 'Participer'}</h2>
              <p className="mt-1 text-sm text-white/60">
                {allClosed ? 'Entrez le numéro utilisé pendant le challenge.' : 'Déjà commencé sur un autre téléphone ? Entrez le même numéro pour reprendre.'}
              </p>
              <label htmlFor="rc-phone" className="mt-5 block text-sm font-medium text-white/80">Numéro de téléphone</label>
              <input id="rc-phone" inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                className={`${inputCls} mt-2 tabular-nums`} placeholder="ex. 22 33 44 55" dir="ltr" />
              {formErr && <p role="alert" className="mt-3 text-sm text-rose-300">{formErr}</p>}
              <button type="submit" disabled={busy} className={`${btnPrimary} mt-5 w-full`}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} Continuer
              </button>
            </form>
          ) : (
            <form onSubmit={submitDetails} noValidate>
              <h2 className="text-lg font-semibold">Vos informations</h2>
              <p className="mt-1 text-sm text-white/60 tabular-nums">Numéro {phone} · <button type="button" onClick={() => setStep('phone')} className="underline underline-offset-2 hover:text-white">modifier</button></p>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="rc-prenom" className="block text-sm font-medium text-white/80">Prénom</label>
                  <input id="rc-prenom" autoComplete="given-name" value={prenom} onChange={(e) => setPrenom(e.target.value)} className={`${inputCls} mt-2`} />
                </div>
                <div>
                  <label htmlFor="rc-nom" className="block text-sm font-medium text-white/80">Nom</label>
                  <input id="rc-nom" autoComplete="family-name" value={nom} onChange={(e) => setNom(e.target.value)} className={`${inputCls} mt-2`} />
                </div>
              </div>
              <label htmlFor="rc-ville" className="mt-4 block text-sm font-medium text-white/80">Wilaya</label>
              <select id="rc-ville" value={ville} onChange={(e) => setVille(e.target.value)} className={`${inputCls} mt-2`}>
                <option value="" style={{ background: '#1f2937' }}>Choisir…</option>
                {WILAYAS.map((w) => <option key={w} value={w} style={{ background: '#1f2937' }}>{w}</option>)}
              </select>
              {formErr && <p role="alert" className="mt-3 text-sm text-rose-300">{formErr}</p>}
              <button type="submit" className={`${btnPrimary} mt-5 w-full`}>Accéder aux épreuves</button>
            </form>
          )}
        </section>
      )}

      {identity && (
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-semibold">Bonjour {identity.prenom}</h2>
          <button onClick={changeNumber} className="text-sm text-white/50 underline underline-offset-2 hover:text-white">
            Ce n&apos;est pas vous ? Changer de numéro
          </button>
        </div>
      )}

      {startErr && <p role="alert" className="mb-4 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{startErr}</p>}

      {/* Les épreuves */}
      <section className={!identity ? 'mt-8' : ''} aria-label="Épreuves">
        {!identity && <h2 className="mb-3 text-lg font-semibold">Les épreuves</h2>}
        <ol className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
          {parts.map((p, i) => {
            const st = status?.[p.id];
            const started = st && !st.isCompleted;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full border border-white/15 text-sm font-semibold tabular-nums text-white/70">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{partName(p.title)}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm text-white/50 tabular-nums">
                    <Clock className="w-3.5 h-3.5" /> {p.totalQ} QCM · {p.durationMin} min
                  </p>
                </div>
                {identity && (
                  st?.isCompleted ? (
                    <Link href={`${RC_HOME}/resultat?s=${st.sessionId}&e=${p.id}`}
                      className="group flex items-center gap-3 rounded-xl px-3 py-2 transition-colors duration-150 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
                      <span className="text-end">
                        <span className="block text-xl font-bold tabular-nums">{fmtNote(note20(st.score))}<span className="text-sm text-white/40">/20</span></span>
                        <span className="block text-xs text-white/50">Voir le détail</span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-white/40 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </Link>
                  ) : p.isClosed ? (
                    <span className="text-sm text-white/40">Non passée</span>
                  ) : !p.isOpen ? (
                    <span className="text-sm text-white/40">Bientôt</span>
                  ) : (
                    <button onClick={() => (started ? startPart(p) : setConfirmPart(p))} disabled={!!startingId}
                      className={started ? `${btnBase} bg-amber-700 hover:bg-amber-600` : btnPrimary}>
                      {startingId === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : started ? <RotateCcw className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      {started ? 'Reprendre' : 'Commencer'}
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {/* Moyenne générale */}
      {identity && status && (
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-6">
          <p className="text-sm text-white/60">Moyenne générale</p>
          {average !== null ? (
            <>
              <p className="mt-1 text-5xl font-bold tabular-nums">{fmtNote(average, 2)}<span className="text-2xl text-white/40">/20</span></p>
              <p className="mt-2 text-sm text-white/50 tabular-nums">
                ({parts.map((p) => fmtNote(note20(status[p.id]!.score))).join(' + ')}) ÷ {parts.length}
              </p>
            </>
          ) : (
            <p className="mt-1 text-white/70">
              Disponible quand les {parts.length} épreuves seront terminées · <span className="tabular-nums">{done.length}/{parts.length}</span> terminée{done.length > 1 ? 's' : ''}
            </p>
          )}
        </section>
      )}

      {/* Règles */}
      <section className="mt-8 text-sm text-white/60">
        <h2 className="mb-3 text-base font-semibold text-white">Comment ça marche</h2>
        <ul className="list-disc space-y-1.5 ps-5 leading-relaxed">
          <li>Un numéro de téléphone = une participation à chacune des {parts.length} épreuves.</li>
          <li>Le chronomètre démarre dès que vous commencez une épreuve et continue même si vous quittez la page.</li>
          <li>Restez sur l&apos;écran pendant l&apos;épreuve : chaque sortie est comptée.</li>
          <li>Votre note de chaque épreuve s&apos;affiche dès la fin. La correction détaillée est disponible le {fmtDay(first!.resultsAt)} à {fmtHour(first!.resultsAt)}.</li>
          <li>Moyenne générale = somme des {parts.length} notes ÷ {parts.length}.</li>
        </ul>
      </section>

      {/* Confirmation avant de lancer le chrono */}
      {confirmPart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="rc-confirm">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#141033] p-6 shadow-[0_8px_30px_rgba(0,0,0,0.35)]">
            <h3 id="rc-confirm" className="text-lg font-semibold">{partName(confirmPart.title)}</h3>
            <p className="mt-2 text-white/70 tabular-nums">{confirmPart.totalQ} QCM · {confirmPart.durationMin} minutes</p>
            <p className="mt-3 text-sm text-white/60">Le chronomètre démarre dès que vous commencez. Vous ne pourrez passer cette épreuve qu&apos;une seule fois.</p>
            <div className="mt-6 flex gap-3">
              <button onClick={() => setConfirmPart(null)} disabled={!!startingId}
                className="flex-1 rounded-xl border border-white/15 py-3 font-semibold text-white/70 transition-colors duration-150 hover:bg-white/5">
                Annuler
              </button>
              <button onClick={() => startPart(confirmPart)} disabled={!!startingId} className={`${btnPrimary} flex-1`}>
                {startingId && <Loader2 className="w-4 h-4 animate-spin" />} Commencer
              </button>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}

export default function ChallengeResidanatPage() {
  return <Suspense fallback={<Loading />}><Inner /></Suspense>;
}
