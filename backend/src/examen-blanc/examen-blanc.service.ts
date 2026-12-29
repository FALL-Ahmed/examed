import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

function computePartialScore(userAnswer: string, question: {
  correctAnswer: string; choiceA: string; choiceB: string;
  choiceC: string; choiceD: string; choiceE: string;
}): number {
  const correct = question.correctAnswer.toUpperCase().split(',').map(s => s.trim());
  const allOptions = ['A', 'B', 'C', 'D', 'E'].filter(o => question[`choice${o}` as keyof typeof question] !== '');
  const wrong = allOptions.filter(o => !correct.includes(o));
  const selected = userAnswer.toUpperCase().split(',').map(s => s.trim());
  const c = correct.length;
  const w = wrong.length;
  const correctSelected = selected.filter(o => correct.includes(o)).length;
  const wrongSelected = selected.filter(o => wrong.includes(o)).length;
  const raw = Math.max(0, (c > 0 ? correctSelected / c : 0) - (w > 0 ? wrongSelected / w : 0));
  return Math.round(raw * 1000) / 1000;
}

const db = (prisma: PrismaService) => prisma as any;

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function normalizePhone(phone: string): string {
  // Convertir chiffres arabes-indiens (٠-٩) en ASCII
  let p = (phone ?? '').replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));
  // Supprimer tout sauf les chiffres (retire +, espaces, tirets, caractères RTL, etc.)
  p = p.replace(/\D/g, '');
  // Retirer les préfixes internationaux mauritaniens
  if (p.startsWith('00222')) p = p.slice(5);
  else if (p.startsWith('0222')) p = p.slice(4);
  else if (p.startsWith('222')) p = p.slice(3);
  // Retirer le 0 local si 9 chiffres (ex: 044259204)
  if (p.length === 9 && p.startsWith('0')) p = p.slice(1);
  // Si encore trop long (ex: 2233690460 mal saisi), prendre les 8 derniers chiffres
  if (p.length > 8) p = p.slice(-8);
  return p; // 8 chiffres locaux
}

@Injectable()
export class ExamenBlancService {
  constructor(private prisma: PrismaService) {}

  async getCurrentSession(target = 'INFIRMIER', kind = 'EXAMEN_BLANC') {
    const session = await db(this.prisma).examenBlanc.findFirst({
      where: { isActive: true, target, kind },
      orderBy: { createdAt: 'desc' },
    });

    const now = new Date();
    const stats = {
      participants: 0,
      completed: 0,
      totalAllTime: await db(this.prisma).examenBlancParticipant.count({ where: { isCompleted: true, isTest: false, examenBlanc: { kind } } }),
    };

    if (session) {
      stats.participants = await db(this.prisma).examenBlancParticipant.count({ where: { examenBlancId: session.id, isTest: false } });
      stats.completed = await db(this.prisma).examenBlancParticipant.count({ where: { examenBlancId: session.id, isCompleted: true, isTest: false } });
    }

    return {
      session: session ? {
        id: session.id,
        title: session.title,
        descriptionFr: session.descriptionFr,
        descriptionAr: session.descriptionAr,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        resultsAt: session.resultsAt,
        totalQ: session.totalQ,
        durationMin: session.durationMin,
        isOpen: now >= new Date(session.startsAt) && now <= new Date(session.endsAt),
        isClosed: now > new Date(session.endsAt),
        isResultsReady: now >= new Date(session.resultsAt),
        requiresAccount: session.requiresAccount ?? false,
      } : null,
      stats,
    };
  }

  async adminTestSession(examenBlancId: string, lang: 'fr' | 'ar' = 'fr') {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id: examenBlancId } });
    if (!session) throw new NotFoundException('Session introuvable');

    const allIds: string[] = lang === 'ar' ? session.questionIdsAr : session.questionIdsFr;
    const questionIds = allIds.slice(0, session.totalQ);
    if (!questionIds?.length) throw new BadRequestException(`Aucune question disponible en ${lang.toUpperCase()}`);

    const sessionId = `eb_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    await db(this.prisma).examenBlancParticipant.create({
      data: {
        examenBlancId,
        nom: 'Admin',
        prenom: 'Test',
        telephone: '00000000',
        ville: 'Test',
        lang,
        sessionId,
        isTest: true,
      },
    });

    const questions = await this.prisma.question.findMany({
      where: { id: { in: questionIds }, isActive: true },
      select: { id: true, text: true, choiceA: true, choiceB: true, choiceC: true, choiceD: true, choiceE: true, imageUrl: true, correctAnswer: true, subTheme: { select: { name: true, theme: { select: { name: true } } } } },
    });

    const ordered = questionIds
      .map((id: string) => questions.find((q: any) => q.id === id))
      .filter(Boolean);

    return {
      sessionId,
      examenBlancId: session.id,
      isTest: true,
      durationMin: session.durationMin,
      totalQ: session.totalQ,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      resultsAt: session.resultsAt,
      startedAt: new Date(),
      participant: { nom: 'Admin', prenom: 'Test', ville: 'Test' },
      questions: ordered.map((q: any, idx: number) => ({
        index: idx,
        id: q.id,
        text: q.text,
        choiceA: q.choiceA,
        choiceB: q.choiceB,
        choiceC: q.choiceC,
        choiceD: q.choiceD,
        choiceE: q.choiceE,
        imageUrl: q.imageUrl || null,
        isMultiple: q.correctAnswer.split(',').length > 1,
        subTheme: q.subTheme?.name || null,
        theme: q.subTheme?.theme?.name || null,
      })),
    };
  }

  async setContacted(id: string, contacted: boolean) {
    return this.prisma.examenBlancParticipant.update({
      where: { id },
      data: { contacted },
      select: { id: true, contacted: true },
    });
  }

  async register(dto: { nom: string; prenom: string; telephone: string; ville: string; examenBlancId: string; lang: string }) {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id: dto.examenBlancId } });
    if (!session) throw new NotFoundException('Session introuvable');
    if (!session.isActive) throw new BadRequestException('Cette session est fermée');

    const now = new Date();
    if (now < new Date(session.startsAt)) throw new BadRequestException("L'examen n'est pas encore ouvert");
    if (now > new Date(session.endsAt)) throw new BadRequestException('Les inscriptions sont fermées');

    const lang = dto.lang === 'ar' ? 'ar' : 'fr';

    const allIds: string[] = lang === 'ar' ? session.questionIdsAr : session.questionIdsFr;
    const questionIds = allIds.slice(0, session.totalQ);

    if (!questionIds?.length) throw new BadRequestException(`Aucune question disponible en ${lang.toUpperCase()}`);

    // Concours : une seule participation par numéro (reprise possible si non terminée)
    if (session.kind === 'CONCOURS') {
      const phone = normalizePhone(dto.telephone);
      if (phone.length !== 8) throw new BadRequestException('Numéro de téléphone invalide (8 chiffres)');
      const existing = await db(this.prisma).examenBlancParticipant.findFirst({
        where: { examenBlancId: session.id, isTest: false, telephone: phone },
      });
      if (existing?.isCompleted) {
        throw new BadRequestException('Ce numéro a déjà participé au concours. Une seule participation par numéro.');
      }
      if (existing) return { ...(await this.getSession(existing.sessionId)), resumed: true };
      dto.telephone = phone;
    }

    const sessionId = `eb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const participant = await db(this.prisma).examenBlancParticipant.create({
      data: {
        examenBlancId: dto.examenBlancId,
        nom: dto.nom.trim(),
        prenom: dto.prenom.trim(),
        telephone: dto.telephone.trim(),
        ville: dto.ville,
        lang,
        sessionId,
      },
    });

    const questions = await this.prisma.question.findMany({
      where: { id: { in: questionIds }, isActive: true },
      select: { id: true, text: true, choiceA: true, choiceB: true, choiceC: true, choiceD: true, choiceE: true, imageUrl: true, correctAnswer: true, subTheme: { select: { name: true, theme: { select: { name: true } } } } },
    });

    const ordered = questionIds
      .map((id: string) => questions.find((q: any) => q.id === id))
      .filter(Boolean);

    return {
      sessionId: participant.sessionId,
      participantId: participant.id,
      examenBlancId: session.id,
      durationMin: session.durationMin,
      totalQ: session.totalQ,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      resultsAt: session.resultsAt,
      startedAt: participant.createdAt,
      participant: { nom: participant.nom, prenom: participant.prenom, ville: participant.ville, telephone: participant.telephone },
      questions: ordered.map((q: any, idx: number) => ({
        index: idx,
        id: q.id,
        text: q.text,
        choiceA: q.choiceA,
        choiceB: q.choiceB,
        choiceC: q.choiceC,
        choiceD: q.choiceD,
        choiceE: q.choiceE,
        imageUrl: q.imageUrl || null,
        isMultiple: q.correctAnswer.split(',').length > 1,
        subTheme: q.subTheme?.name || null,
        theme: q.subTheme?.theme?.name || null,
      })),
    };
  }

  async registerFromAccount(userId: string, dto: { examenBlancId: string; lang: string; telephone?: string }) {
    const user = await db(this.prisma).user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Utilisateur introuvable');

    const parts = (user.fullName || '').trim().split(' ');
    const prenom = parts[0] || user.fullName;
    const nom = parts.slice(1).join(' ') || prenom;

    return this.register({
      nom,
      prenom,
      telephone: dto.telephone || user.phone || '',
      ville: user.wilaya || '',
      examenBlancId: dto.examenBlancId,
      lang: dto.lang,
    });
  }

  async getSession(sessionId: string) {
    const participant = await db(this.prisma).examenBlancParticipant.findUnique({
      where: { sessionId },
      include: {
        examenBlanc: true,
        reponses: { select: { questionId: true, reponse: true } },
      },
    });
    if (!participant) throw new NotFoundException('Session introuvable');

    const session = participant.examenBlanc;
    const questionIds: string[] = participant.lang === 'ar' ? session.questionIdsAr : session.questionIdsFr;

    const questions = await this.prisma.question.findMany({
      where: { id: { in: questionIds }, isActive: true },
      select: { id: true, text: true, choiceA: true, choiceB: true, choiceC: true, choiceD: true, choiceE: true, imageUrl: true, correctAnswer: true, subTheme: { select: { name: true, theme: { select: { name: true } } } } },
    });

    const answersMap: Record<string, string> = {};
    participant.reponses.forEach((r: any) => { answersMap[r.questionId] = r.reponse; });

    const ordered = (questionIds as string[])
      .map((id: string) => questions.find((q: any) => q.id === id))
      .filter(Boolean);

    return {
      sessionId: participant.sessionId,
      participantId: participant.id,
      examenBlancId: session.id,
      isCompleted: participant.isCompleted,
      durationMin: session.durationMin,
      totalQ: session.totalQ,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      resultsAt: session.resultsAt,
      startedAt: participant.createdAt,
      participant: { nom: participant.nom, prenom: participant.prenom, ville: participant.ville, telephone: participant.telephone },
      questions: ordered.map((q: any, idx: number) => ({
        index: idx,
        id: q.id,
        text: q.text,
        choiceA: q.choiceA,
        choiceB: q.choiceB,
        choiceC: q.choiceC,
        choiceD: q.choiceD,
        choiceE: q.choiceE,
        imageUrl: q.imageUrl || null,
        isMultiple: q.correctAnswer.split(',').length > 1,
        subTheme: q.subTheme?.name || null,
        theme: q.subTheme?.theme?.name || null,
        savedAnswer: answersMap[q.id] || null,
      })),
    };
  }

  async submitAnswer(sessionId: string, dto: { questionId: string; reponse: string; tempsReponse?: number }) {
    const participant = await db(this.prisma).examenBlancParticipant.findUnique({
      where: { sessionId },
      include: { examenBlanc: true },
    });
    if (!participant) throw new NotFoundException('Session introuvable');
    if (participant.isCompleted) throw new BadRequestException('Examen déjà terminé');

    const session = participant.examenBlanc;
    const elapsed = (Date.now() - new Date(participant.createdAt).getTime()) / 1000;
    if (elapsed > session.durationMin * 60 + 60) throw new BadRequestException('Temps écoulé');

    const questionIds: string[] = (participant.lang === 'ar' ? session.questionIdsAr : session.questionIdsFr).slice(0, session.totalQ);
    if (!questionIds.includes(dto.questionId))
      throw new BadRequestException('Question invalide');

    const question = await this.prisma.question.findUnique({ where: { id: dto.questionId } });
    if (!question) throw new NotFoundException('Question introuvable');

    const normalize = (s: string) => s.toUpperCase().split(',').map(x => x.trim()).sort().join(',');
    const isCorrect = normalize(dto.reponse) === normalize(question.correctAnswer);
    const partialScore = computePartialScore(dto.reponse, question);

    await db(this.prisma).examenBlancReponse.upsert({
      where: { participantId_questionId: { participantId: participant.id, questionId: dto.questionId } },
      create: { participantId: participant.id, questionId: dto.questionId, reponse: dto.reponse.toUpperCase(), isCorrect, partialScore, tempsReponse: dto.tempsReponse },
      update: { reponse: dto.reponse.toUpperCase(), isCorrect, partialScore, answeredAt: new Date() },
    });

    return { saved: true };
  }

  async finish(sessionId: string, tabSwitches: number = 0) {
    const participant = await db(this.prisma).examenBlancParticipant.findUnique({
      where: { sessionId },
      include: { examenBlanc: true, reponses: true },
    });
    // Session test supprimée de la DB — laisser passer gracieusement
    if (!participant && sessionId.startsWith('eb_test_')) {
      return { completed: true, isTest: true, resultsAt: new Date(0) };
    }
    if (!participant) throw new NotFoundException('Session introuvable');
    if (participant.isCompleted) return { alreadyCompleted: true, resultsAt: participant.examenBlanc.resultsAt };

    const session = participant.examenBlanc;
    const rawScore = participant.reponses.reduce((sum: number, r: any) => sum + r.partialScore, 0);
    const score = session.totalQ > 0 ? Math.round((rawScore / session.totalQ) * 1000) / 10 : 0;
    const elapsed = Math.floor((Date.now() - new Date(participant.createdAt).getTime()) / 1000);
    const timeTaken = Math.min(elapsed, session.durationMin * 60);

    await db(this.prisma).examenBlancParticipant.update({
      where: { id: participant.id },
      data: { score, rawScore, timeTaken, isCompleted: true, tricherie: tabSwitches >= 5, tabSwitches, submittedAt: new Date() },
    });

    return { completed: true, resultsAt: session.resultsAt };
  }

  async getResults(sessionId: string) {
    const participant = await db(this.prisma).examenBlancParticipant.findUnique({
      where: { sessionId },
      include: { examenBlanc: true, reponses: true },
    });
    if (!participant && sessionId.startsWith('eb_test_')) {
      return { isTestExpired: true };
    }
    if (!participant) throw new NotFoundException('Session introuvable');
    if (!participant.isCompleted) throw new BadRequestException('Examen non terminé');

    const now = new Date();
    const resultsAt = new Date(participant.examenBlanc.resultsAt);
    if (now < resultsAt && !participant.isTest) return {
      locked: true,
      resultsAt: participant.examenBlanc.resultsAt,
      score: participant.score,
      rawScore: participant.rawScore,
      totalQ: participant.examenBlanc.totalQ,
      answeredQ: participant.reponses.length,
      correctQ: participant.reponses.filter((r: any) => r.isCorrect).length,
      timeTaken: participant.timeTaken,
      participant: { nom: participant.nom, prenom: participant.prenom, ville: participant.ville, telephone: participant.telephone },
    };

    // Marquer comme vu si pas encore fait
    if (!participant.resultsViewedAt) {
      await db(this.prisma).examenBlancParticipant.update({
        where: { id: participant.id },
        data: { resultsViewedAt: new Date() },
      });
    }

    const session = participant.examenBlanc;
    const lang = participant.lang || 'fr';

    // Si c'est le dernier examen blanc de cette profession, le TOTAL affiché ("rang X / total")
    // devient la somme des inscrits du dernier + de l'avant-dernier (même target) — un examen tout
    // juste ouvert a peu de participants, donc "5e sur 25" serait peu représentatif seul.
    // Le rang lui-même reste calculé uniquement parmi les participants de cet examen.
    const recentExams = await db(this.prisma).examenBlanc.findMany({
      where: { target: session.target, kind: session.kind },
      orderBy: { startsAt: 'desc' },
      take: 2,
      select: { id: true },
    });
    const isLatestExam = recentExams[0]?.id === session.id;
    // Challenge : rang et total calculés sur infirmier + sage-femme réunis
    const rankIds = session.kind === 'CONCOURS' ? await this.concoursSiblingIds(session) : [participant.examenBlancId];
    const totalExamIds = session.kind === 'CONCOURS' ? rankIds : isLatestExam ? recentExams.map((e: any) => e.id) : [session.id];

    const [allCompleted, totalRegistered] = await Promise.all([
      db(this.prisma).examenBlancParticipant.findMany({
        where: { examenBlancId: { in: rankIds }, isCompleted: true, isTest: false },
        orderBy: [{ score: 'desc' }, { timeTaken: 'asc' }],
        select: { id: true, score: true },
      }),
      db(this.prisma).examenBlancParticipant.count({
        where: { examenBlancId: { in: totalExamIds }, isTest: false },
      }),
    ]);

    const classement = allCompleted.findIndex((p: any) => p.id === participant.id) + 1;
    const total = totalRegistered;
    const allScores = allCompleted.map((p: any) => p.score ?? 0);

    const questionIds: string[] = lang === 'ar' ? session.questionIdsAr : session.questionIdsFr;
    const questions = await this.prisma.question.findMany({
      where: { id: { in: questionIds } },
      select: { id: true, text: true, choiceA: true, choiceB: true, choiceC: true, choiceD: true, choiceE: true, imageUrl: true, correctAnswer: true, explanation: true, subTheme: { select: { name: true, theme: { select: { name: true } } } } },
    });

    const answersMap: Record<string, any> = {};
    participant.reponses.forEach((r: any) => { answersMap[r.questionId] = r; });

    const themeStats: Record<string, { name: string; correct: number; total: number }> = {};
    const questionDetails = (questionIds as string[]).map((id: string) => {
      const q = questions.find((q: any) => q.id === id);
      const answer = answersMap[id];
      if (!q) return null;
      const theme = (q as any).subTheme?.theme?.name || 'Autre';
      if (!themeStats[theme]) themeStats[theme] = { name: theme, correct: 0, total: 0 };
      themeStats[theme].total++;
      if (answer?.isCorrect) themeStats[theme].correct++;
      return {
        id: q.id, text: q.text, choiceA: q.choiceA, choiceB: q.choiceB, choiceC: q.choiceC,
        choiceD: q.choiceD, choiceE: q.choiceE, correctAnswer: q.correctAnswer,
        explanation: q.explanation, imageUrl: q.imageUrl,
        theme, subTheme: (q as any).subTheme?.name,
        userAnswer: answer?.reponse || null,
        isCorrect: answer?.isCorrect ?? false,
        partialScore: answer?.partialScore ?? 0,
      };
    }).filter(Boolean);

    const histogram = Array.from({ length: 10 }, (_, i) => ({
      range: `${i * 10}-${(i + 1) * 10}`,
      count: allScores.filter((s: number) => s >= i * 10 && (i === 9 ? s <= (i + 1) * 10 : s < (i + 1) * 10)).length,
    }));

    return {
      locked: false,
      target: session.target,
      lang: participant.lang,
      participant: { nom: participant.nom, prenom: participant.prenom, ville: participant.ville, telephone: participant.telephone },
      score: participant.score,
      rawScore: participant.rawScore,
      classement,
      totalParticipants: total,
      completedParticipants: allCompleted.length,
      bestScore: allCompleted[0]?.score ?? null,
      percentile: allCompleted.length > 1 ? Math.round(((allCompleted.length - classement) / (allCompleted.length - 1)) * 100) : 100,
      timeTaken: participant.timeTaken,
      correctQ: participant.reponses.filter((r: any) => r.isCorrect).length,
      totalQ: session.totalQ,
      answeredQ: participant.reponses.length,
      themeStats: Object.values(themeStats).map(ts => ({
        ...ts,
        pct: ts.total > 0 ? Math.round((ts.correct / ts.total) * 100) : 0,
      })),
      histogram,
      questions: questionDetails,
    };
  }

  async getLeaderboard(examenBlancId?: string) {
    let sessionId = examenBlancId;
    if (!sessionId) {
      const last = await db(this.prisma).examenBlanc.findFirst({
        where: { isActive: false, kind: 'EXAMEN_BLANC' },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      sessionId = last?.id;
    }
    if (!sessionId) {
      const active = await db(this.prisma).examenBlanc.findFirst({ where: { kind: 'EXAMEN_BLANC' }, orderBy: { createdAt: 'desc' }, select: { id: true, resultsAt: true, title: true } });
      if (!active) return { participants: [], total: 0 };
      sessionId = active.id;
    }

    const session = await db(this.prisma).examenBlanc.findUnique({
      where: { id: sessionId }, select: { id: true, resultsAt: true, title: true, kind: true, startsAt: true },
    });
    if (!session) return { participants: [], total: 0 };
    if (new Date() < new Date(session.resultsAt)) return { locked: true, resultsAt: session.resultsAt, participants: [] };

    const participants = await db(this.prisma).examenBlancParticipant.findMany({
      where: { examenBlancId: sessionId, isCompleted: true, isTest: false },
      orderBy: [{ score: 'desc' }, { timeTaken: 'asc' }],
      take: 100,
      select: { id: true, nom: true, prenom: true, ville: true, score: true, timeTaken: true },
    });

    // Challenge : nombre de participants infirmier + sage-femme réunis
    const countIds = session.kind === 'CONCOURS' ? await this.concoursSiblingIds(session) : [sessionId];
    const total = await db(this.prisma).examenBlancParticipant.count({ where: { examenBlancId: { in: countIds }, isCompleted: true, isTest: false } });

    const cityBreakdown = await db(this.prisma).examenBlancParticipant.groupBy({
      by: ['ville'], where: { examenBlancId: sessionId, isCompleted: true, isTest: false },
      _count: { id: true }, orderBy: { _count: { id: 'desc' } },
    });

    return {
      locked: false,
      sessionTitle: session.title,
      participants: participants.map((p: any, i: number) => ({
        rank: i + 1,
        nom: `${p.prenom} ${p.nom.charAt(0)}.`,
        ville: p.ville,
        score: p.score,
        timeTaken: p.timeTaken,
      })),
      total,
      cityBreakdown: cityBreakdown.map((c: any) => ({ ville: c.ville, count: c._count.id })),
    };
  }

  async getMySessions(participantId: string) {
    const me = await db(this.prisma).examenBlancParticipant.findUnique({
      where: { id: participantId },
      select: { telephone: true },
    });
    if (!me) return [];

    const all = await db(this.prisma).examenBlancParticipant.findMany({
      where: { telephone: me.telephone, isCompleted: true, isTest: false, examenBlanc: { kind: 'EXAMEN_BLANC' } },
      include: { examenBlanc: { select: { id: true, title: true, target: true, endsAt: true } } },
      orderBy: { createdAt: 'desc' },
    });

    const results = [];
    for (const p of all) {
      const above = await db(this.prisma).examenBlancParticipant.count({
        where: {
          examenBlancId: p.examenBlancId,
          isCompleted: true,
          isTest: false,
          OR: [
            { score: { gt: p.score } },
            { score: p.score, timeTaken: { lt: p.timeTaken } },
          ],
        },
      });
      const total = await db(this.prisma).examenBlancParticipant.count({
        where: { examenBlancId: p.examenBlancId, isCompleted: true, isTest: false },
      });
      results.push({
        sessionId: p.sessionId,
        title: p.examenBlanc?.title,
        target: p.examenBlanc?.target,
        score: p.score,
        rank: above + 1,
        total,
        date: p.examenBlanc?.endsAt,
      });
    }
    return results;
  }

  async getHistory(target: string, telephone?: string) {
    const ebs = await db(this.prisma).examenBlanc.findMany({
      where: { target: target.toUpperCase(), kind: 'EXAMEN_BLANC' },
      orderBy: { startsAt: 'desc' },
    });

    const results = [];
    for (const eb of ebs) {
      const participantCount = await db(this.prisma).examenBlancParticipant.count({
        where: { examenBlancId: eb.id, isTest: false },
      });

      let myAttempts: any[] = [];
      if (telephone) {
        const normalized = normalizePhone(telephone);
        const mine = await db(this.prisma).examenBlancParticipant.findMany({
          where: {
            examenBlancId: eb.id,
            isCompleted: true,
            isTest: false,
            OR: [
              { telephone: normalized },
              { telephone: { endsWith: normalized } },
            ],
          },
          orderBy: { score: 'desc' },
        });
        for (const p of mine) {
          const above = await db(this.prisma).examenBlancParticipant.count({
            where: {
              examenBlancId: eb.id, isCompleted: true, isTest: false,
              OR: [{ score: { gt: p.score } }, { score: p.score, timeTaken: { lt: p.timeTaken } }],
            },
          });
          myAttempts.push({ sessionId: p.sessionId, participantId: p.id, score: p.score, rank: above + 1, total: participantCount, date: p.submittedAt || p.createdAt });
        }
      }

      results.push({
        id: eb.id,
        title: eb.title,
        target: eb.target,
        startsAt: eb.startsAt,
        endsAt: eb.endsAt,
        resultsAt: eb.resultsAt,
        totalQ: eb.totalQ,
        durationMin: eb.durationMin,
        participantCount,
        myBestScore: myAttempts[0]?.score ?? null,
        myBestRank: myAttempts[0]?.rank ?? null,
        myAttempts,
      });
    }
    return results;
  }

  async registerPast(dto: { nom: string; prenom: string; telephone: string; ville: string; examenBlancId: string; lang: string }) {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id: dto.examenBlancId } });
    if (!session) throw new NotFoundException('Session introuvable');
    if (session.kind === 'CONCOURS') throw new BadRequestException('Un concours ne peut pas être repassé');

    const lang = dto.lang === 'ar' ? 'ar' : 'fr';
    const allIds: string[] = lang === 'ar' ? session.questionIdsAr : session.questionIdsFr;
    const questionIds = allIds.slice(0, session.totalQ);
    if (!questionIds?.length) throw new BadRequestException(`Aucune question disponible en ${lang.toUpperCase()}`);

    const sessionId = `eb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date();
    const endsAt = new Date(now.getTime() + session.durationMin * 60 * 1000);

    const participant = await db(this.prisma).examenBlancParticipant.create({
      data: {
        examenBlancId: dto.examenBlancId,
        nom: dto.nom.trim(),
        prenom: dto.prenom.trim(),
        telephone: normalizePhone(dto.telephone.trim()),
        ville: dto.ville,
        lang,
        sessionId,
      },
    });

    const questions = await this.prisma.question.findMany({
      where: { id: { in: questionIds }, isActive: true },
      select: { id: true, text: true, choiceA: true, choiceB: true, choiceC: true, choiceD: true, choiceE: true, imageUrl: true, correctAnswer: true, subTheme: { select: { name: true, theme: { select: { name: true } } } } },
    });

    const ordered = questionIds.map((id: string) => questions.find((q: any) => q.id === id)).filter(Boolean);

    return {
      sessionId,
      participantId: participant.id,
      examenBlancId: session.id,
      durationMin: session.durationMin,
      totalQ: session.totalQ,
      startsAt: now,
      endsAt,
      resultsAt: session.resultsAt,
      startedAt: now,
      target: session.target,
      isRetry: true,
      participant: { nom: participant.nom, prenom: participant.prenom, ville: participant.ville, telephone: participant.telephone },
      questions: ordered.map((q: any, idx: number) => ({
        index: idx, id: q.id, text: q.text,
        choiceA: q.choiceA, choiceB: q.choiceB, choiceC: q.choiceC,
        choiceD: q.choiceD, choiceE: q.choiceE,
        imageUrl: q.imageUrl || null,
        isMultiple: q.correctAnswer.split(',').length > 1,
        subTheme: q.subTheme?.name || null, theme: q.subTheme?.theme?.name || null,
      })),
    };
  }

  async recoverSession(telephone: string) {
    const participant = await db(this.prisma).examenBlancParticipant.findFirst({
      where: { telephone: telephone.trim(), examenBlanc: { kind: 'EXAMEN_BLANC' } },
      orderBy: [{ isCompleted: 'desc' }, { createdAt: 'desc' }],
      include: { examenBlanc: true },
    });
    if (!participant) throw new NotFoundException('Aucun participant trouvé avec ce numéro');

    // Réinitialiser le timer si l'examen n'est pas encore commencé/terminé
    if (!participant.isCompleted) {
      await db(this.prisma).examenBlancParticipant.update({
        where: { id: participant.id },
        data: { createdAt: new Date() },
      });
      participant.createdAt = new Date();
    }

    const session = participant.examenBlanc;
    const questionIds: string[] = participant.lang === 'ar' ? session.questionIdsAr : session.questionIdsFr;

    const [questions, reponses] = await Promise.all([
      this.prisma.question.findMany({
        where: { id: { in: questionIds }, isActive: true },
        include: { subTheme: { include: { theme: true } } },
      }),
      db(this.prisma).examenBlancReponse.findMany({ where: { participantId: participant.id } }),
    ]);

    const answers: Record<string, string> = {};
    reponses.forEach((r: any) => { answers[r.questionId] = r.reponse; });

    const ordered = questionIds
      .map((id: string) => questions.find((q: any) => q.id === id))
      .filter(Boolean);

    return {
      sessionId: participant.sessionId,
      participantId: participant.id,
      examenBlancId: session.id,
      durationMin: session.durationMin,
      totalQ: session.totalQ,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      resultsAt: session.resultsAt,
      startedAt: participant.createdAt,
      isCompleted: participant.isCompleted,
      participant: { nom: participant.nom, prenom: participant.prenom, ville: participant.ville, telephone: participant.telephone },
      questions: ordered.map((q: any, idx: number) => ({
        index: idx, id: q.id, text: q.text,
        choiceA: q.choiceA, choiceB: q.choiceB, choiceC: q.choiceC, choiceD: q.choiceD, choiceE: q.choiceE,
        imageUrl: q.imageUrl || null,
        isMultiple: q.correctAnswer.split(',').length > 1,
        subTheme: q.subTheme?.name || null,
        theme: q.subTheme?.theme?.name || null,
        savedAnswer: answers[q.id] || null,
      })),
      answers,
    };
  }

  async getFichesPreview(target: string, lang: string) {
    const fiches = await db(this.prisma).ficheMemo.findMany({
      where: {
        isVisible: true,
        target: target?.toUpperCase() || 'INFIRMIER',
        lang: lang?.toUpperCase() || 'FR',
      },
      select: { id: true, title: true, fileUrl: true },
      orderBy: { createdAt: 'asc' },
    });
    return fiches;
  }

  async logFicheDownload(dto: { ficheTitle: string; participantId?: string; prenom?: string; nom?: string; telephone?: string; ville?: string; target?: string; lang?: string; sessionTitle?: string }) {
    await db(this.prisma).ebFicheDownload.create({ data: dto });
    return { ok: true };
  }

  async getFicheDownloads() {
    const rows = await db(this.prisma).ebFicheDownload.findMany({
      orderBy: { downloadedAt: 'desc' },
      take: 2000,
    });

    // Enrichir les anciens enregistrements sans téléphone via ExamenBlancParticipant
    const missing = rows.filter((r: any) => !r.telephone && (r.prenom || r.nom));
    if (missing.length > 0) {
      const names = missing.map((r: any) => ({ prenom: r.prenom, nom: r.nom }));
      const participants = await db(this.prisma).examenBlancParticipant.findMany({
        where: {
          OR: names.map((n: any) => ({ prenom: n.prenom, nom: n.nom })),
          isTest: false,
        },
        select: { prenom: true, nom: true, telephone: true, ville: true },
        distinct: ['prenom', 'nom', 'telephone'],
      });
      const phoneMap = new Map<string, string>();
      for (const p of participants) {
        const key = `${p.prenom}:${p.nom}`;
        if (!phoneMap.has(key) && p.telephone) phoneMap.set(key, p.telephone);
      }
      for (const r of rows as any[]) {
        if (!r.telephone && (r.prenom || r.nom)) {
          r.telephone = phoneMap.get(`${r.prenom}:${r.nom}`) || null;
        }
      }
    }

    // Déduplique : une seule entrée par (participantId|telephone + ficheTitle)
    const seen = new Set<string>();
    return rows.filter((r: any) => {
      const key = `${r.participantId || r.telephone || r.prenom}:${r.ficheTitle}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async generateQuestions(totalQ = 80, lang: 'FR' | 'AR' = 'FR', target = 'INFIRMIER'): Promise<string[]> {
    // Sessions précédentes du plus ancien au plus récent (même target)
    const previousSessions = await db(this.prisma).examenBlanc.findMany({
      where: { target, kind: 'EXAMEN_BLANC' },
      orderBy: { createdAt: 'asc' },
      select: { questionIdsFr: true, questionIdsAr: true },
    });

    const usedAge = new Map<string, number>();
    previousSessions.forEach((s: any, idx: number) => {
      const ids: string[] = lang === 'FR' ? s.questionIdsFr : s.questionIdsAr;
      ids.forEach(id => usedAge.set(id, idx));
    });

    const freshness = (id: string): number => usedAge.has(id) ? usedAge.get(id)! : Infinity;
    const byFreshness = (a: string, b: string) => {
      const fa = freshness(a), fb = freshness(b);
      if (fa === fb) return Math.random() - 0.5;
      if (fa === Infinity) return -1;
      if (fb === Infinity) return 1;
      return fa - fb;
    };

    const allSubThemes = await this.prisma.subTheme.findMany({
      where: { theme: { language: lang, target } },
      include: {
        theme: { select: { name: true } },
        questions: {
          where: { isActive: true, explanation: { not: '' } },
          select: { id: true },
        },
      },
    });

    const available = allSubThemes.filter((st: any) => st.questions.length > 0);

    // Pour SAGE_FEMME : nouvelle distribution détaillée par sous-thème (juillet 2026)
    if (target === 'SAGE_FEMME') {
      const bySubThemeId = (id: string, n: number): string[] => {
        const st = available.find((s: any) => s.id === id);
        if (!st) return [];
        return st.questions.map((q: any) => q.id).sort(byFreshness).slice(0, n);
      };

      let sfSelected: string[];

      if (lang === 'AR') {
        // 3 catégories sans contenu arabe (infection néonatale, PTME, AELB) →
        // 5 slots redistribués sur Hémorragie/Accouchement/Hypertension (catégories à forte réserve)
        const FIXED_IDS_AR = [
          'cmplyag0r00bdil5agrbj7yhp', // fer — indications de supplémentation
          'cmplyaefi00anil5acw5x8l0m', // acide folique (vitamine B9)
          'cmplyafaa00b1il5a1osuzfqx', // vitamine D
          'cmqbp9rk2006wa9wihnbzv1a7', // corticothérapie anténatale — protocoles/molécules
          'cmqbp9oy7005oa9wig60p2vms', // épreuve utérine — signes rupture "violente"
          'cmqbp9ops005ka9wifkkn0hjb', // épreuve utérine — mesures de surveillance
          'cmqbp9o8l005ca9wiqrgfqf35', // épreuve utérine — indications césarienne itérative
          'cmqbp9inz002qa9wi63ucj0fx', // grossesse gémellaire — MCMA
          'cmqbp9jht0034a9wieeev4pl3', // grossesse gémellaire — délai d'expectative J1/J2
          'cmqbp9jdm0032a9wiwdk7mv4k', // grossesse gémellaire — accouchement J1
        ];
        sfSelected = [
          ...FIXED_IDS_AR,
          ...bySubThemeId('cmqc5t2zq0002dd0tczmgx3rv', 2),  // soins néonataux et réanimation
          ...bySubThemeId('cmply9obr0002il5a021cgng9', 3),  // datation et consultations
          ...bySubThemeId('cmply9r570014il5ag8t13atm', 1),  // modifications physiologiques
          ...bySubThemeId('cmply9sau001kil5abd764qtb', 1),  // suivi biologique et dépistages
          ...bySubThemeId('cmplyaoio00f5il5axxybok7h', 8),  // hémorragie et grossesse (6+2 redistribué)
          ...bySubThemeId('cmplyat7y00h7il5a6o3vvdwp', 5),  // hypertension et grossesse (4+1 redistribué)
          ...bySubThemeId('cmpx4ab3m0001135ipgd7mcki', 9),  // accouchement (7+2 redistribué)
          ...bySubThemeId('cmqbp9cxt000ca9wivl2nbsag', 2),  // stagnation du travail
          ...bySubThemeId('cmqbp9da7000ia9wimql2lius', 2),  // tocolyse et MAP
          ...bySubThemeId('cmqbp9cga0004a9wil47vwklt', 1),  // cordon ombilical
          ...bySubThemeId('cmqbp9con0008a9widd0k98d6', 2),  // déclenchement du travail
          ...bySubThemeId('cmqbp9drt000qa9widhq2dv9y', 1),  // liquide amniotique
          ...bySubThemeId('cmqbp9dvx000sa9wiours0z6d', 1),  // placenta
          ...bySubThemeId('cmplyb15e00kjil5acrm48p2z', 1),  // rythme cardiaque fœtal (RCF)
          ...bySubThemeId('cmplyabbr009gil5a4be91fpl', 2),  // leucorrhées
          ...bySubThemeId('cmplya8y3008gil5asnnbxrz1', 2),  // IST
          ...bySubThemeId('cmply9z04004ail5amz5qhpbd', 4),  // contraception
          ...bySubThemeId('cmqbp9e4a000wa9wiqd7kczwb', 3),  // prévention cancer du col
        ];
      } else {
        const FIXED_IDS_FR = [
          'cmplye0ml00xtil5a4d292n3g', // fer — indications de supplémentation
          'cmplydz1g00x3il5at0ntkm6u', // acide folique (vitamine B9)
          'cmplydzw900xhil5arer30nkw', // vitamine D
          'cmqcdpaoc0003pf18mmxlz4rm', // corticothérapie anténatale — protocoles/molécules
          'cmqcdlt71000d101e90e9dw5u', // épreuve utérine — signes rupture "violente"
          'cmqcdlt2i0009101ee1ngpqe1', // épreuve utérine — mesures de surveillance
          'cmqcdlsp40001101eridf312l', // épreuve utérine — indications césarienne itérative
          'cmqbmrzhz002kufl4g4d8q4j4', // grossesse gémellaire — MCMA
          'cmqbms0ba002yufl4ygteycqk', // grossesse gémellaire — délai d'expectative J1/J2
          'cmqbms074002wufl47njot4dq', // grossesse gémellaire — accouchement J1
        ];
        sfSelected = [
          ...FIXED_IDS_FR,
          ...bySubThemeId('cmqx6bdmh0002jrthlstec7ex', 2),  // infections néonatales bactériennes
          ...bySubThemeId('cmqc5okxz000211ggmnk9ery9', 2),  // soins néonataux et réanimation
          ...bySubThemeId('cmqxn7i0x0001ib97v0ha9uyt', 2),  // PTME du VIH et hépatite B
          ...bySubThemeId('cmqx6cgqd0002lym8j9efdoed', 1),  // accidents d'exposition aux liquides biologiques (AELB)
          ...bySubThemeId('cmpmsh80h000111lkg6u8gqfy', 3),  // datation et consultations
          ...bySubThemeId('cmpmsh8he000l11lku3cnrzqz', 1),  // modifications physiologiques
          ...bySubThemeId('cmpmsh8v3000u11lkmlk4v0c6', 1),  // suivi biologique et dépistages
          ...bySubThemeId('cmplye9ez011nil5azift9rib', 6),  // hémorragie et grossesse
          ...bySubThemeId('cmplyeecx013til5az0h3igpa', 4),  // hypertension et grossesse
          ...bySubThemeId('cmplye12400y1il5ajyk9lvu4', 7),  // accouchement
          ...bySubThemeId('cmqbmrunu000cufl44zr46axv', 2),  // stagnation du travail
          ...bySubThemeId('cmqbmruwe000gufl4ugx7b08l', 2),  // tocolyse et MAP
          ...bySubThemeId('cmqbmru790004ufl4hfbs7h9d', 1),  // cordon ombilical
          ...bySubThemeId('cmqbmrufk0008ufl4r7olgnw1', 2),  // déclenchement du travail
          ...bySubThemeId('cmqbmrv4m000kufl42t28xvll', 1),  // liquide amniotique
          ...bySubThemeId('cmqbmrv8r000mufl4ihbldj4e', 1),  // placenta
          ...bySubThemeId('cmplyema60175il5axe7lysue', 1),  // rythme cardiaque fœtal (RCF)
          ...bySubThemeId('cmplydvzx00vwil5az3ujwtrk', 2),  // leucorrhées
          ...bySubThemeId('cmplydtmc00uwil5a6tjpbkzh', 2),  // IST
          ...bySubThemeId('cmplydjop00qqil5azuh6jgmi', 4),  // contraception
          ...bySubThemeId('cmqbmrvh3000qufl4calhoz0z', 3),  // prévention cancer du col
        ];
      }

      // Dédoublonner
      const seen = new Set<string>();
      const deduped = sfSelected.filter(id => { if (seen.has(id)) return false; seen.add(id); return true; });

      return deduped.sort(() => Math.random() - 0.5).slice(0, totalQ);
    }

    // BIOLOGISTE : questions fixes + sous-thèmes ciblés
    if (target === 'BIOLOGISTE') {
      // Quotas fixes par sous-thème — total = 60 questions
      const BIO_QUOTAS: Record<string, number> = {
        // Hématologie — 9Q
        'QUALIFICATION BIOLOGIQUE DU DON':                                    5,
        'HÉMOSTASE ET COAGULATION':                                           4,
        // Biochimie — 10Q (1Q par sous-thème)
        'ANALYSES QUALITATIVES DES URINES':                                   1,
        'BILAN HÉPATIQUE ET BILIRUBINE':                                      1,
        'BILAN LIPIDIQUE (CHOLESTÉROL ET TRIGLYCÉRIDES)':                     1,
        'CALCULS ET UNITÉS (SYSTÈME INTERNATIONAL)':                          1,
        'ENZYMOLOGIE CLINIQUE':                                               1,
        'FONCTION RÉNALE (URÉE, CRÉATININE, ACIDE URIQUE)':                  1,
        'GÉNÉRALITÉS ET CONDITIONS DE PRÉLÈVEMENT':                           1,
        'MÉTABOLISME DES GLUCIDES (GLUCOSE)':                                 1,
        'PROTÉINES ET ALBUMINE':                                              1,
        'ÉLECTROLYTES ET ÉLÉMENTS MINÉRAUX':                                  1,
        // Immunologie / Sérologie — 2Q
        'GROUPES SANGUINS ET TRANSFUSION (SÉROLOGIE ÉRYTHROCYTAIRE)':        1,
        'TESTS SÉROLOGIQUES (AGGLUTINATION ET PRÉCIPITATION)':                1,
        // Bactériologie — 10Q
        'HÉMOCULTURE ET SÉROLOGIE':                                           3,
        'EXAMEN CYTO-BACTÉRIOLOGIQUE DES URINES (ECBU) ET DU LCR':          4,
        'COPROCULTURE ET PATHOGÈNES ÉPIDÉMIQUES':                             3,
        // Parasitologie — 8Q
        'GÉNÉRALITÉS':                                                        4,
        'PARASITES DU SANG, DE LA PEAU ET DES URINES':                       4,
        // Procédures générales — 3Q
        'MESURE ET DISTRIBUTION DES LIQUIDES':                                1,
        'CENTRIFUGATION':                                                     1,
        'UTILISATION DU MICROSCOPE':                                          1,
        // Biologie moléculaire — 7Q
        'STRUCTURES ET PROPRIÉTÉS DES ACIDES NUCLÉIQUES':                    2,
        'LA RÉPLICATION DE L\'ADN':                                           2,
        'TRANSCRIPTION':                                                      1,
        'MATURATION DES ARN':                                                 1,
        'LA TRADUCTION':                                                      1,
        // Techniques de biologie moléculaire — 8Q
        'ÉLECTROPHORÈSE':                                                     2,
        'PCR':                                                                3,
        'EXTRACTION ET PURIFICATION DES ACIDES NUCLÉIQUES':                  3,
        // Virologie — 3Q
        'TECHNIQUES DE DÉTECTION DIRECTE ET MOLÉCULAIRE':                    3,
      };
      const bioAvailable = available.filter((st: any) => BIO_QUOTAS[st.name.toUpperCase()] !== undefined);
      const selected: string[] = [];
      for (const st of bioAvailable) {
        const nameUp = (st as any).name.toUpperCase();
        const quota = BIO_QUOTAS[nameUp];
        const allIds: string[] = (st as any).questions.map((q: any) => q.id);
        const poolIds = allIds.sort(byFreshness);
        selected.push(...poolIds.slice(0, quota));
      }
      return selected.sort(() => Math.random() - 0.5).slice(0, totalQ);
    }

    // INFIRMIER : quotas fixes par sous-thème
    if (target === 'INFIRMIER') {
      const pick = (matcher: (subName: string, themeName: string) => boolean, n: number): string[] => {
        const pool: string[] = [];
        for (const st of available) {
          const s = st.name.toLowerCase();
          const t = ((st as any).theme?.name ?? '').toLowerCase();
          if (matcher(s, t)) pool.push(...(st as any).questions.map((q: any) => q.id));
        }
        pool.sort(byFreshness);
        return pool.slice(0, n);
      };

      const infSelectedOld = lang === 'AR' ? [
        // CAS CLINIQUE AR (حالة سريرية) — 26 Q
        ...pick((_s, t) => t.includes('حالة سريرية'), 26),
        // Diphtérie AR (الدفتيريا) — 2 Q
        ...pick((s) => s.includes('الدفتيريا'), 2),
        // Paludisme AR (الملاريا) — 2 Q
        ...pick((s) => s.includes('الملاريا'), 2),
        // IST / VIH / Syphilis AR (الأمراض المنقولة جنسياً) — 3 Q
        ...pick((s) => s.includes('المنقولة جنسياً') || s.includes('المنقولة جنسيا'), 3),
        // Sonde urinaire AR (قسطرة المسالك البولية) — 3 Q
        ...pick((s) => s.includes('قسطرة المسالك البولية'), 3),
        // Diabète AR (السكري) — 2 Q (pas l'insuline)
        ...pick((s) => /^السكري/.test(s), 2),
        // Fracture AR (الكسور) — 1 Q
        ...pick((s) => s.includes('الكسور'), 1),
        // Transfusion AR (نقل الدم) — 3 Q
        ...pick((s) => s.includes('نقل الدم'), 3),
        // Tuberculose AR (السل) — 2 Q
        ...pick((s) => s.includes('السل'), 2),
        // Pharmacologie AR (الدوائية والعلاج) — 4 Q
        ...pick((_s, t) => t.includes('الدوائية'), 4),
        // Pédiatrie AR (طب الأطفال) — 2 Q
        ...pick((_s, t) => t.includes('طب الأطفال'), 2),
        // Sémiologie digestif AR (سيميولوجيا الجهاز الهضمي) — 3 Q
        ...pick((s) => s.includes('سيميولوجيا الجهاز الهضمي'), 3),
        // Sonde nasogastrique AR (الأنابيب الأنفية) — 2 Q
        ...pick((s) => s.includes('الأنابيب الأنفية'), 2),
        // HTA AR (ارتفاع ضغط الدم — cardiologie uniquement) — 2 Q
        ...pick((s, t) => t.includes('طب القلب') && s.includes('ارتفاع ضغط الدم'), 2),
        // Infection des parties molles AR (عدوى الأنسجة الرخوة) — 3 Q
        ...pick((s) => s.includes('عدوى الأنسجة الرخوة'), 3),
      ] : [
        // CAS CLINIQUE FR — 26 Q
        ...pick((_s, t) => t === 'cas clinique', 26),
        // Diphtérie FR — 2 Q
        ...pick((s) => /diphterie/i.test(s), 2),
        // Paludisme FR — 2 Q
        ...pick((s) => /paludisme/i.test(s), 2),
        // IST / VIH / Syphilis FR (infections sexuellement transmissibles) — 3 Q
        ...pick((s) => /infections?.+sexuellement|transmissibles/i.test(s), 3),
        // Sonde urinaire FR — 3 Q
        ...pick((s) => /sondes?.+urinaires?/i.test(s), 3),
        // Diabète FR — 2 Q
        ...pick((s) => /^diabete/i.test(s), 2),
        // Fracture FR — 1 Q
        ...pick((s) => /^fracture/i.test(s), 1),
        // Transfusion FR — 3 Q
        ...pick((s) => /^transfusion/i.test(s), 3),
        // Tuberculose FR — 2 Q
        ...pick((s) => /tuberculose/i.test(s), 2),
        // Pharmacologie FR — 3 Q
        ...pick((_s, t) => /pharmacologie/i.test(t), 3),
        // Pédiatrie FR — 2 Q
        ...pick((_s, t) => /p[ée]diatrie/i.test(t), 2),
        // Sémiologie de l'appareil digestif FR — 3 Q
        ...pick((s, t) => /semiologie/i.test(t) && /digestif/i.test(s), 3),
        // Sonde nasogastrique FR — 2 Q
        ...pick((s) => /nasogastrique/i.test(s), 2),
        // HTA FR (urgence hypertensive) — 2 Q
        ...pick((s) => /hta|urgence hypertensive/i.test(s), 2),
        // Oxygénothérapie FR — 2 Q
        ...pick((s) => /oxygenoth/i.test(s), 2),
        // Infection des parties molles FR — 2 Q
        ...pick((s) => /parties molles/i.test(s), 2),
      ];

      void infSelectedOld; // conservé pour référence, plus utilisé (remplacé par la distribution détaillée ci-dessous)

      const bySubThemeId = (id: string, n: number, exclude: Set<string>): string[] => {
        const st = available.find((s: any) => s.id === id);
        if (!st) return [];
        const ids = (st as any).questions.map((q: any) => q.id).filter((qId: string) => !exclude.has(qId));
        return ids.sort(byFreshness).slice(0, n);
      };

      if (lang === 'AR') {
        // AR — nouvelle distribution détaillée (juillet 2026), équivalents arabes trouvés un par un.
        // Seule "HTA — médicament couramment utilisé" reste sans équivalent arabe → redistribué sur
        // injection IM / transfusion. Le pool "sondes urinaires AR" manque d'explications (1 seule
        // question utilisable sur 20) → quota réduit à 1 et compensé ailleurs.
        const FIXED_IDS_INF_AR = [
          'b86d2178-a7d8-42da-93f2-2b9538f92298', // SCA — définition (mal classée sous PTME dans la base)
          '5d9df726-9a7e-4e45-a7b3-c4feb123f676', // SCA — signes cliniques (idem)
          '8ad94f35-930d-4260-b338-c7bbaca14618', // SCA — biomarqueurs (idem)
          'cmplya3ip0064il5a98605prf', // gynécologie — douleur pelvienne (réutilisé depuis SAGE_FEMME)
          'cmply9qyl0010il5a74rr4nm0', // grossesse normale — examen pour confirmer (réutilisé depuis SAGE_FEMME)
          'cmplya9fi008kil5aqltzsht4', // IST — diagnostic et traitement syphilis (réutilisé depuis SAGE_FEMME)
          'cmozyzz1h006p7acupbmvm1jh', // anatomie digestif — douleur fosse iliaque
          'cmozyzyx8006l7acug2h6z018', // anatomie digestif — parties du côlon
          'cmozz00fj007z7acu09852f0s', // anatomie cardiovasculaire — aorte
          'cmozz01yd009f7acudgqok5cd', // anatomie urinaire — vessie réservoir musculeux
          'cmozz02sb00a57acuba3lrw6u', // anatomie SNC — moelle épinière
          'cmozz04od00bw7acuogq0gfb0', // HTA — définition/critères
          'cmozz04wt00c47acuoloyg61p', // insuffisance cardiaque — signes fonctionnels
          'cmozz05yy00d37acuoux19vha', // diabète — mesures hygiéno-diététiques
          'cmozz05sl00cx7acul7boj6zk', // diabète — critère diagnostique
          'cmozyzttf00207acue510m31n', // diphtérie — signes cliniques
          'cmozyztr9001y7acu8lfloq43', // diphtérie — voies de transmission
          'cmozyzu1v00287acu7gifep1e', // diphtérie — traitement obligatoire
          'cmozyzxg100587acus0oc9o7p', // fièvre hémorragique — précautions contact
          'cmozyzxds00567acubvza0t00', // fièvre hémorragique — signes vallée du Rift
          'cmozyzwyy004s7acub31stxhy', // rage — animal mordeur
          'cmozyztiq001q7acupazvd27z', // toxoplasmose
          'cmozyzrvr000c7acuranzi0fs', // tuberculose — prélèvements respiratoires
          'cmozyzrta000a7acugruih304', // tuberculose — signes généraux
          'cmozyzrk300047acud6gmkorg', // tuberculose — localisation la plus fréquente
          'cmozyzsk2000u7acukyg3tz0o', // diarrhée aiguë — signes alarmants
          'cmozyzteh001m7acul1r4auih', // méningites — signes nourrisson
          'cmozyzt3e001c7acuj44cjs39', // méningites — première démarche suspicion
          'cmozyzt5i001e7acuycjvlyel', // méningites — posologie Ceftriaxone
          'cmozyzvfl003g7acuw5rw83jg', // vaccination — voie d'administration
          'cmozyzvdh003e7acujyg4uns2', // vaccination — contre-indications
          'cmozyzv7200387acue37hfo5l', // vaccination — étudiant infirmier
          'cmozyzx38004w7acup1ha3kbf', // schistosomiase
          'cmozyzw5900427acufjd9qp32', // paludisme — diagnostic
          'cmozyzwgi004c7acukzo5hmui', // paludisme — prophylaxie
          'cmozyzwe8004a7acuzikfmmiv', // paludisme — traitement palu grave
          'cmozyzw7f00447acuyzpac4cb', // paludisme — signes indiquant palu grave
          'cmozyzw9q00467acu6xy1xrm6', // paludisme — signes de gravité
          'cmozyzumf002q7acuczzoo1pb', // tétanos — mesures en cas de blessure
          'cmozz0bc400hw7acu7nuy29bn', // infection parties molles — germe le plus fréquent
          'cmozz0b5p00hq7acu8qqydzfy', // infection parties molles — définition panaris
          'cmozz0bmu00i67acud8959864', // brûlures — aspect 2e degré
          'cmozz0bkq00i47acuob7ns1wr', // brûlures — règle estimation surface
        ];
        const fixedSetInfAr = new Set(FIXED_IDS_INF_AR);

        const infSelectedAr = [
          ...FIXED_IDS_INF_AR,
          ...bySubThemeId('cmozyzy9n005z7acu5tx3lj45', 1, fixedSetInfAr), // anatomie digestif — complément
          ...bySubThemeId('cmozyzx5b004y7acu98rooaxj', 1, fixedSetInfAr), // fièvre hémorragique — complément
          ...bySubThemeId('cmozz0r0y00w97acuagvl804u', 1, fixedSetInfAr), // sondes urinaires (pool utilisable trop faible : 1 au lieu de 2)
          ...bySubThemeId('cmozz0i6600o57acubt1hoz2u', 3, fixedSetInfAr), // injection intramusculaire (2+1 redistribué)
          ...bySubThemeId('cmozz0lri00rf7acu522qt0rw', 2, fixedSetInfAr), // ponction lombaire
          ...bySubThemeId('cmozz0x14011v7acu3qrrtoxg', 3, fixedSetInfAr), // transfusion (2+1 redistribué : HTA-médicament sans équivalent AR)
          ...bySubThemeId('cmozz08fy00fa7acuof7h3kgy', 4, fixedSetInfAr), // hépatite aiguë (gastrologie) — complète à 60
          ...bySubThemeId('cmozyzxoh005g7acuzku5mclr', 2, fixedSetInfAr), // hépatites virales (maladies infectieuses) — pool gastrologie AR insuffisant (4 max)
        ];

        const seenAr = new Set<string>();
        const dedupedAr = infSelectedAr.filter(id => { if (seenAr.has(id)) return false; seenAr.add(id); return true; });
        return dedupedAr.sort(() => Math.random() - 0.5).slice(0, totalQ);
      }

      // FR — nouvelle distribution détaillée (juillet 2026) : questions précises + quotas par sous-thème
      const FIXED_IDS_INF = [
        'cmosu1mjv00dp111c0x41cazp',
        'cmosu1mik00dl111cwbdym02b',
        'cmosu1m7500cu111cev67xfug',
        'cmosu1mvl00em111ciau47b0p',
        'cmosu1ku5009g111cfruk3si0',
        '1e3cd41d-9660-444b-b8e3-38f66e3f9d28',
        'bf2b87aa-fe69-4a0a-b2bd-0ab43e20b244',
        'd60bddde-28f6-4374-866a-1e25fdef940e',
        'cmorfswzv018kg2gvtwt1do1y',
        'cmorfsx1w018qg2gvrnbklhke',
        'cmorfswx3018eg2gv2534bhb6',
        'cmorfsxhi019tg2gvtbxfbosu',
        'cmorfsxfe019ng2gvyhv6gv8c',
        'cmqy9197f003ptff2w0hlk4qs',
        'cmqy90k5r000xtff2pcg2vnhl',
        'cmorfsw270166g2gvwjmz6rdw',
        'cmorfsw1j0164g2gvv4rtqbij',
        'cmorfsw4v016eg2gv7rl6dof4',
        'cmorfswag016sg2gv39tcmrlx',
        'cmorfsw9s016qg2gv8bede5sp',
        'cmorfsvam0146g2gv3qpksu6o',
        'cmosu1pjw00lp111c8ntnw1xr',
        'cmorfswtw0187g2gvhsbocgnc',
        'cmorfswt80185g2gvsuhniz2i',
        'cmorfswr9017zg2gv07vuylfw',
        'cmorfswnc017qg2gv47n2s734',
        'cmorfswil017eg2gvllvo2tzh',
        'cmorfsvsf015ig2gv4aine4b2',
        'cmorfsvp60158g2gv2cjemsbw',
        'cmorfsvpt015ag2gvuqexzoaa',
        'cmosu1nei00g3111cjjmoqv89',
        'cmosu1nd600fz111cl7o4xnc2',
        'cmosu1nir00gf111cvhf17407',
        'cmosu1pfu00lh111c0ske6a5o',
        'cmorfsvgc014kg2gv3g4oo9o9',
        'cmorfsvjq014ug2gv76h7tjbb',
        'cmorfsvj1014sg2gv98syzmjw',
        'cmorfsvho014og2gv87et4e8w',
        'cmorfsvh1014mg2gvb5rsovzf',
        'cmorfsvyq015yg2gvz7afn6rt',
        'cmosu1o6f00i8111cp651f6qn',
        'cmosu1o3t00i0111co06jqchj',
        'cmosu1nun00hc111cdtfwkyb1',
        'cmosu1ntw00ha111c60k0bryb',
      ];
      const fixedSetInf = new Set(FIXED_IDS_INF);

      const infSelected = [
        ...FIXED_IDS_INF,
        ...bySubThemeId('cmosu1m9400cz111c9dyl5z9t', 1, fixedSetInf),
        ...bySubThemeId('cmorfsw5v016ig2gvhs6kwt41', 1, fixedSetInf),
        ...bySubThemeId('cmosu1k2w007j111cvukmwqnu', 2, fixedSetInf),
        ...bySubThemeId('cmorfszm601eyg2gvhi5h3b8e', 2, fixedSetInf),
        ...bySubThemeId('cmosu1kiz008q111c1au8ykie', 2, fixedSetInf),
        ...bySubThemeId('cmorft0ff01h2g2gvg8qbf8fs', 2, fixedSetInf),
        ...bySubThemeId('cmosu1ory00jt111cn4m4g8yw', 6, fixedSetInf), // hépatites virales (gastrologie) — complète à 60
      ];

      const seen = new Set<string>();
      const deduped = infSelected.filter(id => { if (seen.has(id)) return false; seen.add(id); return true; });
      return deduped.sort(() => Math.random() - 0.5).slice(0, totalQ);
    }

    // Fallback générique : 1 question par sous-thème + pool
    const selected: string[] = [];
    const pool: string[] = [];
    for (const st of available) {
      const sorted = [...(st as any).questions.map((q: any) => q.id)].sort(byFreshness);
      selected.push(sorted[0]);
      if (sorted.length > 1) pool.push(...sorted.slice(1));
    }
    const needed = totalQ - selected.length;
    if (needed > 0 && pool.length > 0) {
      pool.sort(byFreshness);
      selected.push(...pool.slice(0, Math.min(needed, pool.length)));
    }
    return selected.sort(() => Math.random() - 0.5).slice(0, totalQ);
  }

  // Examen blanc INFIRMIER — quotas fixes par catégorie
  // 45 Cas Clinique + 5 Sémiologie + 2 Transfusion + 3 Anatomie + 5 Pharmacologie = 60 QCM
  async generateInfirmierQuotaQuestions(totalQ = 60, lang: 'FR' | 'AR' = 'FR'): Promise<string[]> {
    const target = 'INFIRMIER';
    const previousSessions = await db(this.prisma).examenBlanc.findMany({
      where: { target, kind: 'EXAMEN_BLANC' },
      orderBy: { createdAt: 'asc' },
      select: { questionIdsFr: true, questionIdsAr: true },
    });
    const usedAge = new Map<string, number>();
    previousSessions.forEach((s: any, idx: number) => {
      const ids: string[] = lang === 'FR' ? s.questionIdsFr : s.questionIdsAr;
      ids.forEach(id => usedAge.set(id, idx));
    });
    const freshness = (id: string): number => usedAge.has(id) ? usedAge.get(id)! : Infinity;
    const byFreshness = (a: string, b: string) => {
      const fa = freshness(a), fb = freshness(b);
      if (fa === fb) return Math.random() - 0.5;
      if (fa === Infinity) return -1;
      if (fb === Infinity) return 1;
      return fa - fb;
    };

    const allSubThemes = await this.prisma.subTheme.findMany({
      where: { theme: { language: lang, target } },
      include: {
        theme: { select: { name: true } },
        questions: {
          where: { isActive: true, explanation: { not: '' } },
          select: { id: true },
        },
      },
    });
    const available = allSubThemes.filter((st: any) => st.questions.length > 0);

    const pick = (matcher: (subName: string, themeName: string) => boolean, n: number): string[] => {
      const pool: string[] = [];
      for (const st of available) {
        const s = st.name.toLowerCase();
        const t = (st.theme?.name ?? '').toLowerCase();
        if (matcher(s, t)) pool.push(...st.questions.map((q: any) => q.id));
      }
      pool.sort(byFreshness);
      return pool.slice(0, n);
    };

    let selected: string[];

    if (lang === 'AR') {
      selected = [
        ...pick((_s, t) => t === 'حالة سريرية', 45),
        ...pick((_s, t) => t === 'السيميولوجيا', 5),
        ...pick((s) => s.includes('نقل الدم'), 2),
        ...pick((_s, t) => t.includes('التشريح'), 3),
        ...pick((_s, t) => t === 'الدوائية والعلاج', 5),
      ];
    } else {
      selected = [
        ...pick((_s, t) => t === 'cas clinique', 45),
        ...pick((_s, t) => t === 'semiologie', 5),
        ...pick((s) => s === 'transfusion', 2),
        ...pick((_s, t) => t === 'anatomie et physiologie', 3),
        ...pick((_s, t) => t === 'pharmacologie', 5),
      ];
    }

    const seen = new Set<string>();
    const deduped = selected.filter(id => { if (seen.has(id)) return false; seen.add(id); return true; });
    return deduped.sort(() => Math.random() - 0.5).slice(0, totalQ);
  }

  // Examen blanc SAGE_FEMME — programme complémentaire
  // 30 CAS CLINIQUE + 5 RÉANIMATION NOUVEAU NÉ + 3 PRÉVENTION CANCER COL + 22 DÉCLENCHEMENT/TOCOLYSE/GROSSESSE GÉMELLAIRE/LIQUIDE AMNIOTIQUE/MANŒUVRES
  async generateComplementQuestions(totalQ = 60, lang: 'FR' | 'AR' = 'FR'): Promise<string[]> {
    const target = 'SAGE_FEMME';
    const previousSessions = await db(this.prisma).examenBlanc.findMany({
      where: { target, kind: 'EXAMEN_BLANC' },
      orderBy: { createdAt: 'asc' },
      select: { questionIdsFr: true, questionIdsAr: true },
    });
    const usedAge = new Map<string, number>();
    previousSessions.forEach((s: any, idx: number) => {
      const ids: string[] = lang === 'FR' ? s.questionIdsFr : s.questionIdsAr;
      ids.forEach(id => usedAge.set(id, idx));
    });
    const freshness = (id: string): number => usedAge.has(id) ? usedAge.get(id)! : Infinity;
    const byFreshness = (a: string, b: string) => {
      const fa = freshness(a), fb = freshness(b);
      if (fa === fb) return Math.random() - 0.5;
      if (fa === Infinity) return -1;
      if (fb === Infinity) return 1;
      return fa - fb;
    };

    const allSubThemes = await this.prisma.subTheme.findMany({
      where: { theme: { target, language: lang } },
      include: {
        theme: { select: { name: true } },
        questions: {
          where: { isActive: true, explanation: { not: '' } },
          select: { id: true },
        },
      },
    });
    const available = allSubThemes.filter((st: any) => st.questions.length > 0);

    const pick = (matcher: (subName: string, themeName: string) => boolean, n: number): string[] => {
      const pool: string[] = [];
      for (const st of available) {
        const s = st.name.toLowerCase();
        const t = (st.theme?.name ?? '').toLowerCase();
        if (matcher(s, t)) pool.push(...st.questions.map((q: any) => q.id));
      }
      pool.sort(byFreshness);
      return pool.slice(0, n);
    };

    let selected: string[];

    if (lang === 'AR') {
      selected = [
        // 30 CAS CLINIQUE AR — tous sous-thèmes de حالة سريرية
        ...pick((_s, t) => t === 'حالة سريرية', 30),
        // 5 RÉANIMATION — رعاية حديثي الولادة والإنعاش
        ...pick((s) => s.includes('رعاية حديثي الولادة'), 5),
        // 3 PRÉVENTION CANCER COL — سرطان عنق الرحم
        ...pick((s) => s.includes('سرطان'), 3),
        // 22 MIXED — تحفيز/تثبيط/مستويات/مخاض تجريبي/حمل متعدد/سائل أمنيوسي/مناورات
        ...pick((s) => /تحفيز المخاض|المخاض التجريبي|تثبيط المخاض|مستويات الخداج|الحمل المتعدد|السائل الأمنيوسي|المناورات في طب التوليد/.test(s), 22),
      ];
    } else {
      selected = [
        // 30 CAS CLINIQUE (tous sous-thèmes sauf Infections/Manœuvres qui vont dans le groupe 22)
        ...pick((s, t) => t === 'cas clinique' && !/d[ée]clenchement|tocolyse|man[oœ]uvre|infection/i.test(s), 30),
        // 5 RÉANIMATION DU NOUVEAU NÉ
        ...pick((s) => /soins.?n[ée]onataux|r[ée]animation/i.test(s), 5),
        // 3 PRÉVENTION CANCER DU COL
        ...pick((s) => /pr[ée]vention.*cancer|cancer.*col/i.test(s), 3),
        // 22 DÉCLENCHEMENT / ÉPREUVE UTÉRINE / TOCOLYSE / GROSSESSE GÉMELLAIRE / LIQUIDE AMNIOTIQUE / MANŒUVRES
        ...pick((s) => /d[ée]clenchement|[ée]preuve.?ut[ée]rine|tocolyse|grossesse.?g[ée]mellaire|liquide.?amniotique|man[oœ]uvre/i.test(s), 22),
      ];
    }

    const seen = new Set<string>();
    const deduped = selected.filter(id => { if (seen.has(id)) return false; seen.add(id); return true; });
    return deduped.sort(() => Math.random() - 0.5).slice(0, totalQ);
  }

  async generateSmartQuestions(
    totalQ: number,
    lang: 'FR' | 'AR',
    target: string,
    criteria: 'best' | 'worst',
    fromLastN: number,
  ): Promise<string[]> {
    // Build score map from last N sessions
    const scoreMap = new Map<string, number>();
    const lastSessions = await db(this.prisma).examenBlanc.findMany({
      where: { target, kind: 'EXAMEN_BLANC' },
      orderBy: { createdAt: 'desc' },
      take: fromLastN,
      select: { id: true },
    });

    if (lastSessions.length > 0) {
      const sessionIds = lastSessions.map((s: any) => s.id);
      const participants = await db(this.prisma).examenBlancParticipant.findMany({
        where: { examenBlancId: { in: sessionIds }, isCompleted: true, isTest: false, lang: lang.toLowerCase() },
        select: { id: true },
      });
      if (participants.length > 0) {
        const participantIds = participants.map((p: any) => p.id);
        const responses = await db(this.prisma).examenBlancReponse.findMany({
          where: { participantId: { in: participantIds } },
          select: { questionId: true, partialScore: true },
        });
        const acc = new Map<string, { sum: number; count: number }>();
        for (const r of responses) {
          if (!acc.has(r.questionId)) acc.set(r.questionId, { sum: 0, count: 0 });
          const e = acc.get(r.questionId)!;
          e.sum += r.partialScore;
          e.count++;
        }
        for (const [id, s] of acc) scoreMap.set(id, s.sum / s.count);
      }
    }

    // Sort by score: known questions ranked by criteria, unknowns ranked last
    const byScore = (a: string, b: string): number => {
      const hasA = scoreMap.has(a), hasB = scoreMap.has(b);
      if (!hasA && !hasB) return Math.random() - 0.5;
      if (!hasA) return 1;
      if (!hasB) return -1;
      return criteria === 'best'
        ? scoreMap.get(b)! - scoreMap.get(a)!
        : scoreMap.get(a)! - scoreMap.get(b)!;
    };

    const allSubThemes = await this.prisma.subTheme.findMany({
      where: { theme: { language: lang, target } },
      include: {
        theme: { select: { name: true } },
        questions: {
          where: { isActive: true, explanation: { not: '' } },
          select: { id: true },
        },
      },
    });
    const available = allSubThemes.filter((st: any) => st.questions.length > 0);

    // BIOLOGISTE smart : sous-thèmes ciblés, ordonnés par score (les plus faibles en priorité)
    if (target === 'BIOLOGISTE') {
      const BIO_SUBTHEMES = new Set([
        // Hématologie
        'QUALIFICATION BIOLOGIQUE DU DON',
        'HÉMOSTASE ET COAGULATION',
        // Biochimie
        'ANALYSES QUALITATIVES DES URINES',
        'BILAN HÉPATIQUE ET BILIRUBINE',
        'BILAN LIPIDIQUE (CHOLESTÉROL ET TRIGLYCÉRIDES)',
        'CALCULS ET UNITÉS (SYSTÈME INTERNATIONAL)',
        'ENZYMOLOGIE CLINIQUE',
        'FONCTION RÉNALE (URÉE, CRÉATININE, ACIDE URIQUE)',
        'GÉNÉRALITÉS ET CONDITIONS DE PRÉLÈVEMENT',
        'MÉTABOLISME DES GLUCIDES (GLUCOSE)',
        'PROTÉINES ET ALBUMINE',
        'ÉLECTROLYTES ET ÉLÉMENTS MINÉRAUX',
        // Immunologie / Sérologie
        'GROUPES SANGUINS ET TRANSFUSION (SÉROLOGIE ÉRYTHROCYTAIRE)',
        'TESTS SÉROLOGIQUES (AGGLUTINATION ET PRÉCIPITATION)',
        // Bactériologie
        'HÉMOCULTURE ET SÉROLOGIE',
        'EXAMEN CYTO-BACTÉRIOLOGIQUE DES URINES (ECBU) ET DU LCR',
        'COPROCULTURE ET PATHOGÈNES ÉPIDÉMIQUES',
        // Parasitologie
        'GÉNÉRALITÉS',
        'PARASITES DU SANG, DE LA PEAU ET DES URINES',
        // Procédures générales
        'MESURE ET DISTRIBUTION DES LIQUIDES',
        'CENTRIFUGATION',
        'UTILISATION DU MICROSCOPE',
        // Biologie moléculaire
        'STRUCTURES ET PROPRIÉTÉS DES ACIDES NUCLÉIQUES',
        "LA RÉPLICATION DE L'ADN",
        'TRANSCRIPTION',
        'MATURATION DES ARN',
        'LA TRADUCTION',
        // Techniques de biologie moléculaire
        'ÉLECTROPHORÈSE',
        'PCR',
        'EXTRACTION ET PURIFICATION DES ACIDES NUCLÉIQUES',
        // Virologie
        'TECHNIQUES DE DÉTECTION DIRECTE ET MOLÉCULAIRE',
      ]);
      const bioAvailable = available.filter((st: any) => BIO_SUBTHEMES.has(st.name.toUpperCase()));
      const selected: string[] = [];
      const pool: string[] = [];
      for (const st of bioAvailable) {
        const sorted = [...st.questions.map((q: any) => q.id)].sort(byScore);
        if (sorted.length > 0) selected.push(sorted[0]);
        if (sorted.length > 1) pool.push(...sorted.slice(1));
      }
      const needed = totalQ - selected.length;
      if (needed > 0 && pool.length > 0) {
        pool.sort(byScore);
        selected.push(...pool.slice(0, Math.min(needed, pool.length)));
      }
      return selected.sort(() => Math.random() - 0.5).slice(0, totalQ);
    }

    // INFIRMIER / SAGE_FEMME smart: 1 question per sub-theme (best/worst score), then fill pool
    const selected: string[] = [];
    const pool: string[] = [];
    for (const st of available) {
      const sorted = [...st.questions.map((q: any) => q.id)].sort(byScore);
      selected.push(sorted[0]);
      if (sorted.length > 1) pool.push(...sorted.slice(1));
    }
    const needed = totalQ - selected.length;
    if (needed > 0 && pool.length > 0) {
      pool.sort(byScore);
      selected.push(...pool.slice(0, Math.min(needed, pool.length)));
    }
    return selected.sort(() => Math.random() - 0.5).slice(0, totalQ);
  }

  async getSmartPreview(target: string, totalQ: number, criteria: 'best' | 'worst', fromLastN: number) {
    const lastSessions = await db(this.prisma).examenBlanc.findMany({
      where: { target, kind: 'EXAMEN_BLANC' },
      orderBy: { createdAt: 'desc' },
      take: fromLastN,
      select: { id: true, title: true, createdAt: true },
    });

    if (lastSessions.length === 0) return { sessionCount: 0, responseCount: 0, uniqueQuestions: 0, avgScore: 0, sessions: [] };

    const sessionIds = lastSessions.map((s: any) => s.id);

    const participants = await db(this.prisma).examenBlancParticipant.findMany({
      where: { examenBlancId: { in: sessionIds }, isCompleted: true, isTest: false },
      select: { id: true },
    });

    const participantIds = participants.map((p: any) => p.id);

    const responses = participantIds.length > 0
      ? await db(this.prisma).examenBlancReponse.findMany({
          where: { participantId: { in: participantIds } },
          select: { questionId: true, partialScore: true },
        })
      : [];

    const qMap = new Map<string, { sum: number; count: number }>();
    for (const r of responses) {
      if (!qMap.has(r.questionId)) qMap.set(r.questionId, { sum: 0, count: 0 });
      const e = qMap.get(r.questionId)!;
      e.sum += r.partialScore;
      e.count++;
    }

    const sorted = Array.from(qMap.entries())
      .map(([id, s]) => ({ id, avg: s.sum / s.count, count: s.count }))
      .sort((a, b) => criteria === 'best' ? b.avg - a.avg : a.avg - b.avg);

    const selected = sorted.slice(0, totalQ);
    const avgScore = selected.length > 0 ? selected.reduce((s, q) => s + q.avg, 0) / selected.length : 0;

    return {
      sessionCount: lastSessions.length,
      participantCount: participants.length,
      responseCount: responses.length,
      uniqueQuestions: qMap.size,
      selectedCount: selected.length,
      avgScore,
      sessions: lastSessions.map((s: any) => ({ id: s.id, title: s.title, createdAt: s.createdAt })),
    };
  }

  async createSession(dto: {
    title?: string; descriptionFr?: string; descriptionAr?: string;
    startsAt: string; endsAt: string; resultsAt?: string;
    totalQ?: number; durationMin?: number; target?: string;
    kind?: 'EXAMEN_BLANC' | 'CONCOURS';
    selectionMode?: 'auto' | 'smart' | 'complement' | 'infirmier-quota' | 'cas-clinique';
    smartCriteria?: 'best' | 'worst';
    smartFromLastN?: number;
  }) {
    const selectionMode = dto.selectionMode ?? 'auto';
    const totalQ = dto.totalQ ?? (selectionMode === 'infirmier-quota' ? 60 : 80);
    const target = selectionMode === 'complement' ? 'SAGE_FEMME' : selectionMode === 'infirmier-quota' ? 'INFIRMIER' : (dto.target?.toUpperCase() || 'INFIRMIER');
    const smartCriteria = dto.smartCriteria ?? 'best';
    const smartFromLastN = dto.smartFromLastN ?? 3;

    let questionIdsFr: string[];
    let questionIdsAr: string[];

    if (selectionMode === 'cas-clinique') {
      [questionIdsFr, questionIdsAr] = await Promise.all([
        this.generateCasCliniqueQuestions(totalQ, 'FR', target),
        this.generateCasCliniqueQuestions(totalQ, 'AR', target),
      ]);
    } else if (selectionMode === 'infirmier-quota') {
      // 45 Cas Clinique + 5 Sémiologie + 2 Transfusion + 3 Anatomie + 5 Pharmacologie = 60 QCM
      [questionIdsFr, questionIdsAr] = await Promise.all([
        this.generateInfirmierQuotaQuestions(totalQ, 'FR'),
        this.generateInfirmierQuotaQuestions(totalQ, 'AR'),
      ]);
    } else if (selectionMode === 'complement') {
      // Programme complémentaire SAGE_FEMME — target forcé SAGE_FEMME, FR + AR
      [questionIdsFr, questionIdsAr] = await Promise.all([
        this.generateComplementQuestions(totalQ, 'FR'),
        this.generateComplementQuestions(totalQ, 'AR'),
      ]);
    } else if (selectionMode === 'smart') {
      [questionIdsFr, questionIdsAr] = await Promise.all([
        this.generateSmartQuestions(totalQ, 'FR', target, smartCriteria, smartFromLastN),
        this.generateSmartQuestions(totalQ, 'AR', target, smartCriteria, smartFromLastN),
      ]);
    } else if (target === 'BIOLOGISTE') {
      // Biologiste : tout le contenu est en FR uniquement
      questionIdsFr = await this.generateQuestions(totalQ, 'FR', 'BIOLOGISTE');
      questionIdsAr = [...questionIdsFr];
    } else {
      [questionIdsFr, questionIdsAr] = await Promise.all([
        this.generateQuestions(totalQ, 'FR', target),
        this.generateQuestions(totalQ, 'AR', target),
      ]);
    }
    const endsAt = new Date(dto.endsAt);
    const resultsAt = dto.resultsAt ? new Date(dto.resultsAt) : new Date(endsAt.getTime() + 24 * 60 * 60 * 1000);

    return db(this.prisma).examenBlanc.create({
      data: {
        title: dto.title || 'Examen Blanc National',
        descriptionFr: dto.descriptionFr,
        descriptionAr: dto.descriptionAr,
        startsAt: new Date(dto.startsAt),
        endsAt,
        resultsAt,
        questionIdsFr,
        questionIdsAr,
        totalQ,
        durationMin: dto.durationMin ?? 120,
        target,
        kind: dto.kind === 'CONCOURS' ? 'CONCOURS' : 'EXAMEN_BLANC',
        isActive: true,
      },
    });
  }

  // N cas cliniques tirés au hasard (même liste pour tous les participants de la session)
  async generateCasCliniqueQuestions(totalQ: number, lang: 'FR' | 'AR', target: string): Promise<string[]> {
    const themeName = lang === 'AR' ? 'سريرية' : 'clinique';
    const rows = await this.prisma.question.findMany({
      where: {
        isActive: true,
        subTheme: { theme: { target, language: lang, name: { contains: themeName, mode: 'insensitive' } } },
      },
      select: { id: true },
    });
    if (rows.length < totalQ) {
      throw new BadRequestException(
        `Pas assez de cas cliniques ${target} en ${lang} : ${rows.length} disponibles pour ${totalQ} demandés`,
      );
    }
    const ids = rows.map((r) => r.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return ids.slice(0, totalQ);
  }

  // Concours de la Rentrée : une session par profession, mêmes dates
  async createConcours(dto: {
    title?: string; descriptionFr?: string; descriptionAr?: string;
    startsAt: string; endsAt: string; resultsAt?: string; durationMin?: number;
    infirmierQ?: number; sageFemmeQ?: number;
  }) {
    if (!dto.startsAt || !dto.endsAt) throw new BadRequestException('Dates de début et de fin requises');
    if (new Date(dto.endsAt) <= new Date(dto.startsAt)) throw new BadRequestException('La fin doit être après le début');
    const base = {
      title: dto.title || 'Challenge de la Rentrée',
      descriptionFr: dto.descriptionFr, descriptionAr: dto.descriptionAr,
      startsAt: dto.startsAt, endsAt: dto.endsAt, resultsAt: dto.resultsAt,
      durationMin: dto.durationMin ?? 60,
      kind: 'CONCOURS' as const, selectionMode: 'cas-clinique' as const,
    };
    // Vérifie les deux tirages avant de créer quoi que ce soit
    const infirmierQ = dto.infirmierQ ?? 60;
    const sageFemmeQ = dto.sageFemmeQ ?? 40;
    await Promise.all([
      this.generateCasCliniqueQuestions(infirmierQ, 'FR', 'INFIRMIER'),
      this.generateCasCliniqueQuestions(infirmierQ, 'AR', 'INFIRMIER'),
      this.generateCasCliniqueQuestions(sageFemmeQ, 'FR', 'SAGE_FEMME'),
      this.generateCasCliniqueQuestions(sageFemmeQ, 'AR', 'SAGE_FEMME'),
    ]);
    const infirmier = await this.createSession({ ...base, target: 'INFIRMIER', totalQ: infirmierQ });
    const sageFemme = await this.createSession({ ...base, target: 'SAGE_FEMME', totalQ: sageFemmeQ });
    return { infirmier, sageFemme };
  }

  // Sessions d'un même challenge (infirmier + sage-femme) : même titre, ouverture le même jour.
  // Le rang affiché est calculé sur l'ensemble de ces sessions.
  async concoursSiblingIds(session: { id: string; title: string; startsAt: Date }) {
    // Fusion manuelle (Setting CONCOURS_LINKS = {"<id>": ["<autreId>", ...]}) : prioritaire sur le titre/jour
    const links = await db(this.prisma).setting.findUnique({ where: { key: 'CONCOURS_LINKS' } });
    if (links) {
      try {
        const linked = JSON.parse(links.value)[session.id];
        if (Array.isArray(linked) && linked.length) return [session.id, ...linked];
      } catch {}
    }
    const day = 24 * 3600 * 1000;
    const start = new Date(session.startsAt).getTime();
    const rows = await db(this.prisma).examenBlanc.findMany({
      where: { kind: 'CONCOURS', title: session.title, startsAt: { gte: new Date(start - day / 2), lte: new Date(start + day / 2) } },
      select: { id: true },
    });
    const ids = rows.map((r: any) => r.id);
    return ids.includes(session.id) ? ids : [...ids, session.id];
  }

  // Classement complet d'un concours (admin) : score décroissant puis temps croissant.
  // scope « global » = infirmier et sage-femme ensemble
  async getConcoursRanking(id: string, scope: 'session' | 'global' = 'session') {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('Session introuvable');
    const ids = scope === 'global' ? await this.concoursSiblingIds(session) : [id];
    const [ranked, inProgress] = await Promise.all([
      db(this.prisma).examenBlancParticipant.findMany({
        where: { examenBlancId: { in: ids }, isCompleted: true, isTest: false },
        orderBy: [{ score: 'desc' }, { timeTaken: 'asc' }],
        select: {
          id: true, prenom: true, nom: true, telephone: true, ville: true, lang: true,
          score: true, timeTaken: true, tricherie: true, tabSwitches: true,
          contacted: true, prizeGranted: true, submittedAt: true, createdAt: true,
          examenBlanc: { select: { target: true, totalQ: true } },
          _count: { select: { reponses: { where: { isCorrect: true } } } },
        },
      }),
      // Participants encore en cours (filtre « Récents » de l'admin)
      db(this.prisma).examenBlancParticipant.findMany({
        where: { examenBlancId: { in: ids }, isCompleted: false, isTest: false },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, prenom: true, nom: true, telephone: true, ville: true, lang: true, createdAt: true, tabSwitches: true,
          examenBlanc: { select: { target: true } },
          _count: { select: { reponses: true } },
        },
      }),
    ]);
    const pastWinners = await this.concoursPastWinners(session.startsAt);
    const pastWinner = (p: any) => pastWinners.get(normalizePhone(p.telephone ?? '')) ?? null;
    return {
      session: {
        id: session.id, title: session.title, target: session.target, totalQ: session.totalQ,
        startsAt: session.startsAt, endsAt: session.endsAt, resultsAt: session.resultsAt, isActive: session.isActive,
      },
      inProgress: inProgress.length,
      inProgressList: inProgress.map((p: any) => ({
        ...p, target: p.examenBlanc.target, answeredQ: p._count.reponses, pastWinner: pastWinner(p), _count: undefined, examenBlanc: undefined,
      })),
      scope,
      participants: ranked.map((p: any, i: number) => ({
        rank: i + 1, ...p, target: p.examenBlanc.target, totalQ: p.examenBlanc.totalQ,
        correctQ: p._count.reponses, pastWinner: pastWinner(p), _count: undefined, examenBlanc: undefined,
      })),
    };
  }

  // Gagnants des challenges précédents (top 10 global, infirmier + sage-femme réunis) : numéro → titre du challenge
  async concoursPastWinners(before: Date, top = 10) {
    const sessions = await db(this.prisma).examenBlanc.findMany({
      where: { kind: 'CONCOURS', startsAt: { lt: new Date(new Date(before).getTime() - 12 * 3600 * 1000) } },
      select: { id: true, title: true, startsAt: true },
    });
    // Regroupe les sessions sœurs (même titre, même jour)
    const groups = new Map<string, { title: string; ids: string[] }>();
    for (const s of sessions) {
      const key = `${s.title}|${new Date(s.startsAt).toISOString().slice(0, 10)}`;
      if (!groups.has(key)) groups.set(key, { title: s.title, ids: [] });
      groups.get(key)!.ids.push(s.id);
    }
    const winners = new Map<string, string>();
    for (const g of groups.values()) {
      const rows = await db(this.prisma).examenBlancParticipant.findMany({
        where: { examenBlancId: { in: g.ids }, isCompleted: true, isTest: false },
        orderBy: [{ score: 'desc' }, { timeTaken: 'asc' }],
        take: top,
        select: { telephone: true },
      });
      for (const r of rows) {
        const phone = normalizePhone(r.telephone ?? '');
        if (phone && !winners.has(phone)) winners.set(phone, g.title);
      }
    }
    return winners;
  }

  // ===== Challenge Résidanat : plusieurs épreuves (CONCOURS, target RESIDENT) sous un même numéro =====
  // Les épreuves d'un même challenge partagent la même date d'ouverture ; ordre = ordre de création.
  private async residanatParts() {
    const latest = await db(this.prisma).examenBlanc.findFirst({
      where: { isActive: true, target: 'RESIDENT', kind: 'CONCOURS' },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest) return [];
    return db(this.prisma).examenBlanc.findMany({
      where: { isActive: true, target: 'RESIDENT', kind: 'CONCOURS', startsAt: latest.startsAt },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getResidanatChallenge() {
    const parts = await this.residanatParts();
    const now = new Date();
    const candidates = parts.length
      ? await db(this.prisma).examenBlancParticipant.findMany({
          where: { examenBlancId: { in: parts.map((p: any) => p.id) }, isTest: false },
          distinct: ['telephone'],
          select: { telephone: true },
        })
      : [];
    return {
      parts: parts.map((s: any) => ({
        id: s.id,
        title: s.title,
        descriptionFr: s.descriptionFr,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        resultsAt: s.resultsAt,
        totalQ: s.totalQ,
        durationMin: s.durationMin,
        isOpen: now >= new Date(s.startsAt) && now <= new Date(s.endsAt),
        isClosed: now > new Date(s.endsAt),
        isResultsReady: now >= new Date(s.resultsAt),
      })),
      participants: candidates.length,
    };
  }

  // Avancement d'un numéro sur chaque épreuve (note visible dès la fin de l'épreuve)
  async getResidanatStatus(telephone: string) {
    const phone = normalizePhone(telephone);
    if (phone.length !== 8) throw new BadRequestException('Numéro de téléphone invalide (8 chiffres)');
    const parts = await this.residanatParts();
    const mine = parts.length
      ? await db(this.prisma).examenBlancParticipant.findMany({
          where: { examenBlancId: { in: parts.map((p: any) => p.id) }, isTest: false, telephone: phone },
          include: { reponses: { select: { isCorrect: true } } },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const first = mine[0];
    const resultsAt = parts[0]?.resultsAt ?? null;
    const ready = !!resultsAt && new Date() >= new Date(resultsAt);
    return {
      telephone: phone,
      resultsAt,
      deliberation: ready ? await this.residanatDeliberation(parts, phone) : null,
      identity: first ? { prenom: first.prenom, nom: first.nom, ville: first.ville } : null,
      parts: parts.map((s: any) => {
        const p = mine.find((m: any) => m.examenBlancId === s.id);
        return {
          examenBlancId: s.id,
          participation: p ? {
            sessionId: p.sessionId,
            isCompleted: p.isCompleted,
            score: p.isCompleted ? p.score : null,
            correctQ: p.isCompleted ? p.reponses.filter((r: any) => r.isCorrect).length : null,
            answeredQ: p.reponses.length,
            timeTaken: p.timeTaken,
            startedAt: p.createdAt,
          } : null,
        };
      }),
    };
  }

  // Délibération : classement par discipline (note puis temps) et classement à la moyenne générale
  // (somme des notes ÷ nombre d'épreuves, parmi ceux qui ont passé toutes les épreuves). Meilleure note sans nom.
  private async residanatDeliberation(parts: any[], phone: string) {
    const rows: any[] = await db(this.prisma).examenBlancParticipant.findMany({
      where: { examenBlancId: { in: parts.map((p: any) => p.id) }, isTest: false, isCompleted: true },
      select: { examenBlancId: true, telephone: true, score: true, timeTaken: true },
    });
    const byScore = (a: any, b: any) => (b.score ?? 0) - (a.score ?? 0) || (a.time ?? a.timeTaken ?? 0) - (b.time ?? b.timeTaken ?? 0);

    const disciplines = parts.map((s: any) => {
      const list = rows.filter((r) => r.examenBlancId === s.id).sort(byScore);
      const i = list.findIndex((r) => r.telephone === phone);
      return { examenBlancId: s.id, rank: i >= 0 ? i + 1 : null, total: list.length, bestScore: list[0]?.score ?? null };
    });

    const perPhone = new Map<string, { sum: number; time: number; n: number }>();
    for (const r of rows) {
      const cur = perPhone.get(r.telephone) ?? { sum: 0, time: 0, n: 0 };
      cur.sum += r.score ?? 0; cur.time += r.timeTaken ?? 0; cur.n += 1;
      perPhone.set(r.telephone, cur);
    }
    const complete = [...perPhone.entries()]
      .filter(([, v]) => v.n === parts.length)
      .map(([tel, v]) => ({ tel, score: v.sum / parts.length, time: v.time }))
      .sort(byScore);
    const g = complete.findIndex((x) => x.tel === phone);
    return {
      general: { rank: g >= 0 ? g + 1 : null, total: complete.length, bestAverage: complete[0]?.score ?? null },
      disciplines,
    };
  }

  async startResidanatPart(dto: { nom: string; prenom: string; telephone: string; ville: string; examenBlancId: string }) {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id: dto.examenBlancId } });
    if (!session || session.target !== 'RESIDENT' || session.kind !== 'CONCOURS') throw new NotFoundException('Épreuve introuvable');
    if (!dto.prenom?.trim() || !dto.nom?.trim()) throw new BadRequestException('Nom et prénom obligatoires');
    return this.register({ ...dto, ville: dto.ville || '', lang: 'fr' });
  }

  // Retrouver sa participation au test avec son numéro (comme « Voir mes résultats » de l'examen blanc),
  // sans jamais remettre le chronomètre à zéro
  async findConcoursParticipation(target: string, telephone: string) {
    const session = await db(this.prisma).examenBlanc.findFirst({
      where: { isActive: true, target: target === 'SAGE_FEMME' ? 'SAGE_FEMME' : 'INFIRMIER', kind: 'CONCOURS' },
      orderBy: { createdAt: 'desc' },
    });
    if (!session) throw new NotFoundException('Aucun test en cours');
    const phone = normalizePhone(telephone);
    if (phone.length !== 8) throw new BadRequestException('Numéro de téléphone invalide (8 chiffres)');
    const participant = await db(this.prisma).examenBlancParticipant.findFirst({
      where: { examenBlancId: session.id, isTest: false, telephone: phone },
    });
    if (!participant) throw new NotFoundException('Aucune participation trouvée avec ce numéro');
    if (participant.isCompleted) {
      return { isCompleted: true, sessionId: participant.sessionId, examenBlancId: session.id, target: session.target };
    }
    // Participation commencée : on la reprend là où elle en était
    return { ...(await this.getSession(participant.sessionId)), isCompleted: false, target: session.target };
  }

  // Suppression d'une session de challenge (participants et réponses supprimés en cascade)
  async deleteConcoursSession(id: string) {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id }, select: { kind: true } });
    if (!session) throw new NotFoundException('Session introuvable');
    if (session.kind !== 'CONCOURS') throw new BadRequestException('Seules les sessions de challenge peuvent être supprimées ici');
    await db(this.prisma).examenBlanc.delete({ where: { id } });
    return { deleted: true };
  }

  async setPrizeGranted(id: string, prizeGranted: boolean) {
    return db(this.prisma).examenBlancParticipant.update({
      where: { id },
      data: { prizeGranted },
      select: { id: true, prizeGranted: true },
    });
  }

  async getSessions(kind = 'EXAMEN_BLANC') {
    const sessions = await db(this.prisma).examenBlanc.findMany({
      where: { kind },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { participants: { where: { isTest: false } } } } },
    });
    const raw: any[] = await this.prisma.$queryRaw`SELECT id, "requiresAccount" FROM "ExamenBlanc"`;
    const raMap = Object.fromEntries(raw.map((r: any) => [r.id, r.requiresAccount]));
    return sessions.map((s: any) => ({ ...s, requiresAccount: raMap[s.id] ?? false, participantCount: s._count.participants }));
  }

  async getSessionStats(id: string, lang?: 'fr' | 'ar') {
    const session = await db(this.prisma).examenBlanc.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('Session introuvable');

    const where: any = { examenBlancId: id, isTest: false };
    if (lang) where.lang = lang;

    const allParticipants = await db(this.prisma).examenBlancParticipant.findMany({
      where,
      orderBy: [{ score: 'desc' }, { timeTaken: 'asc' }],
    });

    const completed = allParticipants.filter((p: any) => p.isCompleted);
    const scores = completed.map((p: any) => p.score ?? 0);
    const avgScore = scores.length ? scores.reduce((a: number, b: number) => a + b, 0) / scores.length : 0;

    const cityBreakdown = await db(this.prisma).examenBlancParticipant.groupBy({
      by: ['ville'], where,
      _count: { id: true }, orderBy: { _count: { id: 'desc' } },
    });

    const histogram = Array.from({ length: 10 }, (_, i) => ({
      range: `${i * 10}-${(i + 1) * 10}`,
      count: scores.filter((s: number) => s >= i * 10 && (i === 9 ? s <= (i + 1) * 10 : s < (i + 1) * 10)).length,
    }));

    // Histogram combiné FR+AR toujours
    const totalFr = await db(this.prisma).examenBlancParticipant.count({ where: { examenBlancId: id, lang: 'fr', isTest: false } });
    const totalAr = await db(this.prisma).examenBlancParticipant.count({ where: { examenBlancId: id, lang: 'ar', isTest: false } });

    const allCompleted = lang
      ? await db(this.prisma).examenBlancParticipant.findMany({ where: { examenBlancId: id, isCompleted: true, isTest: false } })
      : completed;
    const allScores = lang ? allCompleted.map((p: any) => p.score ?? 0) : scores;
    const histogramAll = Array.from({ length: 10 }, (_, i) => ({
      range: `${i * 10}-${(i + 1) * 10}`,
      count: allScores.filter((s: number) => (i === 0 ? s < 10 : s >= i * 10) && (i === 9 ? s <= 100 : s < (i + 1) * 10)).length,
    }));

    // Stats par question — questions les plus ratées
    const participantIds = completed.map((p: any) => p.id);
    const allReponses = participantIds.length > 0
      ? await db(this.prisma).examenBlancReponse.findMany({
          where: { participantId: { in: participantIds } },
          select: { questionId: true, isCorrect: true, partialScore: true },
        })
      : [];

    const qMap = new Map<string, { full: number; partial: number; negative: number; total: number; sumPartial: number }>();
    for (const r of allReponses) {
      if (!qMap.has(r.questionId)) qMap.set(r.questionId, { full: 0, partial: 0, negative: 0, total: 0, sumPartial: 0 });
      const e = qMap.get(r.questionId)!;
      e.total++;
      e.sumPartial += r.partialScore;
      if (r.partialScore >= 1) e.full++;
      else if (r.partialScore > 0) e.partial++;
      else if (r.partialScore < 0) e.negative++;
    }

    const questionIds = [...qMap.keys()];
    const questions = questionIds.length > 0
      ? await this.prisma.question.findMany({
          where: { id: { in: questionIds } },
          select: { id: true, text: true, correctAnswer: true, choiceA: true, choiceB: true, choiceC: true, choiceD: true, choiceE: true, explanation: true, subTheme: { select: { name: true, theme: { select: { name: true } } } } },
        })
      : [];

    const qTextMap = new Map(questions.map((q: any) => [q.id, q]));

    // Index de chaque question dans la liste FR (position dans l'examen)
    const qIndexFr = new Map<string, number>(
      (session.questionIdsFr as string[]).map((id: string, i: number) => [id, i + 1])
    );

    const questionStats = [...qMap.entries()]
      .map(([qId, data]) => {
        const q: any = qTextMap.get(qId);
        return {
          questionId: qId,
          numQuestion: qIndexFr.get(qId) ?? null,
          text: q?.text ?? '—',
          theme: q?.subTheme?.theme?.name ?? '—',
          subTheme: q?.subTheme?.name ?? '—',
          correctAnswer: q?.correctAnswer ?? '',
          choiceA: q?.choiceA ?? '', choiceB: q?.choiceB ?? '', choiceC: q?.choiceC ?? '',
          choiceD: q?.choiceD ?? '', choiceE: q?.choiceE ?? null,
          explanation: q?.explanation ?? null,
          total: data.total,
          fullPct: Math.round((data.full / data.total) * 100),
          partialPct: Math.round((data.partial / data.total) * 100),
          negativePct: Math.round((data.negative / data.total) * 100),
          zeroPct: Math.round(((data.total - data.full - data.partial - data.negative) / data.total) * 100),
          avgPartial: Math.round((data.sumPartial / data.total) * 1000) / 1000,
        };
      })
      .filter(q => q.fullPct < 100)
      .sort((a, b) => a.avgPartial - b.avgPartial)
      .slice(0, 30);

    // Croiser les participants avec les autres sessions (par téléphone)
    const phones = allParticipants.map((p: any) => p.telephone).filter(Boolean);
    const otherSessionParticipants = phones.length > 0
      ? await db(this.prisma).examenBlancParticipant.findMany({
          where: { telephone: { in: phones }, examenBlancId: { not: id }, isTest: false },
          select: { telephone: true, examenBlanc: { select: { title: true, id: true } } },
        })
      : [];

    const phoneToSessions: Record<string, { title: string; id: string }[]> = {};
    for (const p of otherSessionParticipants) {
      if (!phoneToSessions[p.telephone]) phoneToSessions[p.telephone] = [];
      const already = phoneToSessions[p.telephone].find((s: any) => s.id === p.examenBlanc.id);
      if (!already) phoneToSessions[p.telephone].push({ title: p.examenBlanc.title, id: p.examenBlanc.id });
    }

    return {
      session,
      lang: lang ?? 'all',
      langCounts: { fr: totalFr, ar: totalAr },
      stats: {
        total: allParticipants.length,
        completed: completed.length,
        completionRate: allParticipants.length ? Math.round((completed.length / allParticipants.length) * 100) : 0,
        avgScore: Math.round(avgScore * 10) / 10,
        maxScore: scores.length ? Math.max(...scores) : 0,
        passRate: scores.length ? Math.round(scores.filter((s: number) => s >= 50).length / scores.length * 100) : 0,
        tricherieCount: completed.filter((p: any) => p.tricherie).length,
      },
      cityBreakdown: cityBreakdown.map((c: any) => ({ ville: c.ville, count: c._count.id })),
      histogram,
      histogramAll,
      topParticipants: completed.slice(0, 20).map((p: any, i: number) => ({
        rank: i + 1, ...p,
        previousSessions: phoneToSessions[p.telephone] ?? [],
      })),
      questionStats,
    };
  }

  async getAppUsersWithExamStatus() {
    const [users, allParticipants] = await Promise.all([
      this.prisma.user.findMany({
        where: { phone: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, phone: true, fullName: true, email: true, role: true, wilaya: true, createdAt: true, subscriptionEnd: true },
      }),
      db(this.prisma).examenBlancParticipant.findMany({
        where: { isTest: false },
        select: {
          telephone: true, isCompleted: true, score: true, createdAt: true,
          examenBlanc: { select: { id: true, title: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Map: normalized phone → list of exam sessions
    const examMap: Record<string, any[]> = {};
    for (const p of allParticipants) {
      const norm = normalizePhone(p.telephone ?? '');
      if (!norm || norm.length < 7) continue;
      if (!examMap[norm]) examMap[norm] = [];
      // deduplicate by session id
      if (!examMap[norm].find((e: any) => e.sessionId === p.examenBlanc.id)) {
        examMap[norm].push({
          sessionId: p.examenBlanc.id,
          sessionTitle: p.examenBlanc.title,
          isCompleted: p.isCompleted,
          score: p.score,
          date: p.createdAt,
        });
      }
    }

    return users
      .filter((u: any) => {
        const norm = normalizePhone(u.phone ?? '');
        return norm.length >= 7; // exclure les numéros invalides (ex: emails stockés comme phone)
      })
      .map((u: any) => {
        const norm = normalizePhone(u.phone ?? '');
        const exams = examMap[norm] ?? [];
        return {
          id: u.id,
          fullName: u.fullName,
          phone: u.phone,
          email: u.email,
          role: u.role,
          wilaya: u.wilaya,
          createdAt: u.createdAt,
          subscriptionEnd: u.subscriptionEnd,
          hasExam: exams.length > 0,
          exams,
        };
      });
  }

  async updateSession(id: string, dto: { title?: string; descriptionFr?: string; descriptionAr?: string; startsAt?: string; endsAt?: string; resultsAt?: string; isActive?: boolean; durationMin?: number; totalQ?: number }) {
    const data: any = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.descriptionFr !== undefined) data.descriptionFr = dto.descriptionFr;
    if (dto.descriptionAr !== undefined) data.descriptionAr = dto.descriptionAr;
    if (dto.startsAt) data.startsAt = new Date(dto.startsAt);
    if (dto.endsAt) data.endsAt = new Date(dto.endsAt);
    if (dto.resultsAt) data.resultsAt = new Date(dto.resultsAt);
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.durationMin !== undefined) data.durationMin = dto.durationMin;
    if (dto.totalQ !== undefined) data.totalQ = dto.totalQ;
    const anyDto = dto as any;
    if (anyDto.requiresAccount !== undefined) {
      await this.prisma.$executeRaw`UPDATE "ExamenBlanc" SET "requiresAccount" = ${anyDto.requiresAccount} WHERE id = ${id}`;
    }
    if (Object.keys(data).length === 0) return { id };
    return db(this.prisma).examenBlanc.update({ where: { id }, data });
  }

  async getUniqueLeads() {
    const [participants, users] = await Promise.all([
      db(this.prisma).examenBlancParticipant.findMany({
        where: { isTest: false },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, examenBlancId: true, nom: true, prenom: true, telephone: true,
          ville: true, lang: true, score: true, isCompleted: true, contacted: true,
          submittedAt: true, createdAt: true,
          examenBlanc: { select: { title: true, target: true } },
        },
      }),
      this.prisma.user.findMany({
        where: { phone: { not: null } },
        select: { phone: true, fullName: true, role: true },
      }),
    ]);

    const phoneToUser: Record<string, any> = {};
    const nameToUser: Record<string, any> = {};
    users.forEach((u: any) => {
      const phoneKey = normalizePhone(u.phone ?? '');
      if (phoneKey) phoneToUser[phoneKey] = u;
      // Indexer aussi par mots du nom triés (gère ordre inversé nom/prénom)
      const nameKey = (u.fullName ?? '').toLowerCase().split(/\s+/).filter(Boolean).sort().join('|');
      if (nameKey) nameToUser[nameKey] = u;
    });

    // Group by normalized phone
    const grouped: Record<string, {
      telephone: string; nom: string; prenom: string; ville: string; lang: string;
      sessions: { examenBlancId: string; title: string; target: string; score: number | null; isCompleted: boolean; date: Date }[];
      contacted: boolean; lastDate: Date;
    }> = {};

    for (const p of participants) {
      const key = normalizePhone(p.telephone ?? '') || p.telephone || p.id;
      if (!grouped[key]) {
        grouped[key] = {
          telephone: p.telephone ?? '',
          nom: p.nom, prenom: p.prenom, ville: p.ville, lang: p.lang,
          sessions: [], contacted: false, lastDate: p.createdAt,
        };
      }
      grouped[key].sessions.push({
        examenBlancId: p.examenBlancId,
        title: p.examenBlanc?.title ?? '',
        target: p.examenBlanc?.target ?? '',
        score: p.score, isCompleted: p.isCompleted,
        date: p.submittedAt ?? p.createdAt,
      });
      if (p.contacted) grouped[key].contacted = true;
      if (p.createdAt > grouped[key].lastDate) {
        grouped[key].lastDate = p.createdAt;
        grouped[key].nom = p.nom;
        grouped[key].prenom = p.prenom;
        grouped[key].ville = p.ville;
        grouped[key].lang = p.lang;
      }
    }

    return Object.entries(grouped).map(([key, g]) => {
      const professions = [...new Set(g.sessions.map(s => s.target))];
      const completedSessions = g.sessions.filter(s => s.isCompleted).length;
      const leadNameKey = `${g.nom ?? ''} ${g.prenom ?? ''}`.toLowerCase().split(/\s+/).filter(Boolean).sort().join('|');
      const matched = phoneToUser[normalizePhone(g.telephone ?? '')] ?? (leadNameKey ? nameToUser[leadNameKey] : undefined);
      return {
        telephone: g.telephone,
        nom: g.nom, prenom: g.prenom, ville: g.ville, lang: g.lang,
        sessionsCount: g.sessions.length,
        completedCount: completedSessions,
        professions,
        sessions: g.sessions,
        contacted: g.contacted,
        isRegistered: !!matched,
        registeredUser: matched ?? null,
        lastDate: g.lastDate,
      };
    }).sort((a, b) => b.sessionsCount - a.sessionsCount || b.lastDate.getTime() - a.lastDate.getTime());
  }

  async getAllParticipants() {
    const [participants, users] = await Promise.all([
      db(this.prisma).examenBlancParticipant.findMany({
        where: { isTest: false },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, examenBlancId: true, nom: true, prenom: true, telephone: true, ville: true,
          lang: true, score: true, timeTaken: true, isCompleted: true, tricherie: true, submittedAt: true, createdAt: true,
          resultsViewedAt: true, contacted: true,
          examenBlanc: { select: { title: true, id: true } },
        },
      }),
      this.prisma.user.findMany({
        where: { phone: { not: null } },
        select: { phone: true, fullName: true, role: true },
      }),
    ]);

    const phoneToUser: Record<string, any> = {};
    users.forEach((u: any) => {
      if (u.phone) {
        const key = normalizePhone(u.phone);
        if (key) phoneToUser[key] = u;
      }
    });

    // Compute classement per session (all langs combined, completed only)
    const bySession: Record<string, any[]> = {};
    participants.forEach((p: any) => {
      if (!bySession[p.examenBlancId]) bySession[p.examenBlancId] = [];
      bySession[p.examenBlancId].push(p);
    });
    const rankMap: Record<string, { classement: number; totalParticipants: number }> = {};
    Object.values(bySession).forEach((group: any[]) => {
      const completed = [...group].filter(p => p.isCompleted).sort((a, b) => (b.score ?? -999) - (a.score ?? -999));
      const total = group.length;
      completed.forEach((p, i) => { rankMap[p.id] = { classement: i + 1, totalParticipants: total }; });
    });

    const result = participants.map((p: any) => {
      const matched = phoneToUser[normalizePhone(p.telephone ?? '')];
      const rank = rankMap[p.id] ?? null;
      return { ...p, isRegistered: !!matched, registeredUser: matched ?? null, classement: rank?.classement ?? null, totalParticipants: rank?.totalParticipants ?? null };
    });

    // Trier par classement croissant (non classés à la fin)
    return result.sort((a: any, b: any) => {
      if (a.classement == null && b.classement == null) return 0;
      if (a.classement == null) return 1;
      if (b.classement == null) return -1;
      return a.classement - b.classement;
    });
  }

  // ── Liste "Bot WhatsApp" (envoi manuel séquentiel, remplace l'automatisation) ──

  async getWhatsappBotLeads() {
    const setting = await db(this.prisma).setting.findUnique({ where: { key: 'whatsapp_bot_leads' } });
    if (!setting) return { leads: [] };
    return JSON.parse(setting.value);
  }

  async markWhatsappBotLeadSent(telephone: string, sent: boolean) {
    const setting = await db(this.prisma).setting.findUnique({ where: { key: 'whatsapp_bot_leads' } });
    if (!setting) throw new NotFoundException('Liste introuvable');
    const data = JSON.parse(setting.value);
    const lead = data.leads.find((l: any) => l.telephone === telephone);
    if (!lead) throw new NotFoundException('Lead introuvable');
    lead.sent = sent;
    await db(this.prisma).setting.update({ where: { key: 'whatsapp_bot_leads' }, data: { value: JSON.stringify(data) } });
    return { ok: true };
  }
}
