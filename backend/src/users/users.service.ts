import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { effectiveRole } from '../common/utils/role.utils';
import * as fs from 'fs';
import * as path from 'path';

const FICHE_CACHE_DIR = path.join(process.env.UPLOAD_PATH || './uploads', 'fiches-cache');
// Fiches différentes téléchargeables par élève sur 24 h (anti-téléchargement en masse)
const FICHE_DOWNLOADS_PER_DAY = 30;
if (!fs.existsSync(FICHE_CACHE_DIR)) fs.mkdirSync(FICHE_CACHE_DIR, { recursive: true });

async function readOrFetch(cachePath: string, fileUrl: string): Promise<Buffer | null> {
  if (fs.existsSync(cachePath)) return fs.readFileSync(cachePath);
  const response = await fetch(fileUrl);
  if (!response.ok) return null;
  const buffer = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(cachePath, buffer);
  return buffer;
}

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService, private storage: StorageService) {}

  async findById(id: string) {
    let user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true, email: true, fullName: true, phone: true,
        gender: true, profession: true, wilaya: true,
        role: true, subscriptionEnd: true, createdAt: true,
        dailyQuestionCount: true, lastQuestionDate: true,
      },
    });
    if (!user) throw new NotFoundException('Utilisateur introuvable');

    // Auto-expiry: downgrade PREMIUM users whose subscription has ended
    if (user.role === 'PREMIUM' && user.subscriptionEnd && user.subscriptionEnd < new Date()) {
      await this.prisma.user.update({ where: { id }, data: { role: 'FREE' } });
      user = { ...user, role: 'FREE' };
    }

    // Essai freemium terminé : traité comme « en attente de paiement » (le rôle reste FREEMIUM en base)
    if (user.role === 'FREEMIUM' && effectiveRole(user) === 'FREE') {
      return { ...user, role: 'FREE' as const, freemiumEnded: true };
    }

    return user;
  }

  async updateMe(id: string, data: { fullName?: string; gender?: string; phone?: string; wilaya?: string; profession?: string }) {
    const update: any = {};
    if (data.fullName !== undefined)   update.fullName = data.fullName;
    if (data.gender !== undefined)     update.gender = data.gender;
    if (data.phone !== undefined)      update.phone = data.phone;
    if (data.wilaya !== undefined)     update.wilaya = data.wilaya;
    if (data.profession !== undefined) update.profession = data.profession;
    return this.prisma.user.update({ where: { id }, data: update, select: { id: true, fullName: true, gender: true, phone: true, wilaya: true, profession: true } });
  }

  async getStats(userId: string) {
    const attempts = await this.prisma.attempt.findMany({
      where: { userId, isCompleted: true },
      include: {
        answers: {
          include: {
            question: {
              include: { subTheme: { include: { theme: true } } },
            },
          },
        },
      },
      orderBy: { startedAt: 'desc' },
    });

    const totalAttempts = attempts.length;
    const totalQuestions = attempts.reduce((s, a) => s + a.totalQ, 0);
    const totalCorrect = attempts.reduce((s, a) => s + a.correctQ, 0);
    const globalScore = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

    // Stats par thème (barème partiel)
    const themeMap: Record<string, { name: string; language: string; total: number; rawScore: number }> = {};
    for (const attempt of attempts) {
      for (const answer of attempt.answers) {
        const theme = answer.question.subTheme.theme;
        if (!themeMap[theme.name]) themeMap[theme.name] = { name: theme.name, language: theme.language, total: 0, rawScore: 0 };
        themeMap[theme.name].total++;
        // Pour les anciennes réponses sans barème (partialScore=0), on utilise isCorrect comme fallback
        themeMap[theme.name].rawScore += answer.partialScore > 0 ? answer.partialScore : (answer.isCorrect ? 1 : 0);
      }
    }

    const themeStats = Object.values(themeMap).map((t) => ({
      name: t.name,
      language: t.language,
      total: t.total,
      score: t.total > 0 ? Math.round((t.rawScore / t.total) * 1000) / 10 : 0,
    }));

    // Historique des 30 derniers jours
    const history = attempts.slice(0, 30).map((a) => ({
      date: a.startedAt,
      score: a.score,
      mode: a.mode,
      totalQ: a.totalQ,
      correctQ: a.correctQ,
    }));

    return { globalScore, totalAttempts, totalQuestions, totalCorrect, themeStats, history };
  }

  async checkAndResetDailyCount(userId: string): Promise<number> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (!user.lastQuestionDate || user.lastQuestionDate < today) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { dailyQuestionCount: 0, lastQuestionDate: new Date() },
      });
      return 0;
    }
    return user.dailyQuestionCount;
  }

  async incrementDailyCount(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { dailyQuestionCount: { increment: 1 } },
    });
  }

  async trackPdfDownload(userId: string, filename: string, source = 'app') {
    return this.prisma.pdfDownload.create({ data: { userId, filename, source } });
  }

  async getFichesMemo(userId: string, lang?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { profession: true } });
    const rawProf = (user?.profession ?? '').toLowerCase();
    const PROF_MAP: Record<string, string> = {
      etudiant_infirmier: 'INFIRMIER',
      etudiant_infirmier_3eme: 'INFIRMIER',
      infirmier: 'INFIRMIER',
      infirmier_diplome: 'INFIRMIER',
      aide_soignant: 'INFIRMIER',
      sage_femme: 'SAGE_FEMME',
      biologiste: 'BIOLOGISTE',
      resident: 'RESIDENT',
    };
    const profession = PROF_MAP[rawProf] ?? rawProf.toUpperCase();
    const langUpper = (lang ?? 'FR').toUpperCase();
    const fiches = await this.prisma.ficheMemo.findMany({
      where: {
        isVisible: true,
        lang: langUpper,
        OR: profession === 'RESIDENT' ? [{ target: 'RESIDENT' }] : [{ target: 'ALL' }, { target: profession }],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, target: true, lang: true, createdAt: true },
    });
    return fiches;
  }

  async getFicheWatermarked(userId: string, ficheId: string): Promise<Buffer | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { profession: true } });
    const rawProf = (user?.profession ?? '').toLowerCase();
    const PROF_MAP: Record<string, string> = {
      etudiant_infirmier: 'INFIRMIER',
      etudiant_infirmier_3eme: 'INFIRMIER',
      infirmier: 'INFIRMIER',
      infirmier_diplome: 'INFIRMIER',
      aide_soignant: 'INFIRMIER',
      sage_femme: 'SAGE_FEMME',
      biologiste: 'BIOLOGISTE',
      resident: 'RESIDENT',
    };
    const profession = PROF_MAP[rawProf] ?? rawProf.toUpperCase();

    const fiche = await this.prisma.ficheMemo.findFirst({
      where: { id: ficheId, isVisible: true, OR: profession === 'RESIDENT' ? [{ target: 'RESIDENT' }] : [{ target: 'ALL' }, { target: profession }] },
    });
    if (!fiche) return null;

    return readOrFetch(path.join(FICHE_CACHE_DIR, `${ficheId}-original`), fiche.fileUrl);
  }

  /**
   * Téléchargement d'une fiche : mêmes droits que l'affichage, fichier servi depuis le cache disque.
   * Limite : FICHE_DOWNLOADS_PER_DAY fiches différentes par élève sur 24 h (re-télécharger la même fiche ne compte pas).
   */
  async downloadFiche(userId: string, ficheId: string): Promise<{ buffer: Buffer; filename: string } | 'LIMIT' | null> {
    const fiche = await this.prisma.ficheMemo.findUnique({ where: { id: ficheId }, select: { title: true } });
    if (!fiche) return null;
    const filename = `${fiche.title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'fiche-memo'}.jpg`;
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const recent = await this.prisma.pdfDownload.findMany({
      where: { userId, source: 'fiche', downloadedAt: { gte: since } },
      select: { filename: true },
    });
    const already = recent.some((d) => d.filename === filename);
    if (!already && new Set(recent.map((d) => d.filename)).size >= FICHE_DOWNLOADS_PER_DAY) return 'LIMIT';
    const buffer = await this.getFicheWatermarked(userId, ficheId); // vérifie aussi l'accès (profession)
    if (!buffer) return null;
    if (!already) await this.prisma.pdfDownload.create({ data: { userId, filename, source: 'fiche' } });
    return { buffer, filename };
  }

  async getFicheThumbnail(userId: string, ficheId: string): Promise<{ buffer: Buffer; contentType: string } | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { profession: true } });
    const rawProf = (user?.profession ?? '').toLowerCase();
    const PROF_MAP: Record<string, string> = {
      etudiant_infirmier: 'INFIRMIER',
      etudiant_infirmier_3eme: 'INFIRMIER',
      infirmier: 'INFIRMIER',
      infirmier_diplome: 'INFIRMIER',
      aide_soignant: 'INFIRMIER',
      sage_femme: 'SAGE_FEMME',
      biologiste: 'BIOLOGISTE',
      resident: 'RESIDENT',
    };
    const profession = PROF_MAP[rawProf] ?? rawProf.toUpperCase();

    const fiche = await this.prisma.ficheMemo.findFirst({
      where: { id: ficheId, isVisible: true, OR: profession === 'RESIDENT' ? [{ target: 'RESIDENT' }] : [{ target: 'ALL' }, { target: profession }] },
    });
    if (!fiche) return null;

    const thumbCachePath = path.join(FICHE_CACHE_DIR, `${ficheId}-thumb.webp`);
    if (fs.existsSync(thumbCachePath)) {
      return { buffer: fs.readFileSync(thumbCachePath), contentType: 'image/webp' };
    }

    const stored = await this.storage.getFicheThumb(ficheId);
    if (stored) {
      fs.writeFileSync(thumbCachePath, stored);
      return { buffer: stored, contentType: 'image/webp' };
    }

    const original = await readOrFetch(path.join(FICHE_CACHE_DIR, `${ficheId}-original`), fiche.fileUrl);
    if (!original) return null;

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const sharp = require('sharp');
      const compressed = await sharp(original)
        .resize({ width: 600, withoutEnlargement: true })
        .webp({ quality: 70 })
        .toBuffer();
      fs.writeFileSync(thumbCachePath, compressed);
      this.storage.saveFicheThumb(ficheId, compressed).catch(() => {});
      return { buffer: compressed, contentType: 'image/webp' };
    } catch {
      return { buffer: original, contentType: 'image/jpeg' };
    }
  }
}
