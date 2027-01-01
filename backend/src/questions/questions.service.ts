import { Injectable, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { FREEMIUM_QUESTION_FILTER } from '../common/utils/role.utils';
import { professionToTarget, residentThemeGuard } from '../common/utils/profession';

const FREE_DAILY_LIMIT = 3;

/**
 * Essai gratuit du Résidanat (sans compte) : chapitres ouverts, par ordre de module → numéros officiels.
 * 1 : Électrophysiologie cardiaque ; 2 : toute la cardiologie ; 3 : toute la chirurgie digestive et viscérale.
 */
const RESIDENT_FREE_CHAPTERS: Record<number, number[]> = {
  1: [1],
  2: [1, 2, 3, 4, 5, 6, 7, 8],
  3: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16],
};
const RESIDENT_FREE_SUBTHEMES = Object.entries(RESIDENT_FREE_CHAPTERS).map(([themeOrder, orders]) => ({
  order: { in: orders }, theme: { target: 'RESIDENT', order: Number(themeOrder), isPublished: true },
}));
// Routes publiques : jamais de contenu Résidanat payant, même en connaissant l'identifiant d'un chapitre
const PUBLIC_QUESTION_GUARD = { OR: [
  { subTheme: { theme: { target: { not: 'RESIDENT' } } } },
  ...RESIDENT_FREE_SUBTHEMES.map((subTheme) => ({ subTheme })),
] };

export type QuestionPool = 'new' | 'old' | 'mixed';

@Injectable()
export class QuestionsService {
  constructor(
    private prisma: PrismaService,
    private usersService: UsersService,
  ) {}

  async getForPractice(userId: string, userRole: string, opts: {
    themeId?: string;
    themeIds?: string[];
    subThemeId?: string;
    subThemeIds?: string[];
    count?: number;
    language?: string;
    excludeAnsweredToday?: boolean;
    excludeAnswered?: boolean;
    pool?: QuestionPool;
    freemiumOnly?: boolean;
  }) {
    // Vérifier quota FREE
    if (userRole === 'FREE') {
      const count = await this.usersService.checkAndResetDailyCount(userId);
      if (count >= FREE_DAILY_LIMIT) {
        throw new ForbiddenException({
          message: 'Quota journalier atteint',
          code: 'QUOTA_EXCEEDED',
          limit: FREE_DAILY_LIMIT,
        });
      }
    }

    // Déterminer le target selon la profession
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { profession: true } });
    const userTarget = professionToTarget(user?.profession);
    // Résidanat : contenu uniquement en français
    if (userTarget === 'RESIDENT') opts.language = 'FR';

    let bioShowUnpublished = true;
    if (userTarget === 'BIOLOGISTE') {
      const bioSetting = await this.prisma.setting.findUnique({ where: { key: 'BIO_NEW_CONTENT_VISIBLE' } });
      bioShowUnpublished = bioSetting?.value === 'true';
    }

    const where: any = { isActive: true };
    if (opts.subThemeIds?.length) {
      where.subThemeId = { in: opts.subThemeIds };
      where.subTheme = { theme: residentThemeGuard(user?.profession) };
    } else if (opts.subThemeId) {
      where.subThemeId = opts.subThemeId;
      where.subTheme = { theme: residentThemeGuard(user?.profession) };
    } else {
      const subFilter: any = {};
      if (opts.themeIds?.length) subFilter.themeId = { in: opts.themeIds };
      else if (opts.themeId) subFilter.themeId = opts.themeId;
      const themeFilter: any = { target: userTarget, isPublished: true };
      if (opts.language) themeFilter.language = opts.language;
      if (userTarget === 'BIOLOGISTE' && bioShowUnpublished) delete themeFilter.isPublished;
      subFilter.theme = themeFilter;
      where.subTheme = subFilter;
    }

    if (opts.freemiumOnly) where.AND = [FREEMIUM_QUESTION_FILTER];

    // Exclure les questions déjà répondues aujourd'hui (mode préparation)
    if (opts.excludeAnsweredToday) {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const answered = await this.prisma.userAnswer.findMany({
        where: { userId, answeredAt: { gte: startOfToday } },
        select: { questionId: true },
      });
      if (answered.length > 0) {
        where.id = { notIn: answered.map(a => a.questionId) };
      }
    }

    if (opts.pool) return this.pickFromPool(userId, where, opts.pool, opts.count || 1);

    // « Nouvelles questions uniquement » : jamais répondues par l'utilisateur
    if (opts.excludeAnswered) {
      const done = await this.prisma.userAnswer.findMany({ where: { userId }, select: { questionId: true }, distinct: ['questionId'] });
      if (done.length) where.AND = [...(where.AND ?? []), { id: { notIn: done.map((d) => d.questionId) } }];
    }

    // Plusieurs chapitres choisis : vrai tirage aléatoire réparti sur tous les chapitres
    // (l'ancien tirage prenait un bloc de questions consécutives, souvent d'un seul chapitre)
    if (opts.subThemeIds?.length || opts.excludeAnswered) {
      const ids = await this.prisma.question.findMany({ where, select: { id: true } });
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      const picked = ids.slice(0, opts.count || 1).map((q) => q.id);
      const rows = await this.prisma.question.findMany({ where: { id: { in: picked } }, include: { subTheme: { include: { theme: true } } } });
      const order = new Map(picked.map((id, i) => [id, i]));
      return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    }

    const total = await this.prisma.question.count({ where });
    const skip = Math.max(0, Math.floor(Math.random() * Math.max(1, total - (opts.count || 1))));

    return this.prisma.question.findMany({
      where,
      take: opts.count || 1,
      skip,
      include: { subTheme: { include: { theme: true } } },
    });
  }

  /** Tirage aléatoire parmi les questions jamais faites, déjà faites, ou moitié-moitié (complété si un côté manque) */
  private async pickFromPool(userId: string, where: any, pool: QuestionPool, count: number) {
    const [candidates, answered] = await Promise.all([
      this.prisma.question.findMany({ where, select: { id: true } }),
      this.prisma.userAnswer.findMany({ where: { userId }, select: { questionId: true }, distinct: ['questionId'] }),
    ]);
    const done = new Set(answered.map((a) => a.questionId));
    const shuffle = (ids: string[]) => {
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      return ids;
    };
    const fresh = shuffle(candidates.map((q) => q.id).filter((id) => !done.has(id)));
    const old = shuffle(candidates.map((q) => q.id).filter((id) => done.has(id)));

    let picked: string[];
    if (pool === 'mixed') {
      const nOld = Math.min(old.length, Math.max(Math.floor(count / 2), count - fresh.length));
      picked = shuffle([...old.slice(0, nOld), ...fresh.slice(0, count - nOld)]);
    } else {
      picked = (pool === 'new' ? fresh : old).slice(0, count);
    }

    const rows = await this.prisma.question.findMany({ where: { id: { in: picked } }, include: { subTheme: { include: { theme: true } } } });
    const order = new Map(picked.map((id, i) => [id, i]));
    return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }

  async getForExam(userId: string, userRole: string, opts: {
    themeId?: string;
    subThemeIds?: string[];
    excludeAnswered?: boolean;
    pool?: QuestionPool;
    count: number;
    language?: string;
  }) {
    if (userRole === 'FREE') {
      throw new ForbiddenException({
        message: 'Le mode série nécessite un abonnement Premium',
        code: 'PREMIUM_REQUIRED',
      });
    }

    const userExam = await this.prisma.user.findUnique({ where: { id: userId }, select: { profession: true } });
    const examTarget = professionToTarget(userExam?.profession);
    if (examTarget === 'RESIDENT') opts.language = 'FR';

    let bioExamShowUnpublished = true;
    if (examTarget === 'BIOLOGISTE') {
      const bioSetting = await this.prisma.setting.findUnique({ where: { key: 'BIO_NEW_CONTENT_VISIBLE' } });
      bioExamShowUnpublished = bioSetting?.value === 'true';
    }

    const where: any = { isActive: true };
    // Examen sur plusieurs chapitres choisis (écran de sélection Résidanat)
    if (opts.subThemeIds?.length) where.subThemeId = { in: opts.subThemeIds };
    if (opts.excludeAnswered) {
      const done = await this.prisma.userAnswer.findMany({ where: { userId }, select: { questionId: true }, distinct: ['questionId'] });
      if (done.length) where.id = { notIn: done.map((d) => d.questionId) };
    }
    const subFilter: any = {};
    if (opts.themeId) subFilter.themeId = opts.themeId;
    const themeFilterExam: any = { target: examTarget };
    if (opts.language) themeFilterExam.language = opts.language;
    if (!bioExamShowUnpublished) themeFilterExam.isPublished = true;
    subFilter.theme = themeFilterExam;
    where.subTheme = subFilter;
    if (userRole === 'FREEMIUM') where.AND = [FREEMIUM_QUESTION_FILTER];

    if (opts.pool) return this.pickFromPool(userId, where, opts.pool, opts.count);

    // Mélanger aléatoirement
    const questions = await this.prisma.question.findMany({
      where,
      include: { subTheme: { include: { theme: true } } },
    });

    const shuffled = questions.sort(() => Math.random() - 0.5);
    return shuffled.slice(0, opts.count);
  }

  /** Programme complet du Résidanat pour l'essai gratuit : `free` = chapitre ouvert, les autres sont affichés verrouillés */
  async getResidanatFree() {
    const themes = await this.prisma.theme.findMany({
      where: { target: 'RESIDENT', language: 'FR', isPublished: true },
      orderBy: { order: 'asc' },
      select: {
        id: true, name: true, order: true,
        subThemes: { orderBy: { order: 'asc' }, select: { id: true, name: true, order: true, _count: { select: { questions: { where: { isActive: true } } } } } },
      },
    });
    const all = themes.flatMap((t) => t.subThemes);
    return {
      totalChapters: all.length,
      totalQuestions: all.reduce((n, s) => n + s._count.questions, 0),
      modules: themes.map((t) => ({
        id: t.id, name: t.name, order: t.order,
        chapters: t.subThemes.map((s) => ({
          id: s.id, name: s.name, order: s.order, questions: s._count.questions,
          free: !!RESIDENT_FREE_CHAPTERS[t.order]?.includes(s.order),
        })),
      })),
    };
  }

  async getFreePracticeQuestions(themeId: string, themeName: string, count: number, lang: string, subThemeId?: string) {
    const langUp = (lang || 'fr').toUpperCase();
    const where: any = { isActive: true, AND: [PUBLIC_QUESTION_GUARD] };

    if (subThemeId) {
      where.subThemeId = subThemeId;
    } else if (themeId) {
      where.subTheme = { themeId };
    } else if (themeName) {
      where.subTheme = {
        theme: { name: { contains: themeName, mode: 'insensitive' as const }, language: langUp },
      };
    }

    const questions = await this.prisma.question.findMany({
      where,
      include: { subTheme: { include: { theme: true } } },
    });

    // Mélanger et limiter
    return questions.sort(() => Math.random() - 0.5).slice(0, Math.min(count, 30));
  }

  async getSageFemmeFreeSession(lang: string = 'fr') {
    const langUp = lang.toUpperCase() as 'FR' | 'AR';

    // Thème CAS CLINIQUE : "cas clinique" en FR, "حالة سريرية" en AR
    const themeNameFilter = langUp === 'AR'
      ? { name: { contains: 'حالة سريرية', mode: 'insensitive' as const } }
      : { name: { contains: 'cas clinique', mode: 'insensitive' as const } };

    const subThemes = await this.prisma.subTheme.findMany({
      where: {
        theme: {
          language: langUp,
          target: 'SAGE_FEMME',
          ...themeNameFilter,
        },
      },
      select: { id: true },
    });

    // 5 premières questions par sous-thème (triées par ID = toujours les mêmes)
    const perSubTheme = await Promise.all(
      subThemes.map((st) =>
        this.prisma.question.findMany({
          where: { isActive: true, subThemeId: st.id },
          include: { subTheme: { include: { theme: true } } },
          orderBy: { id: 'asc' },
          take: 5,
        }),
      ),
    );

    const selected = perSubTheme.flat();

    return selected.map((q, idx) => ({
      index: idx,
      id: q.id,
      text: q.text,
      choiceA: q.choiceA,
      choiceB: q.choiceB,
      choiceC: q.choiceC,
      choiceD: q.choiceD,
      choiceE: q.choiceE,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      imageUrl: (q as any).imageUrl || null,
      isMultiple: q.correctAnswer.split(',').length > 1,
      subTheme: q.subTheme?.name || null,
      theme: (q.subTheme as any)?.theme?.name || null,
    }));
  }

  async getFreeTrial(themeName: string, lang: string = 'fr') {
    const normalized = themeName.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

    type ThemeEntry = { field: 'subTheme' | 'theme'; keyword: string };
    const THEME_MAP: Record<string, { fr: ThemeEntry; ar: ThemeEntry }> = {
      paludisme: {
        fr: { field: 'subTheme', keyword: 'paludisme' },
        ar: { field: 'subTheme', keyword: 'الملاريا' },
      },
      lavage: {
        fr: { field: 'subTheme', keyword: 'lavage' },
        ar: { field: 'subTheme', keyword: 'غسل' },
      },
      pediatrie: {
        fr: { field: 'theme', keyword: 'pediatrie' },
        ar: { field: 'theme', keyword: 'طب الأطفال' },
      },
    };

    const entry = Object.entries(THEME_MAP).find(([k]) => normalized.includes(k));
    if (!entry) throw new Error('Thème non disponible en essai gratuit');

    const { field, keyword } = entry[1][lang === 'ar' ? 'ar' : 'fr'];

    const where = field === 'subTheme'
      ? { isActive: true, subTheme: { name: { contains: keyword, mode: 'insensitive' as const } } }
      : { isActive: true, subTheme: { theme: { name: { contains: keyword, mode: 'insensitive' as const } } } };

    return this.prisma.question.findMany({
      where,
      take: 10,
      include: { subTheme: { include: { theme: true } } },
    });
  }

  async getMistakes(userId: string) {
    // Questions ratées: dernière réponse incorrecte
    const wrongAnswers = await this.prisma.userAnswer.findMany({
      where: { userId, isCorrect: false },
      orderBy: { answeredAt: 'desc' },
      distinct: ['questionId'],
      include: {
        question: {
          include: { subTheme: { include: { theme: true } } },
        },
      },
    });

    return wrongAnswers.map((a) => a.question);
  }

  async findOne(id: string, userRole?: string) {
    return this.prisma.question.findFirst({
      where: { id, ...(userRole === 'FREEMIUM' ? FREEMIUM_QUESTION_FILTER : {}) },
      include: { subTheme: { include: { theme: true } } },
    });
  }

  async toggleFavorite(userId: string, questionId: string) {
    const existing = await (this.prisma as any).favorite.findUnique({
      where: { userId_questionId: { userId, questionId } },
    });
    if (existing) {
      await (this.prisma as any).favorite.delete({ where: { userId_questionId: { userId, questionId } } });
      return { favorited: false };
    }
    await (this.prisma as any).favorite.create({ data: { userId, questionId } });
    return { favorited: true };
  }

  async getFavorites(userId: string) {
    const favs = await (this.prisma as any).favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { question: { include: { subTheme: { include: { theme: true } } } } },
    });
    return favs.map((f: any) => f.question);
  }

  async getFavoriteIds(userId: string) {
    const favs = await (this.prisma as any).favorite.findMany({
      where: { userId },
      select: { questionId: true },
    });
    return favs.map((f: any) => f.questionId);
  }

  async trackFreeTrialEvent(dto: { sessionId: string; theme: string; lang: string; source: string; questionN: number; isCorrect: boolean }) {
    await this.prisma.freeTrialEvent.create({ data: dto });
    return { ok: true };
  }

  async saveFreeTrialLead(dto: { sessionId: string; phone: string; theme: string; lang: string; source: string }) {
    await this.prisma.freeTrialLead.create({ data: dto });
    return { ok: true };
  }

  async trackFreePracticeEvent(dto: {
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
  }) {
    await (this.prisma as any).freePracticeEvent.create({ data: dto });
    return { ok: true };
  }

  async getFreePracticeStats() {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const events = await (this.prisma as any).freePracticeEvent.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
    });

    const themeNames = [...new Set<string>(events.map((e: any) => e.themeName))];

    const byTheme = themeNames.map((themeName) => {
      const te = events.filter((e: any) => e.themeName === themeName);
      const sessions = new Map<string, { started: boolean; completed: boolean; answered: number; correct: number; count: number }>();

      for (const e of te) {
        const s = sessions.get(e.sessionId) ?? { started: false, completed: false, answered: 0, correct: 0, count: e.count ?? 0 };
        if (e.eventType === 'start') { s.started = true; s.count = e.count ?? s.count; }
        if (e.eventType === 'complete') s.completed = true;
        if (e.eventType === 'answer') { s.answered++; if (e.isCorrect) s.correct++; }
        sessions.set(e.sessionId, s);
      }

      const arr = [...sessions.values()];
      const total = arr.length;
      const completed = arr.filter((s) => s.completed).length;
      const totalAnswers = arr.reduce((sum, s) => sum + s.answered, 0);
      const totalCorrect = arr.reduce((sum, s) => sum + s.correct, 0);
      const frCount = new Set(te.filter((e: any) => e.lang === 'fr').map((e: any) => e.sessionId)).size;
      const arCount = new Set(te.filter((e: any) => e.lang === 'ar').map((e: any) => e.sessionId)).size;

      return {
        themeName,
        totalSessions: total,
        completions: completed,
        completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
        successRate: totalAnswers > 0 ? Math.round((totalCorrect / totalAnswers) * 100) : 0,
        langSplit: { fr: frCount, ar: arCount },
      };
    });

    const totalSessions = new Set(events.map((e: any) => e.sessionId)).size;
    const totalCompleted = events.filter((e: any) => e.eventType === 'complete').length;

    return { byTheme, totalSessions, completionRate: totalSessions > 0 ? Math.round((totalCompleted / totalSessions) * 100) : 0 };
  }

  async getFreeTrialStats() {
    // Toutes les sessions des 30 derniers jours
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const events = await this.prisma.freeTrialEvent.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
    });

    const themes = [...new Set(events.map((e) => e.theme))];

    return themes.map((theme) => {
      const themeEvents = events.filter((e) => e.theme === theme);
      const bySession = new Map<string, { maxQ: number; correct: number; total: number }>();

      for (const e of themeEvents) {
        const s = bySession.get(e.sessionId) ?? { maxQ: 0, correct: 0, total: 0 };
        if (e.questionN > s.maxQ) s.maxQ = e.questionN;
        s.total++;
        if (e.isCorrect) s.correct++;
        bySession.set(e.sessionId, s);
      }

      const sessions = [...bySession.values()];
      const totalSessions = sessions.length;
      const avgQuestions = totalSessions > 0
        ? Math.round((sessions.reduce((sum, s) => sum + s.maxQ, 0) / totalSessions) * 10) / 10
        : 0;
      const completions = sessions.filter((s) => s.maxQ >= 5).length;

      // Entonnoir : combien de sessions ont atteint chaque question
      const funnel = [1, 2, 3, 4, 5].map((n) => ({
        q: n,
        count: sessions.filter((s) => s.maxQ >= n).length,
      }));

      const totalAnswers = themeEvents.length;
      const correctAnswers = themeEvents.filter((e) => e.isCorrect).length;
      const successRate = totalAnswers > 0 ? Math.round((correctAnswers / totalAnswers) * 100) : 0;

      const frSessions = themeEvents.filter((e) => e.lang === 'fr').map((e) => e.sessionId);
      const arSessions = themeEvents.filter((e) => e.lang === 'ar').map((e) => e.sessionId);

      return {
        theme,
        totalSessions,
        avgQuestions,
        completionRate: totalSessions > 0 ? Math.round((completions / totalSessions) * 100) : 0,
        successRate,
        funnel,
        langSplit: {
          fr: new Set(frSessions).size,
          ar: new Set(arSessions).size,
        },
      };
    });
  }
}
