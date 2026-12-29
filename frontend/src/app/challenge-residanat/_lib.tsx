'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { BookOpen } from 'lucide-react';
import { useLang } from '@/components/LanguageProvider';

// Challenge de lancement Résidanat : 3 épreuves, un numéro de téléphone donne accès aux 3.
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export const RC_HOME = '/challenge-residanat';
export const RC_ID_KEY = 'residanat_challenge_id';     // candidat : { telephone, prenom, nom, ville }
export const RC_EXAM_KEY = 'residanat_challenge_exam'; // épreuve en cours (format ExamRunner)
export const BG = 'linear-gradient(145deg,#0f0a2e 0%,#1a1040 50%,#0d1b3e 100%)'; // fond de l'écran d'épreuve
export const ACCENT = '#7c3aed';

export const rcApi = {
  challenge: () => axios.get(`${API_URL}/examen-blanc/residanat/challenge`),
  status: (telephone: string) => axios.post(`${API_URL}/examen-blanc/residanat/challenge/status`, { telephone }),
  start: (data: { nom: string; prenom: string; telephone: string; ville: string; examenBlancId: string }) =>
    axios.post(`${API_URL}/examen-blanc/residanat/challenge/start`, data),
};

export type Part = {
  id: string; title: string; descriptionFr?: string; startsAt: string; endsAt: string; resultsAt: string;
  totalQ: number; durationMin: number; isOpen: boolean; isClosed: boolean; isResultsReady: boolean;
};
export type Participation = {
  sessionId: string; isCompleted: boolean; score: number | null; correctQ: number | null;
  answeredQ: number; timeTaken: number | null; startedAt: string;
} | null;
export type Identity = { telephone: string; prenom: string; nom: string; ville: string };

// « Challenge Résidanat — Pathologie médicale » → « Pathologie médicale »
export const partName = (title: string) => title.replace(/^.*—\s*/, '');

// Score en % → note sur 20 (1 décimale), affichée à la française
export const note20 = (score?: number | null) => Math.round(((score ?? 0) / 5) * 10) / 10;
export const fmtNote = (n: number, digits = 1) =>
  n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: digits });

export const fmtDay = (d: string | Date) =>
  new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
export const fmtHour = (d: string | Date) =>
  new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export const formatDuration = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} min ${String(s).padStart(2, '0')} s`;
};

export function readJson<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

export const errMsg = (e: any, fallback = 'Une erreur est survenue. Réessayez.') => {
  const m = e?.response?.data?.message;
  return Array.isArray(m) ? m[0] : m || fallback;
};

// Le Résidanat est en français uniquement : l'écran d'épreuve partagé suit la langue du site
export function useFrench() {
  const { lang, setLang } = useLang();
  useEffect(() => { if (lang !== 'fr') setLang('fr'); }, [lang, setLang]);
}

export function Shell({ children }: { children: React.ReactNode }) {
  useFrench();
  return (
    <div className="min-h-screen text-white" style={{ background: BG }}>
      <nav className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 max-w-3xl mx-auto">
        <Link href={RC_HOME} className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
          <span className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: ACCENT }}>
            <BookOpen className="w-4 h-4 text-white" />
          </span>
          <span className="font-bold text-lg">Al Bourour</span>
        </Link>
        <span className="text-sm text-white/50">Challenge Résidanat</span>
      </nav>
      <main className="max-w-3xl mx-auto px-4 sm:px-6 pb-16">{children}</main>
    </div>
  );
}

export function Loading() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: BG }}>
      <div className="w-8 h-8 border-4 border-violet-400 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
