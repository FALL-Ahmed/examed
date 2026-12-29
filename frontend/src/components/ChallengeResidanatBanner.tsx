'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { rcApi, partName, fmtHour, type Part } from '@/app/challenge-residanat/_lib';

// Affichage immédiat du bandeau (titre, épreuves) ; la date, l'heure et le compte à rebours
// ne viennent QUE du serveur (réglage admin), jamais de valeurs écrites en dur
const DEFAULT_PARTS = [
  ['Sciences fondamentales', 30, 40], ['Pathologie médicale', 40, 50], ['Pathologie chirurgicale', 30, 40],
].map(([t, q, d], i) => ({
  id: String(i), title: `Challenge Résidanat — ${t}`, startsAt: '2026-12-30T00:00:00.000Z', endsAt: '2026-12-30T23:59:00.000Z',
  resultsAt: '2026-12-30T21:00:00.000Z', totalQ: q as number, durationMin: d as number, isOpen: false, isClosed: false, isResultsReady: false,
})) as Part[];

const GOLD = 'linear-gradient(135deg,#fde047,#f59e0b)';
const goldText = { background: GOLD, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' } as const;

/**
 * Bannière de l'accueil pour le Challenge Résidanat : visible par tous les visiteurs
 * avant l'ouverture (compte à rebours) et pendant l'épreuve, retirée après la clôture.
 * Contenu en français (le Résidanat est en français uniquement).
 */
export function ChallengeResidanatBanner() {
  const [parts, setParts] = useState<Part[]>(DEFAULT_PARTS);
  const [loaded, setLoaded] = useState(false); // dates reçues du serveur
  const [now, setNow] = useState<number | null>(null); // heure posée côté navigateur (évite un écart serveur/client)

  useEffect(() => {
    setNow(Date.now());
    rcApi.challenge().then((r) => { if (Array.isArray(r.data.parts)) { setParts(r.data.parts); setLoaded(true); } }).catch(() => {});
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!parts.length) return null;
  const start = new Date(parts[0].startsAt).getTime();
  const end = new Date(parts[0].endsAt).getTime();
  if (loaded && now !== null && now >= end) return null;

  const ready = loaded && now !== null;
  const open = ready && now! >= start;
  const left = ready ? Math.max(0, (open ? end : start) - now!) : 0;
  const cd = [
    [Math.floor(left / 86400000), 'j'],
    [Math.floor((left % 86400000) / 3600000), 'h'],
    [Math.floor((left % 3600000) / 60000), 'min'],
    [Math.floor((left % 60000) / 1000), 's'],
  ] as const;
  const totalQ = parts.reduce((a, p) => a + p.totalQ, 0);

  return (
    <section dir="ltr" lang="fr" className="relative isolate overflow-hidden text-white"
      style={{ background: 'linear-gradient(120deg,#0284c7 0%,#0369a1 55%,#075985 100%)' }}>
      <div className="absolute inset-0 -z-10 opacity-[0.07] pointer-events-none"
        style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.6) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.6) 1px,transparent 1px)', backgroundSize: '36px 36px' }} />

      {/* Bandeau compact : une ligne sur grand écran, deux lignes courtes sur mobile */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 lg:py-4 grid grid-cols-[1fr_auto] lg:flex lg:items-center gap-x-3 gap-y-2.5 lg:gap-8">
        <div className="min-w-0 lg:flex-1">
          <p className="hidden sm:inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-sky-100">
            {open && <span className="relative flex w-2 h-2"><span className="absolute inset-0 rounded-full bg-emerald-300 animate-ping motion-reduce:animate-none" /><span className="relative w-2 h-2 rounded-full bg-emerald-300" /></span>}
            {open ? 'En cours · concours blanc national' : 'Concours blanc national'}
          </p>
          <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight leading-tight">
            Challenge <span style={goldText}>Résidanat</span>
          </h2>
          <p className="text-[11px] sm:text-sm text-sky-50">
            <span className="hidden sm:inline">{parts.map((p) => partName(p.title)).join(' · ')} · </span>
            <span className="sm:hidden">{parts.length} épreuves · </span>{totalQ} QCM
          </p>
        </div>

        <Link href="/challenge-residanat"
          className="btn-shine self-center lg:order-last inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold text-sky-900 shadow-lg shadow-sky-950/30 hover:bg-sky-50 transition-colors duration-150 whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          {open ? 'Participer' : 'Découvrir'} <ArrowRight className="w-4 h-4" />
        </Link>

        <div className="col-span-2 flex items-center justify-between lg:justify-center gap-3 sm:gap-6 rounded-xl bg-sky-950/25 lg:bg-transparent px-3 py-2 lg:p-0">
          {/* Date et heure bien visibles, compte à rebours à côté */}
          <div className="lg:text-end">
            <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.15em] text-sky-100 whitespace-nowrap">
              {open ? 'Clôture' : 'Ouverture'}{ready ? ` · ${new Date(open ? parts[0].endsAt : parts[0].startsAt).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}` : ''}
            </p>
            <p className="text-3xl sm:text-5xl font-black tabular-nums leading-none" style={goldText}>{ready ? fmtHour(open ? parts[0].endsAt : parts[0].startsAt) : '--:--'}</p>
          </div>
          <div className="flex gap-1">
            {cd.map(([v, u]) => (
              <div key={u} className="w-10 sm:w-12 rounded-lg border border-amber-200/60 bg-sky-950/35 py-1 text-center">
                <p className="text-base sm:text-lg font-black tabular-nums leading-none" style={goldText}>{ready ? String(v).padStart(2, '0') : '--'}</p>
                <p className="text-[9px] sm:text-[10px] text-white">{u}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
