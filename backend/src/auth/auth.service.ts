import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { ResetPasswordDto, VerifyDeviceDto } from './dto/auth.dto';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../common/services/email.service';
import { StorageService } from '../storage/storage.service';
import { PushService } from '../push/push.service';
import { FreemiumService } from '../freemium/freemium.service';
import { isRateLimited } from '../common/utils/client-ip';
import { planDays, STANDARD_PLAN_DAYS } from '../common/utils/plans';

// Domaines d'email factices ou jetables, utilisés par les robots
const BLOCKED_EMAIL_DOMAINS = new Set([
  'example.com', 'example.org', 'example.net', 'test.com', 'test.fr', 'mailinator.com', 'yopmail.com', 'yopmail.fr',
  'guerrillamail.com', 'sharklasers.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'trashmail.com',
  'getnada.com', 'dispostable.com', 'maildrop.cc', 'fakeinbox.com', 'throwawaymail.com',
]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const REGISTER_MAX_PER_IP = 20; // réseaux mobiles mauritaniens : beaucoup d’abonnés partagent la même adresse IP
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
import { generateDeviceFingerprint, generateVerificationCode, generateDeviceName, DeviceInfo } from '../common/utils/device.utils';

const MAX_ACTIVE_SESSIONS = 2;

// Supprime les caractères Unicode invisibles (RLM, LRM, BOM, etc.) qui peuvent être collés depuis WhatsApp/texte arabe
function sanitizeEmail(email: string): string {
  return (email ?? '').replace(/[​-‏﻿‪-‮]/g, '').trim().toLowerCase();
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private email: EmailService,
    private storage: StorageService,
    private push: PushService,
    private freemium: FreemiumService,
  ) {}

  async register(
    dto: {
      email: string; password: string; fullName: string;
      pseudo?: string; gender?: string; profession?: string; wilaya?: string; phone?: string;
      amount?: number; paymentMethod?: string; operator?: string;
      planType?: string; durationDays?: number; groupSize?: number; groupEmails?: string[];
      source?: string; utmSource?: string;
    },
    receipt?: Express.Multer.File,
    meta: { ip?: string; userAgent?: string } = {},
  ) {
    dto.email = sanitizeEmail(dto.email);

    // ── Anti-robots : vérifié avant toute création de compte ou envoi de reçu ──
    if ((dto as any).website) throw new BadRequestException('Inscription refusée.'); // champ piège invisible
    if (meta.ip && meta.ip !== 'unknown' && isRateLimited(`register:${meta.ip}`, REGISTER_MAX_PER_IP, REGISTER_WINDOW_MS)) {
      throw new BadRequestException('Trop d’inscriptions depuis cette connexion. Réessayez plus tard ou contactez le support.');
    }
    if (!EMAIL_RE.test(dto.email)) throw new BadRequestException('Adresse email invalide.');
    if (BLOCKED_EMAIL_DOMAINS.has(dto.email.split('@')[1])) throw new BadRequestException('Cette adresse email n’est pas acceptée.');
    // Numéro mauritanien (8 chiffres) ou étranger (Sénégal, Mali…) : 8 à 15 chiffres, indicatif compris
    const phoneDigits = (dto.phone ?? '').replace(/\D/g, '').replace(/^00/, '');
    if (phoneDigits.length < 8 || phoneDigits.length > 15 || /^(\d)\1+$/.test(phoneDigits)) {
      throw new BadRequestException('Numéro de téléphone invalide.');
    }
    const name = (dto.fullName ?? '').trim();
    if (name.length < 3 || /^fullname$/i.test(name.replace(/\s/g, ''))) throw new BadRequestException('Nom invalide.');

    // Inscriptions Résidanat ouvertes ou fermées depuis l'admin
    if (dto.profession === 'resident') {
      const res = await this.prisma.setting.findUnique({ where: { key: 'RESIDANAT_REGISTRATION_ENABLED' } });
      if (res?.value === 'false') throw new BadRequestException('Les inscriptions au Résidanat sont fermées pour le moment.');
    }

    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) throw new BadRequestException('Email déjà utilisé');

    if (dto.pseudo) {
      const pseudoTaken = await this.prisma.user.findFirst({ where: { pseudo: dto.pseudo } as any });
      if (pseudoTaken) throw new BadRequestException('Ce pseudo est déjà utilisé');
    }

    const invite = await (this.prisma as any).groupInvite.findFirst({
      where: { email: dto.email, isActive: true, isUsed: false },
      include: { payment: { select: { durationDays: true } } },
    });

    // Essai gratuit : pas de reçu, accès limité jusqu'à la fin de la campagne
    let freemiumEnd: Date | null = null;
    if (!invite && dto.planType === 'FREEMIUM') {
      const config = await this.freemium.getConfig();
      if (!this.freemium.isOpen(config)) {
        throw new BadRequestException("L'essai gratuit n'est pas disponible actuellement.");
      }
      if (!dto.phone?.trim()) throw new BadRequestException('Le numéro de téléphone est obligatoire.');
      freemiumEnd = this.freemium.endOf(config);
    }

    if (!invite && !freemiumEnd && !receipt) {
      throw new BadRequestException('Le reçu de paiement est obligatoire.');
    }

    // Upload receipt before creating anything — if it fails, no orphan user
    let receiptUrl: string | null = null;
    if (receipt) {
      receiptUrl = await this.storage.uploadReceipt(receipt);
    }

    const hash = await bcrypt.hash(dto.password, 12);
    const userData: any = {
      email: dto.email,
      passwordHash: hash,
      fullName: dto.fullName,
      phone: dto.phone || null,
      pseudo: dto.pseudo || null,
      gender: dto.gender || null,
      profession: dto.profession || null,
      wilaya: dto.wilaya || null,
      source: dto.source || null,
      utmSource: dto.utmSource || null,
      signupIp: meta.ip ? meta.ip.slice(0, 64) : null,
      signupUserAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    };

    if (invite) {
      const subscriptionEnd = new Date();
      subscriptionEnd.setDate(subscriptionEnd.getDate() + (invite.payment?.durationDays ?? STANDARD_PLAN_DAYS));
      userData.role = 'PREMIUM';
      userData.subscriptionEnd = subscriptionEnd;
    } else if (freemiumEnd) {
      userData.role = 'FREEMIUM';
      userData.subscriptionEnd = freemiumEnd;
      userData.freemiumAt = new Date();
    }

    // Atomic: create user + payment in one transaction
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: userData });
      if (invite) {
        await (tx as any).groupInvite.update({ where: { id: invite.id }, data: { isUsed: true, usedAt: new Date() } });
      } else if (!freemiumEnd) {
        const payment = await tx.payment.create({
          data: {
            userId: u.id,
            amount: Number(dto.amount) || 0,
            durationDays: planDays(dto.planType),
            paymentMethod: dto.paymentMethod || 'MOBILE_MONEY',
            operator: dto.operator || null,
            planType: dto.planType || 'SOLO_1M',
            groupSize: dto.groupSize ? Number(dto.groupSize) : undefined,
            receiptUrl,
          } as any,
        });
        if (dto.planType === 'GROUP' && dto.groupEmails?.length) {
          const emails = [...new Set(dto.groupEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
          await (tx as any).groupInvite.createMany({
            data: emails.map((email) => ({ email, paymentId: payment.id })),
            skipDuplicates: true,
          });
        }
      }
      return u;
    });

    if (!invite && !freemiumEnd) {
      this.push.notifyAdmins('💳 Nouveau paiement', `Paiement de ${dto.amount ?? 0} MRU en attente de validation.`).catch(() => {});
    }

    return { message: 'Compte créé avec succès', userId: user.id, groupActivated: !!invite, freemium: !!freemiumEnd };
  }

  async login(
    email: string,
    password: string,
    deviceInfo: { deviceId: string; userAgent: string; ip: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { email: sanitizeEmail(email) } });
    if (!user || !user.isActive) throw new UnauthorizedException('Identifiants invalides');

    const valid = await bcrypt.compare(password.trim(), user.passwordHash);
    if (!valid) throw new UnauthorizedException('Identifiants invalides');

    // ──── VÉRIFIER SI LA VÉRIFICATION D'APPAREIL EST ACTIVÉE ────
    const deviceVerifSetting = await this.prisma.setting.findUnique({ where: { key: 'DEVICE_VERIFICATION' } });
    const deviceVerifEnabled = deviceVerifSetting?.value === 'true';

    if (deviceVerifEnabled && user.role !== 'ADMIN') {
      const deviceTrustResult2 = await this.checkDeviceTrust(user.id, deviceInfo);
      if (!deviceTrustResult2.isTrusted) {
        return {
          requiresDeviceVerification: true,
          deviceFingerprint: generateDeviceFingerprint(deviceInfo),
        };
      }
    }

    // ──── DEVICE APPROUVÉ OU VÉRIFICATION DÉSACTIVÉE - CRÉER SESSION ────
    await this.enforceSessionLimit(user.id, deviceInfo.deviceId);

    // Créer ou mettre à jour la session pour ce device
    const existingSession = await this.prisma.session.findFirst({
      where: { userId: user.id, deviceId: deviceInfo.deviceId },
    });
    if (existingSession) {
      await this.prisma.session.update({
        where: { id: existingSession.id },
        data: { isActive: true, lastActive: new Date(), ipAddress: deviceInfo.ip, deviceInfo: deviceInfo.userAgent },
      });
    } else {
      await this.prisma.session.create({
        data: {
          userId: user.id,
          deviceId: deviceInfo.deviceId,
          deviceInfo: deviceInfo.userAgent,
          ipAddress: deviceInfo.ip,
          isActive: true,
        },
      });
    }

    // Détecter le partage de compte via sessions actives simultanées (fire-and-forget)
    this.prisma.session.count({
      where: { userId: user.id, isActive: true },
    }).then((activeSessions) => {
      if (activeSessions >= 2) {
        this.push.notifyAdmins(
          '⚠️ Compte suspect — sessions simultanées',
          `${user.fullName} (${user.email}) a ${activeSessions} sessions actives en même temps`,
          '/admin/securite',
        );
      }
    }).catch(() => {});

    const tokens = await this.generateTokens(user.id, user.role, deviceInfo.deviceId);
    return {
      requiresDeviceVerification: false,
      deviceFingerprint: undefined,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        subscriptionEnd: user.subscriptionEnd,
      },
    };
  }

  async refresh(refreshToken: string, deviceId: string) {
    const tokenRecord = await this.prisma.refreshToken.findUnique({
      where: { token: refreshToken },
      include: { user: true },
    });

    if (!tokenRecord || tokenRecord.isRevoked || tokenRecord.expiresAt < new Date()) {
      // Refresh token réutilisé ou expiré → invalider toutes les sessions (vol détecté)
      if (tokenRecord) {
        await this.revokeAllUserSessions(tokenRecord.userId);
      }
      throw new UnauthorizedException('Session expirée, reconnectez-vous');
    }

    // Rotation: invalider l'ancien token
    await this.prisma.refreshToken.update({
      where: { id: tokenRecord.id },
      data: { isRevoked: true },
    });

    return this.generateTokens(tokenRecord.userId, tokenRecord.user.role, deviceId);
  }

  async resetPassword(dto: ResetPasswordDto) {
    const { email, token, password } = dto;
    let user;

    if (token) {
      user = await this.prisma.user.findFirst({ where: { passwordResetToken: token } });
      if (!user) throw new BadRequestException('Lien de réinitialisation invalide ou expiré');
      if (user.passwordResetTokenExpires && user.passwordResetTokenExpires < new Date())
        throw new BadRequestException('Ce lien a expiré. Veuillez en demander un nouveau.');
    } else if (email) {
      user = await this.prisma.user.findUnique({ where: { email } });
    }

    if (!user) {
      // Ne pas révéler si l'adresse existe ou non
      return { message: 'Si ce compte existe, le mot de passe a été modifié.' };
    }

    const hash = await bcrypt.hash(password, 12);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { 
        passwordHash: hash,
        passwordResetToken: null // On supprime le jeton après utilisation
      },
    });

    await this.revokeAllUserSessions(user.id);

    return { message: 'Mot de passe réinitialisé avec succès. Connectez-vous avec votre nouveau mot de passe.' };
  }

  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: sanitizeEmail(email) } });
    // Toujours répondre avec succès pour ne pas révéler si l'email existe
    if (!user) return { message: 'Si ce compte existe, un email a été envoyé.' };

    const token = uuidv4();
    const expires = new Date(Date.now() + 3600 * 1000); // 1 heure

    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordResetToken: token, passwordResetTokenExpires: expires },
    });

    const frontUrl = process.env.FRONTEND_URL || 'https://albourour.mr';
    const resetLink = `${frontUrl}/reset-password?token=${token}`;
    await this.email.sendPasswordResetEmail(user.email, resetLink);

    return { message: 'Si ce compte existe, un email a été envoyé.' };
  }

  async checkGroupInvite(email: string) {
    if (!email) return { isInvited: false };
    const invite = await (this.prisma as any).groupInvite.findFirst({
      where: { email: sanitizeEmail(email), isActive: true, isUsed: false },
      include: { payment: { select: { durationDays: true } } },
    });
    return { isInvited: !!invite, durationDays: invite?.payment?.durationDays ?? STANDARD_PLAN_DAYS };
  }

  async groupAccess(email: string) {
    email = sanitizeEmail(email);
    const invite = await (this.prisma as any).groupInvite.findFirst({
      where: { email, isActive: true, isUsed: false },
      include: { payment: { select: { durationDays: true } } },
    });
    if (!invite) throw new UnauthorizedException('Aucune invitation de groupe active pour cet email');

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new BadRequestException('Ce compte existe déjà. Connectez-vous normalement.');

    const token = this.jwt.sign(
      { inviteId: invite.id, email, durationDays: invite.payment?.durationDays ?? STANDARD_PLAN_DAYS, type: 'group_access' },
      { secret: process.env.JWT_SECRET, expiresIn: '15m' },
    );
    return { groupAccessToken: token };
  }

  async groupSetup(
    token: string,
    fullName: string,
    password: string,
    deviceInfo: { deviceId: string; userAgent: string; ip: string },
    extra?: { gender?: string; phone?: string; wilaya?: string; profession?: string },
  ) {
    let payload: any;
    try {
      payload = this.jwt.verify(token, { secret: process.env.JWT_SECRET } as any);
    } catch {
      throw new UnauthorizedException('Lien expiré, recommencez.');
    }
    if (payload.type !== 'group_access') throw new UnauthorizedException('Token invalide');

    const { inviteId, email, durationDays } = payload;

    const invite = await (this.prisma as any).groupInvite.findFirst({
      where: { id: inviteId, isActive: true, isUsed: false },
    });
    if (!invite) throw new UnauthorizedException('Invitation déjà utilisée ou invalide.');

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new BadRequestException('Compte déjà créé. Connectez-vous normalement.');

    const hash = await bcrypt.hash(password, 12);
    const subscriptionEnd = new Date();
    subscriptionEnd.setDate(subscriptionEnd.getDate() + durationDays);

    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email, passwordHash: hash, fullName: fullName.trim(), role: 'PREMIUM', subscriptionEnd,
          gender: extra?.gender || null, phone: extra?.phone || null,
          wilaya: extra?.wilaya || null, profession: extra?.profession || null,
        } as any,
      });
      await (tx as any).groupInvite.update({
        where: { id: inviteId },
        data: { isUsed: true, usedAt: new Date() },
      });
      return u;
    });

    await this.enforceSessionLimit(user.id, deviceInfo.deviceId);
    await this.prisma.session.create({
      data: {
        userId: user.id,
        deviceId: deviceInfo.deviceId,
        deviceInfo: deviceInfo.userAgent,
        ipAddress: deviceInfo.ip,
        isActive: true,
      },
    });

    // Marquer l'appareil de setup comme de confiance pour éviter la vérification au prochain login
    const deviceVerifSetting = await this.prisma.setting.findUnique({ where: { key: 'DEVICE_VERIFICATION' } });
    if (deviceVerifSetting?.value === 'true') {
      const deviceFingerprint = generateDeviceFingerprint(deviceInfo);
      const trustedCount = await this.prisma.trustedDevice.count({ where: { userId: user.id, isActive: true } });
      if (trustedCount < 2) {
        await this.prisma.trustedDevice.create({
          data: { userId: user.id, deviceFingerprint, deviceName: generateDeviceName(deviceInfo.userAgent), isActive: true },
        });
      }
    }

    const tokens = await this.generateTokens(user.id, user.role, deviceInfo.deviceId);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, subscriptionEnd: user.subscriptionEnd },
    };
  }

  async logout(userId: string, deviceId: string) {
    const session = await this.prisma.session.findFirst({
      where: { userId, deviceId },
    });
    if (!session) throw new BadRequestException('Session introuvable');

    await this.prisma.session.update({
      where: { id: session.id },
      data: { isActive: false },
    });

    await this.prisma.refreshToken.updateMany({
      where: { userId, deviceId: session.deviceId },
      data: { isRevoked: true },
    });

    return { message: 'Session déconnectée' };
  }

  async getSessions(userId: string) {
    return this.prisma.session.findMany({ where: { userId, isActive: true } });
  }

  async revokeSession(userId: string, sessionId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId) throw new BadRequestException('Session introuvable');

    await this.prisma.session.update({
      where: { id: sessionId },
      data: { isActive: false },
    });

    await this.prisma.refreshToken.updateMany({
      where: { userId, deviceId: session.deviceId },
      data: { isRevoked: true },
    });

    return { message: 'Session révoquée' };
  }

  // ──── DEVICE TRUST METHODS ────

  /**
   * Vérifier si un device est de confiance pour cet utilisateur
   * Si non, envoyer un code de vérification par email
   */
  async checkDeviceTrust(userId: string, deviceInfo: { deviceId: string; userAgent: string; ip: string }) {
    const deviceFingerprint = generateDeviceFingerprint(deviceInfo);
    const deviceName = generateDeviceName(deviceInfo.userAgent);

    // Vérifier si le device est déjà de confiance
    const trustedDevice = await this.prisma.trustedDevice.findUnique({
      where: {
        userId_deviceFingerprint: {
          userId,
          deviceFingerprint,
        },
      },
    });

    if (trustedDevice && trustedDevice.isActive) {
      // Device de confiance, pas besoin de vérification
      await this.prisma.trustedDevice.update({
        where: { id: trustedDevice.id },
        data: { lastUsedAt: new Date() },
      });
      return { isTrusted: true, needsVerification: false };
    }

    // Vérifier le nombre de devices de confiance
    const trustedCount = await this.prisma.trustedDevice.count({
      where: { userId, isActive: true },
    });

    // Maximum 2 appareils de confiance
    if (trustedCount >= 2) {
      throw new ForbiddenException(
        'Vous avez atteint le nombre maximum d\'appareils de confiance (2). Supprimez un device pour en ajouter un nouveau.',
      );
    }

    // Créer une demande de vérification
    const verificationCode = generateVerificationCode();
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24); // Valide 24h

    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    await this.prisma.deviceVerification.create({
      data: {
        userId,
        deviceFingerprint,
        verificationCode,
        expiresAt,
      },
    });

    // Envoyer email avec le code
    await this.email.sendDeviceVerificationCode(user.email, verificationCode, deviceName);

    return {
      isTrusted: false,
      needsVerification: true,
      message: 'Un code de vérification a été envoyé à votre email',
    };
  }

  /**
   * Vérifier le code et approuver le device
   */
  async verifyDevice(dto: VerifyDeviceDto) {
    const { email, verificationCode, deviceFingerprint, deviceName } = dto;

    const user = await this.prisma.user.findUnique({ where: { email: sanitizeEmail(email) } });
    if (!user) throw new BadRequestException('Utilisateur introuvable');

    // Chercher la demande de vérification
    const verification = await this.prisma.deviceVerification.findFirst({
      where: {
        userId: user.id,
        deviceFingerprint,
        isUsed: false,
      },
    });

    if (!verification) {
      throw new BadRequestException('Demande de vérification introuvable ou expirée');
    }

    // Vérifier expiration
    if (verification.expiresAt < new Date()) {
      throw new BadRequestException('Code de vérification expiré. Essayez de vous reconnecter');
    }

    // Limiter les tentatives (max 5)
    if (verification.attempts >= 5) {
      throw new ForbiddenException('Trop de tentatives. Essayez plus tard.');
    }

    // Vérifier le code
    if (verification.verificationCode !== verificationCode) {
      await this.prisma.deviceVerification.update({
        where: { id: verification.id },
        data: { attempts: verification.attempts + 1 },
      });
      throw new UnauthorizedException('Code de vérification incorrect');
    }

    // Marquer comme utilisé
    await this.prisma.deviceVerification.update({
      where: { id: verification.id },
      data: { isUsed: true },
    });

    // Créer le device de confiance
    const trustedDevice = await this.prisma.trustedDevice.create({
      data: {
        userId: user.id,
        deviceFingerprint,
        deviceName: generateDeviceName(deviceName || ''),
        isActive: true,
      },
    });

    // Créer la session et générer les tokens
    await this.enforceSessionLimit(user.id, trustedDevice.deviceFingerprint);
    await this.prisma.session.create({
      data: {
        userId: user.id,
        deviceId: trustedDevice.deviceFingerprint,
        deviceInfo: deviceName || 'Appareil vérifié',
        ipAddress: 'unknown',
        isActive: true,
      },
    });
    const tokens = await this.generateTokens(user.id, user.role, trustedDevice.deviceFingerprint);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, subscriptionEnd: user.subscriptionEnd },
    };
  }

  async resendVerificationCode(email: string, deviceFingerprint: string) {
    const user = await this.prisma.user.findUnique({ where: { email: sanitizeEmail(email) } });
    if (!user) return { message: 'Code renvoyé' }; // réponse neutre pour ne pas révéler si l'email existe

    const verificationCode = generateVerificationCode();
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    await this.prisma.deviceVerification.create({
      data: { userId: user.id, deviceFingerprint, verificationCode, expiresAt },
    });

    await this.email.sendDeviceVerificationCode(user.email, verificationCode, 'Votre appareil');
    return { message: 'Code renvoyé' };
  }

  /**
   * Obtenir la liste des devices de confiance
   */
  async getTrustedDevices(userId: string) {
    return this.prisma.trustedDevice.findMany({
      where: { userId, isActive: true },
      select: {
        id: true,
        deviceName: true,
        deviceFingerprint: true,
        lastUsedAt: true,
        createdAt: true,
      },
      orderBy: { lastUsedAt: 'desc' },
    });
  }

  /**
   * Révoquer un device de confiance
   */
  async revokeTrustedDevice(userId: string, deviceId: string) {
    const device = await this.prisma.trustedDevice.findUnique({ where: { id: deviceId } });

    if (!device || device.userId !== userId) {
      throw new BadRequestException('Device introuvable');
    }

    await this.prisma.trustedDevice.update({
      where: { id: deviceId },
      data: { isActive: false },
    });

    return { message: 'Device supprimé de la liste des appareils de confiance' };
  }

  // ── Privé ──

  private async enforceSessionLimit(userId: string, currentDeviceId: string) {
    const activeSessions = await this.prisma.session.findMany({
      where: { userId, isActive: true },
      orderBy: { lastActive: 'asc' },
    });

    // Filtrer les sessions qui ne sont pas l'appareil actuel
    const otherSessions = activeSessions.filter((s) => s.deviceId !== currentDeviceId);

    // Si déjà à la limite, déconnecter la plus ancienne
    if (otherSessions.length >= MAX_ACTIVE_SESSIONS) {
      const oldest = otherSessions[0];
      await this.prisma.session.update({
        where: { id: oldest.id },
        data: { isActive: false },
      });
      await this.prisma.refreshToken.updateMany({
        where: { userId, deviceId: oldest.deviceId },
        data: { isRevoked: true },
      });
    }
  }

  private async generateTokens(userId: string, role: string, deviceId: string) {
    const payload = { sub: userId, role, deviceId };

    const accessToken = this.jwt.sign(payload, {
      secret: process.env.JWT_SECRET,
      expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    });

    const refreshToken = uuidv4();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await this.prisma.refreshToken.create({
      data: { token: refreshToken, userId, deviceId, expiresAt },
    });

    return { accessToken, refreshToken };
  }

  private async revokeAllUserSessions(userId: string) {
    await this.prisma.session.updateMany({ where: { userId }, data: { isActive: false } });
    await this.prisma.refreshToken.updateMany({ where: { userId }, data: { isRevoked: true } });
  }
}
