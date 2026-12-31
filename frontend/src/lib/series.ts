import { attemptsApi } from '@/lib/api';

/** Relancer une série avec les mêmes réglages, sur des questions nouvelles, anciennes ou les deux. */
export type Pool = 'new' | 'old' | 'mixed';
export type SeriesConfig = {
  mode: 'EXAM' | 'PRACTICE';
  themeId?: string; subThemeId?: string; subThemeIds?: string[];
  count: number; durationMinutes?: number; language: string;
};

const KEY = 'last_series';

/** À appeler au lancement d'une série : l'écran de résultats s'en sert pour en proposer une autre. */
export function rememberSeries(attemptId: string, config: SeriesConfig) {
  try { localStorage.setItem(KEY, JSON.stringify({ attemptId, config })); } catch {}
}

export function recallSeries(attemptId: string): SeriesConfig | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    return s?.attemptId === attemptId ? s.config : null;
  } catch { return null; }
}

/** Démarre la série et renvoie la page à ouvrir. */
export async function launchSeries(config: SeriesConfig, pool: Pool): Promise<string> {
  const { data } = await attemptsApi.start({ ...config, pool });
  rememberSeries(data.attemptId, config);
  if (config.mode === 'PRACTICE') {
    localStorage.setItem('practice_state', JSON.stringify({
      session: data, currentIndex: 0, answers: Array(data.questions.length).fill(null),
    }));
    return '/practice';
  }
  localStorage.setItem('exam_state', JSON.stringify({
    attemptId: data.attemptId, session: data, answers: {}, marked: {}, currentIndex: 0,
    remainingSeconds: data.timeLimit ?? null, savedAt: Date.now(),
  }));
  return `/exam/${data.attemptId}`;
}
