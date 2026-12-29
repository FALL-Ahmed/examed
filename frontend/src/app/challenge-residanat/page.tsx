'use client';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Clock, EyeOff, FileText, Layers, Loader2, Play, RotateCcw, Smartphone, Timer, Trophy, Users } from 'lucide-react';
import { WILAYAS } from '../concours/_shared';

import {
  Identity, Loading, TH, Part, Participation, RC_EXAM_KEY, RC_HOME, RC_ID_KEY, Shell,
  errMsg, fmtDay, fmtHour, fmtNote, note20, partName, rcApi, readJson,
} from './_lib';

const th = TH;
const GOLD = 'linear-gradient(135deg,#fde047,#f59e0b)';
// Une touche de couleur discrète par épreuve, seulement sur la pastille du numéro
const NUM_COLORS = ['linear-gradient(135deg,#2dd4bf,#0d9488)', 'linear-gradient(135deg,#a78bfa,#7c3aed)', 'linear-gradient(135deg,#fb7185,#e11d48)'];
const headline = { background: th.headline, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', paddingBottom: '0.1em' } as const;

const inputCls = 'w-full rounded-xl border border-white bg-white px-4 py-3 text-base font-medium text-gray-900 placeholder:text-gray-400 ' +
  'focus:outline-none focus:ring-4 focus:ring-sky-300/60 focus:border-sky-300';
const btnBase = 'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 font-semibold text-white ' +
  'transition-[background-color,opacity] duration-150 disabled:opacity-50 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:ring-offset-2 focus-visible:ring-offset-sky-600';
const btnPrimary = `${btnBase} bg-sky-900 hover:bg-sky-800`;

type Deliberation = {
  general: { rank: number | null; total: number; bestAverage: number | null };
  disciplines: { examenBlancId: string; rank: number | null; total: number; bestScore: number | null }[];
};
const rankLabel = (r: number | null, total: number) => (r ? `${r}${r === 1 ? 'er' : 'e'} / ${total}` : '—');

function useCountdown(target?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!target) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [target]);
  const left = target ? Math.max(0, new Date(target).getTime() - now) : 0;
  return { left, d: Math.floor(left / 86400000), h: Math.floor((left % 86400000) / 3600000), m: Math.floor((left % 3600000) / 60000), s: Math.floor((left % 60000) / 1000) };
}

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const justFinished = params.get('fin') === '1';
  const startId = params.get('start');

  const [parts, setParts] = useState<Part[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [status, setStatus] = useState<Record<string, Participation> | null>(null);
  const [delib, setDelib] = useState<Deliberation | null>(null);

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
  const [showForm, setShowForm] = useState(false);
  const [participants, setParticipants] = useState(0);

  const loadStatus = useCallback(async (tel: string) => {
    const r = await rcApi.status(tel);
    const map: Record<string, Participation> = {};
    for (const p of r.data.parts) map[p.examenBlancId] = p.participation;
    setStatus(map);
    setDelib(r.data.deliberation ?? null);
    return r.data;
  }, []);

  useEffect(() => {
    rcApi.challenge().then((r) => { setParts(r.data.parts); setParticipants(r.data.participants ?? 0); }).catch(() => setLoadErr('Impossible de charger le challenge. Vérifiez votre connexion et rechargez la page.'));
    const id = readJson<Identity>(RC_ID_KEY);
    if (id?.telephone) {
      setIdentity(id);
      loadStatus(id.telephone).catch(() => setStatus({}));
    }
    if (justFinished) router.replace(`${RC_HOME}/termine`);
  }, [loadStatus, justFinished, router]);

  // Venant de l'écran de résultat : ouvrir directement la confirmation de l'épreuve choisie
  useEffect(() => {
    if (!startId || !parts || !identity || !status) return;
    const p = parts.find((x) => x.id === startId);
    if (p && !status[p.id]?.isCompleted && p.isOpen) setConfirmPart(p);
    router.replace(RC_HOME);
  }, [startId, parts, identity, status, router]);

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

  if (loadErr) return <Shell><p className="mt-10 rounded-2xl border border-white/40 bg-white/20 p-6 text-center">{loadErr}</p></Shell>;
  if (!parts) return <Loading />;
  if (!parts.length) {
    return (
      <Shell>
        <div className="mt-10 rounded-2xl border border-white/40 bg-white/20 p-8 text-center">
          <h1 className="text-xl font-semibold">Aucun challenge Résidanat en cours</h1>
          <p className="mt-2 text-white">Le prochain challenge sera annoncé sur nos réseaux.</p>
        </div>
      </Shell>
    );
  }

  const totalQ = parts.reduce((s, p) => s + p.totalQ, 0);

  return (
    <Shell>
      {identity ? (
        <header className="pt-4 pb-2">
          <p className="text-4xl sm:text-6xl font-black leading-tight text-white">Challenge <span style={{ ...headline, background: GOLD }}>Résidanat</span></p>
          <h1 className="mt-4 text-xl font-bold text-white">Bonjour {identity.prenom}</h1>
          <button onClick={changeNumber} className="mt-1 text-sm text-white underline underline-offset-2 hover:opacity-80">
            Ce n&apos;est pas vous ? Changer de numéro
          </button>
        </header>
      ) : (
        <>
      {/* Accueil : même présentation que les Challenges infirmier / sage-femme */}
        <section className="pt-6 text-center">
          <p className="text-4xl sm:text-6xl font-black leading-tight text-white">Challenge <span style={{ ...headline, background: GOLD }}>Résidanat</span></p>
          <h1 className="flex flex-col items-center gap-1 sm:gap-2 mt-5">
            {parts.map((p) => (
              <span key={p.id} className="text-2xl sm:text-4xl font-black leading-tight" style={headline}>{partName(p.title)}</span>
            ))}
          </h1>
  
          <div className="flex items-center justify-center gap-8 sm:gap-12 my-10">
            {[
              { icon: FileText, val: totalQ, label: 'QCM' },
              { icon: Layers, val: parts.length, label: 'épreuves' },
              { icon: Users, val: participants || '—', label: 'participants' },
            ].map(({ icon: Icon, val, label }) => (
              <div key={label}>
                <div className="flex items-center justify-center gap-1.5">
                  <Icon className="w-4 h-4 text-white" />
                  <span className="text-2xl font-black text-white tabular-nums">{val}</span>
                </div>
                <p className="text-white text-xs mt-0.5">{label}</p>
              </div>
            ))}
          </div>
        </section>
        </>
      )}

      {notYetOpen && (
        <section className={`rounded-3xl border p-6 sm:p-8 text-center ${th.card}`}>
          {/* Heure exacte d'ouverture en grand, compte à rebours en dessous */}
          <p className="text-white text-xs font-bold uppercase tracking-widest">Ouverture</p>
          <p className="mt-2 text-white text-lg sm:text-xl font-semibold first-letter:uppercase">{fmtDay(first!.startsAt)}</p>
          <p className="mt-1 text-7xl sm:text-8xl font-black tabular-nums leading-none" style={{ ...headline, background: GOLD }}>
            {fmtHour(first!.startsAt)}
          </p>
          <p className="mt-6 mb-3 text-white text-sm">Ouverture dans</p>
          <div className="flex items-center justify-center gap-2">
            {[[cd.d, 'j'], [cd.h, 'h'], [cd.m, 'min'], [cd.s, 's']].map(([v, u]) => (
              <div key={u} className="min-w-[56px] rounded-xl border border-amber-200/60 bg-sky-950/40 px-2.5 py-2 text-center">
                <p className="text-2xl font-black tabular-nums" style={{ ...headline, background: GOLD }}>{String(v).padStart(2, '0')}</p>
                <p className="text-[11px] text-white">{u}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Identification */}
      {!identity && !notYetOpen && !showForm && !allClosed && (
        <section className={`rounded-3xl border p-6 sm:p-8 text-center ${th.card}`}>
          <button onClick={() => setShowForm(true)}
            className={`btn-shine inline-flex items-center gap-2 px-8 py-4 rounded-2xl font-bold text-lg text-white hover:opacity-90 transition-opacity duration-150 shadow-2xl ${th.shadow}`}
            style={{ background: th.accent }}>
            Participer maintenant <ChevronRight className="w-5 h-5" />
          </button>
          <p className="text-white text-sm mt-4">Clôture le {fmtDay(first!.endsAt)} · {fmtHour(first!.endsAt)}</p>
          <button onClick={() => setShowForm(true)} className="mt-3 text-sm text-white underline underline-offset-2 hover:text-white">
            Déjà commencé ? Reprendre avec mon numéro
          </button>
        </section>
      )}

      {!identity && !notYetOpen && (showForm || allClosed) && (
        <section className={`rounded-3xl border p-6 sm:p-8 ${th.card}`}>
          {step === 'phone' ? (
            <form onSubmit={submitPhone} noValidate>
              <h2 className="text-lg font-semibold">{allClosed ? 'Voir mes résultats' : 'Participer'}</h2>
              <p className="mt-1 text-sm font-medium text-white">
                {allClosed ? 'Entrez le numéro utilisé pendant le challenge.' : 'Déjà commencé sur un autre téléphone ? Entrez le même numéro pour reprendre.'}
              </p>
              <label htmlFor="rc-phone" className="mt-5 block text-sm font-medium text-white">Numéro de téléphone</label>
              <input id="rc-phone" inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                className={`${inputCls} mt-2 tabular-nums`} placeholder="ex. 22 33 44 55" dir="ltr" />
              {formErr && <p role="alert" className="mt-3 text-sm text-rose-50 font-semibold">{formErr}</p>}
              <button type="submit" disabled={busy} className={`${btnPrimary} mt-5 w-full`}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} Continuer
              </button>
            </form>
          ) : (
            <form onSubmit={submitDetails} noValidate>
              <h2 className="text-lg font-semibold">Vos informations</h2>
              <p className="mt-1 text-sm text-white tabular-nums">Numéro {phone} · <button type="button" onClick={() => setStep('phone')} className="underline underline-offset-2 hover:text-white">modifier</button></p>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="rc-prenom" className="block text-sm font-medium text-white">Prénom</label>
                  <input id="rc-prenom" autoComplete="given-name" value={prenom} onChange={(e) => setPrenom(e.target.value)} className={`${inputCls} mt-2`} />
                </div>
                <div>
                  <label htmlFor="rc-nom" className="block text-sm font-medium text-white">Nom</label>
                  <input id="rc-nom" autoComplete="family-name" value={nom} onChange={(e) => setNom(e.target.value)} className={`${inputCls} mt-2`} />
                </div>
              </div>
              <label htmlFor="rc-ville" className="mt-4 block text-sm font-medium text-white">Wilaya</label>
              <select id="rc-ville" value={ville} onChange={(e) => setVille(e.target.value)} className={`${inputCls} mt-2`}>
                <option value="" style={{ background: '#ffffff', color: '#111827' }}>Choisir…</option>
                {WILAYAS.map((w) => <option key={w} value={w} style={{ background: '#ffffff', color: '#111827' }}>{w}</option>)}
              </select>
              {formErr && <p role="alert" className="mt-3 text-sm text-rose-50 font-semibold">{formErr}</p>}
              <button type="submit" className={`${btnPrimary} mt-5 w-full`}>Accéder aux épreuves</button>
            </form>
          )}
        </section>
      )}


      {startErr && <p role="alert" className="mb-4 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{startErr}</p>}

      {/* Les épreuves */}
      <section className="mt-8" aria-label="Épreuves">
        <h2 className="mb-4 text-xl font-bold">{identity ? 'Vos épreuves' : 'Les épreuves'}</h2>
        <ol className="space-y-3">
          {parts.map((p, i) => {
            const st = status?.[p.id];
            const started = st && !st.isCompleted;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-white/40 bg-white/20 px-5 py-5">
                <span className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl text-xl font-black tabular-nums text-white shadow-lg shadow-sky-900/40" style={{ background: NUM_COLORS[i % NUM_COLORS.length] }}>{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-bold leading-snug">{partName(p.title)}</p>
                  <p className="mt-2 flex flex-wrap gap-2 text-xs font-medium tabular-nums">
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-950/25 px-2.5 py-1 text-white"><FileText className="w-3.5 h-3.5 text-white" /> {p.totalQ} QCM</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-950/25 px-2.5 py-1 text-white"><Clock className="w-3.5 h-3.5 text-white" /> {p.durationMin} min</span>
                  </p>
                </div>
                {identity && (
                  st?.isCompleted ? (
                    <Link href={`${RC_HOME}/resultat?s=${st.sessionId}&e=${p.id}`}
                      className="group flex w-full sm:w-auto items-center justify-between sm:justify-start gap-3 rounded-xl bg-white/15 sm:bg-transparent px-3 py-2 transition-colors duration-150 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
                      <span className="text-start sm:text-end">
                        <span className="block text-xl font-bold tabular-nums">{fmtNote(note20(st.score))}<span className="text-sm font-medium text-white">/20</span></span>
                        <span className="block text-xs font-medium text-white">Voir le détail</span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-white transition-transform duration-150 group-hover:translate-x-0.5" />
                    </Link>
                  ) : p.isClosed ? (
                    <span className="text-sm font-medium text-white">Non passée</span>
                  ) : !p.isOpen ? (
                    <span className="text-sm font-medium text-white">Bientôt</span>
                  ) : (
                    <button onClick={() => (started ? startPart(p) : setConfirmPart(p))} disabled={!!startingId}
                      className={`${started ? `${btnBase} bg-amber-600 hover:bg-amber-500` : btnPrimary} w-full sm:w-auto`}>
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
        <section className="mt-6 rounded-2xl border border-white/40 bg-white/20 p-6">
          <p className="text-sm font-medium text-white">Moyenne générale</p>
          {average !== null ? (
            <>
              <p className="mt-1 text-5xl font-bold tabular-nums">{fmtNote(average, 2)}<span className="text-2xl text-white">/20</span></p>
              <p className="mt-2 text-sm text-white tabular-nums">
                ({parts.map((p) => fmtNote(note20(status[p.id]!.score))).join(' + ')}) ÷ {parts.length}
              </p>
            </>
          ) : (
            <p className="mt-1 text-white">
              Disponible quand les {parts.length} épreuves seront terminées · <span className="tabular-nums">{done.length}/{parts.length}</span> terminée{done.length > 1 ? 's' : ''}
            </p>
          )}
        </section>
      )}

      {/* Délibération : classement national (moyenne générale et par discipline) + meilleure note, sans nom */}
      {identity && status && (delib ? (
        <section className="mt-6 rounded-2xl border border-white/40 bg-white/20 p-6">
          <h2 className="text-lg font-semibold">Délibération</h2>
          <div className="mt-4 grid grid-cols-2 gap-4 rounded-xl bg-white/20 p-4">
            <div>
              <p className="text-xs font-medium text-white">Votre classement · moyenne générale</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{rankLabel(delib.general.rank, delib.general.total)}</p>
              {!delib.general.rank && <p className="mt-1 text-xs font-medium text-white">Classé seulement après les {parts.length} épreuves</p>}
            </div>
            <div>
              <p className="text-xs font-medium text-white">Meilleure moyenne</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{delib.general.bestAverage != null ? `${fmtNote(Math.round((delib.general.bestAverage / 5) * 100) / 100, 2)}/20` : '—'}</p>
            </div>
          </div>
          <h3 className="mt-6 text-sm font-semibold text-white">Par discipline</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-left text-xs font-medium text-white">
                  <th className="py-2 pe-3 font-medium">Discipline</th>
                  <th className="py-2 pe-3 font-medium">Votre note</th>
                  <th className="py-2 pe-3 font-medium">Classement</th>
                  <th className="py-2 font-medium">Meilleure note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/30">
                {parts.map((p) => {
                  const d = delib.disciplines.find((x) => x.examenBlancId === p.id);
                  const st = status[p.id];
                  return (
                    <tr key={p.id}>
                      <td className="py-2.5 pe-3 text-white">{partName(p.title)}</td>
                      <td className="py-2.5 pe-3">{st?.isCompleted ? `${fmtNote(note20(st.score))}/20` : '—'}</td>
                      <td className="py-2.5 pe-3">{d ? rankLabel(d.rank, d.total) : '—'}</td>
                      <td className="py-2.5">{d?.bestScore != null ? `${fmtNote(note20(d.bestScore))}/20` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs font-medium text-white">Correction détaillée : touchez la note d&apos;une épreuve dans la liste.</p>
        </section>
      ) : (
        <section className="mt-6 rounded-2xl border border-white/30 bg-white/15 p-5 text-sm font-medium text-white">
          <p className="font-medium text-white">Délibération le {fmtDay(first!.resultsAt)} à {fmtHour(first!.resultsAt)}</p>
          <p className="mt-1">Classement national (moyenne générale et par discipline), meilleure note et correction détaillée.</p>
        </section>
      ))}

      {/* Règlement */}
      <section className={`mt-10 rounded-3xl border p-6 ${th.softCard}`}>
        <h2 className="text-white font-bold mb-4">Le règlement</h2>
        <ul className="space-y-3">
          {[
            { icon: Smartphone, text: `Un numéro de téléphone = une participation à chacune des ${parts.length} épreuves` },
            { icon: Timer, text: 'Le chrono démarre quand vous commencez une épreuve et continue même si vous quittez la page' },
            { icon: EyeOff, text: 'Ne quittez pas la page pendant l’épreuve : chaque sortie est signalée' },
            { icon: FileText, text: 'Votre note s’affiche dès la fin de chaque épreuve' },
            { icon: Trophy, text: `Délibération le ${fmtDay(first!.resultsAt)} à ${fmtHour(first!.resultsAt)} : classement national (moyenne générale et par discipline) et correction détaillée` },
            { icon: Layers, text: `Moyenne générale = somme des ${parts.length} notes ÷ ${parts.length}` },
          ].map((r) => (
            <li key={r.text} className="flex items-start gap-3 text-sm font-medium text-white">
              <r.icon className="w-4 h-4 flex-shrink-0 mt-0.5 text-white" />
              {r.text}
            </li>
          ))}
        </ul>
      </section>

      {/* Confirmation avant de lancer le chrono */}
      {confirmPart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="rc-confirm">
          <div className="w-full max-w-sm rounded-2xl border border-white/30 bg-sky-800 p-6 shadow-[0_8px_30px_rgba(0,0,0,0.35)]">
            <h3 id="rc-confirm" className="text-lg font-semibold">{partName(confirmPart.title)}</h3>
            <p className="mt-2 text-white tabular-nums">{confirmPart.totalQ} QCM · {confirmPart.durationMin} minutes</p>
            <p className="mt-3 text-sm font-medium text-white">Le chronomètre démarre dès que vous commencez. Vous ne pourrez passer cette épreuve qu&apos;une seule fois.</p>
            <div className="mt-6 flex gap-3">
              <button onClick={() => setConfirmPart(null)} disabled={!!startingId}
                className="flex-1 rounded-xl border border-white/15 py-3 font-semibold text-white transition-colors duration-150 hover:bg-white/5">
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
