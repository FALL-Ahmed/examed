import axios from 'axios';
import Cookies from 'js-cookie';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:3001';

// Empreinte stable via FingerprintJS (résiste au vidage du cache/localStorage)
const fpReady: Promise<string> = typeof window === 'undefined'
  ? Promise.resolve('server')
  : (async () => {
      try {
        const FP = await import('@fingerprintjs/fingerprintjs');
        const fp = await FP.default.load();
        const result = await fp.get();
        localStorage.setItem('_did', result.visitorId);
        return result.visitorId;
      } catch {
        let id = localStorage.getItem('_did');
        if (!id) { id = `${Date.now()}-${Math.random().toString(36).slice(2)}`; localStorage.setItem('_did', id); }
        return id!;
      }
    })();

export const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

// Injecter token + fingerprint dans chaque requête
api.interceptors.request.use(async (config) => {
  const token = Cookies.get('access_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  config.headers['X-Device-ID'] = await fpReady;
  return config;
});

// Auto-refresh si 401
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retry) {
      original._retry = true;
      const refreshToken = Cookies.get('refresh_token');
      if (refreshToken) {
        try {
          const { data } = await axios.post(`${API_URL}/auth/refresh`, { refreshToken }, {
            headers: { 'X-Device-ID': await fpReady },
          });
          Cookies.set('access_token', data.accessToken, { expires: 1 });
          Cookies.set('refresh_token', data.refreshToken, { expires: 7 });
          original.headers.Authorization = `Bearer ${data.accessToken}`;
          return api(original);
        } catch {
          Cookies.remove('access_token');
          Cookies.remove('refresh_token');
          window.location.href = '/login';
        }
      }
    }
    return Promise.reject(error);
  },
);

// Auth
export const authApi = {
  register: (data: FormData | any) => api.post('/auth/register', data, {
    headers: data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : {},
  }),
  login: (data: any) => api.post('/auth/login', data),
  verifyDevice: (data: { email: string; verificationCode: string; deviceFingerprint: string; deviceName?: string }) =>
    api.post('/auth/devices/verify', data),
  resendVerificationCode: (data: { email: string; deviceFingerprint: string }) =>
    axios.post(`${API_URL}/auth/devices/resend-code`, data),
  logout: () => api.post('/auth/logout'),
  getSessions: () => api.get('/auth/sessions'),
  revokeSession: (id: string) => api.delete(`/auth/sessions/${id}`),
  forgotPassword: (email: string) => api.post('/auth/forgot-password', { email }),
  resetPassword: (data: any) => api.post('/auth/reset-password', data),
  checkGroupInvite: (email: string) => api.get(`/auth/check-invite?email=${encodeURIComponent(email)}`),
  groupAccess: (email: string) => api.post('/auth/group-access', { email }),
  groupSetup: (data: { token: string; fullName: string; password: string; gender?: string; phone?: string; wilaya?: string; profession?: string }) => api.post('/auth/group-setup', data),
};

// User
export const userApi = {
  me: () => api.get('/users/me'),
  stats: () => api.get('/users/me/stats'),
  myPayments: () => api.get('/payments/me'),
  trackPdf: (filename: string, source = 'app') => api.post('/users/track-pdf', { filename, source }),
  updateMe: (data: { fullName?: string; gender?: string; phone?: string; wilaya?: string; profession?: string }) => api.patch('/users/me', data),
  fichesMemo: (lang: string) => api.get('/users/fiches-memo', { params: { lang } }),
  ficheViewUrl: (id: string) => `${API_URL}/users/fiches-memo/${id}/view`,
};

// Themes
export const themesApi = {
  all: (lang?: string, target?: string) => api.get('/themes', { params: { ...(lang ? { lang } : {}), ...(target ? { target } : {}) } }),
};

// Questions
export const publicApi = {
  themes: (lang?: string, target?: string) => axios.get(`${API_URL}/themes/public`, { params: { ...(lang ? { lang } : {}), ...(target ? { target } : {}) } }),
  freePractice: (themeId: string, themeName: string, count: number, lang: string, subThemeId?: string) =>
    axios.get(`${API_URL}/questions/free-trial/practice`, { params: { themeId, themeName, count, lang, subThemeId } }),
  residanatFree: () => axios.get(`${API_URL}/questions/free-trial/residanat`),
  freeSession: (lang: string) =>
    axios.get(`${API_URL}/questions/free-trial/free-session`, { params: { lang } }),
  // profile = 'resident' → comparaison avec les seuls résidents (classement séparé)
  nationalStats: (score: number, themeId?: string, subThemeId?: string, profile?: string) =>
    axios.get(`${API_URL}/stats/national`, { params: { score, themeId, subThemeId, ...(profile ? { profile } : {}) } }),
  freeTrial: (theme: string, lang: string) => axios.get(`${API_URL}/questions/free-trial`, { params: { theme, lang } }),
  trackFreeTrialEvent: (data: { sessionId: string; theme: string; lang: string; source: string; questionN: number; isCorrect: boolean }) =>
    axios.post(`${API_URL}/questions/free-trial/event`, data).catch(() => {}),
  saveFreeTrialLead: (data: { sessionId: string; phone: string; theme: string; lang: string; source: string }) =>
    axios.post(`${API_URL}/questions/free-trial/lead`, data).catch(() => {}),
  trackFreePracticeEvent: (data: {
    sessionId: string;
    themeId?: string;
    themeName: string;
    subThemeId?: string;
    subThemeName?: string;
    lang: string;
    eventType: string;
    questionN?: number;
    isCorrect?: boolean;
    count?: number;
  }) => axios.post(`${API_URL}/questions/free-trial/practice-event`, data).catch(() => {}),
};

export const questionsApi = {
  practice: (params?: any) => api.get('/questions/practice', { params }),
  mistakes: () => api.get('/questions/mistakes'),
  favorites: () => api.get('/questions/favorites'),
  favoriteIds: () => api.get('/questions/favorites/ids'),
  toggleFavorite: (id: string) => api.post(`/questions/${id}/favorite`),
};

// Attempts
export const attemptsApi = {
  start: (data: any) => api.post('/attempts/start', data),
  answer: (id: string, data: any) => api.post(`/attempts/${id}/answer`, data),
  finish: (id: string) => api.post(`/attempts/${id}/finish`),
  review: (id: string) => api.get(`/attempts/${id}/review`),
  history: () => api.get('/attempts/history/me'),
  weakTheme: () => api.get('/attempts/weak-theme'),
  // Progression par chapitre (questions faites / réussies) pour l'écran de sélection
  subThemeStats: () => api.get('/attempts/subtheme-stats'),
  themeProgress: (themeId?: string, subThemeId?: string, excludeId?: string) =>
    api.get('/attempts/theme-progress', { params: { themeId, subThemeId, excludeId } }),
};

// Payments
export const paymentsApi = {
  submit: (data: FormData) => api.post('/payments', data, {
    headers: { 'Content-Type': undefined },
  }),
  myPayments: () => api.get('/payments/me'),
};

export const statsApi = {
  myRank: () => api.get('/stats/my-rank'),
};

// Public settings
export const settingsApi = {
  price: () => api.get('/settings/price'),
  operators: () => api.get('/settings/operators'),
  whatsapp: () => api.get('/settings/whatsapp'),
  contact: () => api.get('/settings/contact'),
  // profile = 'resident' → tarifs/promo propres au Résidanat (réglages RES_*)
  pricing: (profile?: string) => api.get('/settings/pricing', { params: profile ? { profile } : {} }),
  promo: (profile?: string) => api.get('/settings/promo', { params: profile ? { profile } : {} }),
  features: () => api.get('/settings/features'),
};

// Essai gratuit (freemium)
export const freemiumApi = {
  status: () => api.get('/freemium/status'),
};

// Admin
export const adminApi = {
  stats: (range?: { from: string; to: string }) => api.get('/admin/stats', range ? { params: range } : undefined),
  freemium: () => api.get('/admin/freemium'),
  freemiumUpdateConfig: (data: { enabled: boolean; startDate: string; endDate: string }) => api.put('/admin/freemium/config', data),
  freemiumSetSubThemes: (subThemeIds: string[], isFreemium: boolean) => api.put('/admin/freemium/subthemes', { subThemeIds, isFreemium }),
  freemiumUsers: () => api.get('/admin/freemium/users'),
  freemiumStats: (days = 30) => api.get('/admin/freemium/stats', { params: { days } }),
  registrationsPerDay: (days?: number, profession?: string) => api.get('/admin/registrations-per-day', { params: { days, ...(profession && profession !== 'all' ? { profession } : {}) } }),
  users: (params?: any) => api.get('/admin/users', { params }),
  toggleUser: (id: string) => api.put(`/admin/users/${id}/toggle`),
  resetSubscription: (id: string) => api.put(`/admin/users/${id}/reset-subscription`),
  changePassword: (id: string, password: string) => api.put(`/admin/users/${id}/password`, { password }),
  changeEmail: (id: string, email: string) => api.put(`/admin/users/${id}/email`, { email }),
  getUser: (id: string) => api.get(`/admin/users/${id}`),
  deleteUser: (id: string) => api.delete(`/admin/users/${id}`),
  revokeDevice: (deviceId: string) => api.delete(`/admin/devices/${deviceId}`),
  questions: (params?: any) => api.get('/admin/questions', { params }),
  questionsWithImages: (target = 'RESIDENT') => api.get('/admin/questions/with-images', { params: { target } }),
  updateQuestion: (id: string, data: any) => api.put(`/admin/questions/${id}`, data),
  deleteQuestion: (id: string) => api.delete(`/admin/questions/${id}`),
  uploadQuestionImage: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('image', file);
    return api.post(`/admin/questions/${id}/image`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  deleteAllQuestions: (target?: string) => api.delete('/admin/questions', target ? { params: { target } } : undefined),
  deleteAllThemes: () => api.delete('/admin/themes'),
  groups: () => api.get('/admin/groups'),
  userActivity: (profession?: string) => api.get('/admin/user-activity', { params: profession ? { profession } : {} }),
  pdfDownloads: () => api.get('/admin/pdf-downloads'),
  pendingPayments: () => api.get('/admin/payments/pending'),
  validatePayment: (id: string, gifted = false) => api.post(`/admin/payments/${id}/validate`, { gifted }),
  rejectPayment: (id: string, reason?: string) => api.post(`/admin/payments/${id}/reject`, { reason }),
  markPaymentGifted: (id: string) => api.post(`/admin/payments/${id}/mark-gifted`),
  recordPayment: (userId: string, data: FormData) => api.post(`/admin/users/${userId}/payments`, data),
  previewPdf: (file: File, lang = 'fr') => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post(`/pdf/preview?lang=${lang}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  importPdf: (file: File, lang = 'fr', target = 'INFIRMIER') => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post(`/pdf/import?lang=${lang}&target=${target}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  previewText: (text: string) => api.post('/pdf/text-preview', { text }),
  importText: (text: string, target = 'INFIRMIER') => api.post('/pdf/text-import', { text, target }),
  previewArText: (text: string) => api.post('/pdf/ar-text-preview', { text }),
  importArText: (text: string, target = 'INFIRMIER') => api.post('/pdf/ar-text-import', { text, target }),
  previewJson: (json: any) => api.post('/pdf/json-preview', json),
  importJson: (json: any, target = 'INFIRMIER') => api.post('/pdf/json-import', { ...json, target }),
  analytics: (target?: string) => api.get('/admin/analytics', target ? { params: { target } } : {}),
  getSettings: () => api.get('/admin/settings'),
  setSetting: (key: string, value: string) => api.put(`/admin/settings/${key}`, { value }),
  grantPremium: (id: string, days: number) => api.put(`/admin/users/${id}/grant-premium`, { days }),
  bulkGrantPremium: (ids: string[], days: number) => api.post('/admin/users/bulk-grant-premium', { ids, days }),
  backfillProfession: () => api.post('/admin/backfill-profession'),
  leaderboard: (sortBy?: string, profession?: string) => api.get('/admin/leaderboard', { params: { sortBy, profession } }),
  sessions: () => api.get('/admin/sessions'),
  freeTrialStats: (params?: { startDate?: string; endDate?: string; compareStart?: string; compareEnd?: string }) =>
    api.get('/admin/free-trial-stats', { params }),
  freePracticeStats: (params?: { startDate?: string; endDate?: string; target?: string }) => api.get('/admin/free-practice-stats', { params }),
  fichesMemo: () => api.get('/admin/fiches-memo'),
  createFicheMemo: (file: File, title: string, target: string, lang = 'FR') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', title);
    fd.append('target', target);
    fd.append('lang', lang);
    return api.post('/admin/fiches-memo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  updateFicheMemo: (id: string, data: { title?: string; target?: string; lang?: string }) => api.patch(`/admin/fiches-memo/${id}`, data),
  toggleFicheVisibility: (id: string) => api.put(`/admin/fiches-memo/${id}/toggle-visibility`),
  deleteFicheMemo: (id: string) => api.delete(`/admin/fiches-memo/${id}`),
};

export const examenBlancApi = {
  current: (target?: string) => axios.get(`${API_URL}/examen-blanc/current`, target ? { params: { target } } : {}),
  register: (data: { nom: string; prenom: string; telephone: string; ville: string; examenBlancId: string; lang: string }) =>
    axios.post(`${API_URL}/examen-blanc/register`, data),
  getSession: (sessionId: string) => axios.get(`${API_URL}/examen-blanc/session/${sessionId}`),
  submitAnswer: (sessionId: string, data: { questionId: string; reponse: string; tempsReponse?: number }) =>
    axios.post(`${API_URL}/examen-blanc/session/${sessionId}/answer`, data).catch(() => {}),
  finish: (sessionId: string, tabSwitches: number) =>
    axios.post(`${API_URL}/examen-blanc/session/${sessionId}/finish`, { tabSwitches }),
  results: (sessionId: string) => axios.get(`${API_URL}/examen-blanc/session/${sessionId}/results`),
  leaderboard: (id?: string) => axios.get(`${API_URL}/examen-blanc/leaderboard`, id ? { params: { id } } : {}),
  adminSessions: () => api.get('/examen-blanc/admin/sessions'),
  adminCreateSession: (data: any) => api.post('/examen-blanc/admin/sessions', data),
  adminGetStats: (id: string, lang?: 'fr' | 'ar') => api.get(`/examen-blanc/admin/sessions/${id}/stats`, lang ? { params: { lang } } : {}),
  adminUpdateSession: (id: string, data: any) => api.put(`/examen-blanc/admin/sessions/${id}`, data),
  adminParticipants: () => api.get('/examen-blanc/admin/participants'),
  adminUniqueLeads: () => api.get('/examen-blanc/admin/unique-leads'),
  adminAppUsers: () => api.get('/examen-blanc/admin/app-users'),
  registerFromAccount: (data: { examenBlancId: string; lang: string; telephone?: string }) =>
    api.post('/examen-blanc/register-from-account', data),
  recover: (telephone: string) => axios.post(`${API_URL}/examen-blanc/recover`, { telephone }),
  mySessions: (participantId: string) => axios.get(`${API_URL}/examen-blanc/my-sessions`, { params: { participantId } }),
  adminTestSession: (examenBlancId: string, lang: 'fr' | 'ar') =>
    api.post('/examen-blanc/admin/test-session', { examenBlancId, lang }),
  adminSmartPreview: (params: { target: string; totalQ: number; criteria: string; fromLastN: number }) =>
    api.get('/examen-blanc/admin/smart-preview', { params }),
  setContacted: (id: string, contacted: boolean) =>
    api.patch(`/examen-blanc/admin/participants/${id}/contacted`, { contacted }),
  logFicheDownload: (data: { ficheTitle: string; participantId?: string; prenom?: string; nom?: string; telephone?: string; ville?: string; target?: string; lang?: string; sessionTitle?: string }) =>
    axios.post(`${API_URL}/examen-blanc/fiche-download`, data).catch(() => {}),
  adminFicheDownloads: () => api.get('/examen-blanc/admin/fiche-downloads'),
  adminWhatsappBotLeads: () => api.get('/examen-blanc/admin/whatsapp-bot-leads'),
  adminMarkWhatsappBotLeadSent: (telephone: string, sent: boolean) =>
    api.patch(`/examen-blanc/admin/whatsapp-bot-leads/${telephone}/sent`, { sent }),
  fichesPreview: (target: string, lang: string) => axios.get(`${API_URL}/examen-blanc/fiches-preview`, { params: { target, lang } }),
  history: (target: string, telephone?: string) =>
    axios.get(`${API_URL}/examen-blanc/history`, { params: telephone ? { target, telephone } : { target } }),
  registerPast: (data: { nom: string; prenom: string; telephone: string; ville: string; examenBlancId: string; lang: string }) =>
    axios.post(`${API_URL}/examen-blanc/register-past`, data),
};

// Concours de la Rentrée : même moteur que l'examen blanc (sessions kind=CONCOURS)
export const concoursApi = {
  current: (target: string) => axios.get(`${API_URL}/examen-blanc/current`, { params: { target, kind: 'CONCOURS' } }),
  findParticipation: (target: string, telephone: string) => axios.post(`${API_URL}/examen-blanc/concours/find`, { target, telephone }),
  adminSessions: () => api.get('/examen-blanc/admin/sessions', { params: { kind: 'CONCOURS' } }),
  adminCreate: (data: {
    title?: string; startsAt: string; endsAt: string; resultsAt?: string;
    durationMin?: number; infirmierQ?: number; sageFemmeQ?: number;
  }) => api.post('/examen-blanc/admin/concours', data),
  adminRanking: (id: string, scope: 'session' | 'global' = 'session') => api.get(`/examen-blanc/admin/concours/${id}/ranking`, { params: { scope } }),
  adminUpdate: (id: string, data: any) => api.put(`/examen-blanc/admin/sessions/${id}`, data),
  adminDelete: (id: string) => api.delete(`/examen-blanc/admin/concours/${id}`),
  setPrize: (id: string, prizeGranted: boolean) => api.patch(`/examen-blanc/admin/participants/${id}/prize`, { prizeGranted }),
  setContacted: (id: string, contacted: boolean) => api.patch(`/examen-blanc/admin/participants/${id}/contacted`, { contacted }),
};

export const pushApi = {
  vapidKey: () => api.get('/push/vapid-public-key'),
  subscribe: (sub: { endpoint: string; p256dh: string; auth: string }) => api.post('/push/subscribe', sub),
  unsubscribe: (endpoint: string) => api.delete('/push/unsubscribe', { data: { endpoint } }),
};
