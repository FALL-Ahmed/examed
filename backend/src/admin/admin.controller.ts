import 'multer';
import {
  Controller, Get, Post, Put, Patch, Delete, Body, Param, Query, Req, UseGuards,
  UploadedFile, UseInterceptors, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminService } from './admin.service';
import { PaymentsService } from '../payments/payments.service';
import { StorageService } from '../storage/storage.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private adminService: AdminService,
    private paymentsService: PaymentsService,
    private storageService: StorageService,
  ) {}

  @Get('stats')
  getStats(@Query('from') from?: string, @Query('to') to?: string) {
    return this.adminService.getDashboardStats(from, to);
  }

  @Get('registrations-per-day')
  getRegistrationsPerDay(@Query('days') days?: string, @Query('profession') profession?: string) {
    return this.adminService.getRegistrationsPerDay(days ? parseInt(days) : 30, profession);
  }

  @Get('analytics')
  getAnalytics(@Query('target') target?: string) {
    return this.adminService.getUserAnalytics(target);
  }

  @Get('free-trial-stats')
  getFreeTrialStats(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('compareStart') compareStart?: string,
    @Query('compareEnd') compareEnd?: string,
  ) {
    return this.adminService.getFreeTrialStats({ startDate, endDate, compareStart, compareEnd });
  }

  @Get('free-practice-stats')
  getFreePracticeStats(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('target') target?: string,
  ) {
    return this.adminService.getFreePracticeStats({ startDate, endDate, target });
  }

  @Get('leaderboard')
  getLeaderboard(@Query('sortBy') sortBy?: string, @Query('limit') limit?: string, @Query('profession') profession?: string) {
    const sort = ['accuracy', 'total', 'score'].includes(sortBy!) ? sortBy as any : 'accuracy';
    return this.adminService.getLeaderboard(sort, limit ? parseInt(limit) : 100, profession);
  }

  @Get('users')
  getUsers(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('planType') planType?: string,
    @Query('expiringSoon') expiringSoon?: string,
    @Query('profession') profession?: string,
  ) {
    return this.adminService.getUsers(
      page ? parseInt(page) : 1,
      limit ? parseInt(limit) : 20,
      search,
      planType,
      expiringSoon === 'true',
      profession,
    );
  }

  @Get('user-activity')
  getUserActivity(@Query('profession') profession?: string) {
    return this.adminService.getUserActivityList(profession);
  }

  @Get('groups')
  getGroups() {
    return this.adminService.getGroups();
  }

  @Get('users/:id')
  getUser(@Param('id') id: string) {
    return this.adminService.getUserById(id);
  }

  @Post('backfill-profession')
  backfillProfession() {
    return this.adminService.backfillProfession();
  }

  @Delete('users/:id')
  deleteUser(@Param('id') id: string) {
    return this.adminService.deleteUser(id);
  }

  @Put('users/:id/toggle')
  toggleUser(@Param('id') id: string) {
    return this.adminService.toggleUserActive(id);
  }

  @Put('users/:id/reset-subscription')
  resetSubscription(@Param('id') id: string) {
    return this.adminService.resetUserSubscription(id);
  }

  @Put('users/:id/grant-premium')
  grantPremium(@Param('id') id: string, @Body() body: { days: number }) {
    return this.adminService.grantPremium(id, body.days ?? 30);
  }

  @Post('users/bulk-grant-premium')
  bulkGrantPremium(@Body() body: { ids: string[]; days: number }) {
    return this.adminService.bulkGrantPremium(body.ids, body.days ?? 30);
  }

  @Put('users/:id/password')
  changePassword(@Param('id') id: string, @Body() body: { password: string }) {
    return this.adminService.changeUserPassword(id, body.password);
  }

  @Put('users/:id/email')
  changeEmail(@Param('id') id: string, @Body() body: { email: string }) {
    return this.adminService.changeUserEmail(id, body.email);
  }

  @Delete('devices/:deviceId')
  revokeDevice(@Param('deviceId') deviceId: string) {
    return this.adminService.revokeUserDevice(deviceId);
  }

  @Get('questions')
  getQuestions(
    @Query('page') page?: string,
    @Query('themeId') themeId?: string,
    @Query('subThemeId') subThemeId?: string,
    @Query('search') search?: string,
    @Query('language') language?: string,
    @Query('target') target?: string,
    @Query('inactive') inactive?: string,
  ) {
    return this.adminService.getQuestions(page ? parseInt(page) : 1, 20, themeId, search, subThemeId, language, target, inactive === 'true');
  }

  // Quiz en images (outil admin temporaire) : QCM illustrés d'un parcours (Résidanat par défaut)
  @Get('questions/with-images')
  getQuestionsWithImages(@Query('target') target?: string) {
    return this.adminService.getQuestionsWithImages(target || 'RESIDENT');
  }

  @Put('questions/:id')
  updateQuestion(@Param('id') id: string, @Body() body: any) {
    return this.adminService.updateQuestion(id, body);
  }

  @Post('questions/:id/image')
  @UseInterceptors(FileInterceptor('image', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadQuestionImage(@Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Aucun fichier fourni');
    const url = await this.storageService.uploadImage(file);
    if (!url) throw new BadRequestException('Échec de l\'upload');
    await this.adminService.updateQuestion(id, { imageUrl: url });
    return { imageUrl: url };
  }

  @Delete('questions/:id')
  deleteQuestion(@Param('id') id: string) {
    return this.adminService.deleteQuestion(id);
  }

  @Delete('questions')
  deleteAllQuestions(@Query('target') target?: string) {
    return this.adminService.deleteAllQuestions(target);
  }

  @Delete('themes')
  deleteAllThemes() {
    return this.adminService.deleteAllThemes();
  }

  @Get('payments/pending')
  getPendingPayments() {
    return this.paymentsService.getPendingPaymentsWithInvites();
  }

  @Post('payments/:id/validate')
  validatePayment(@Param('id') id: string, @Req() req: any, @Body() body: any) {
    return this.paymentsService.validatePayment(id, req.user.sub, body?.gifted === true);
  }

  @Post('payments/:id/reject')
  rejectPayment(@Param('id') id: string, @Req() req: any, @Body() body: any) {
    return this.paymentsService.rejectPayment(id, req.user.sub, body.reason);
  }

  // Enregistrer un paiement reçu hors plateforme (capture facultative), éventuellement offert
  @Post('users/:id/payments')
  @UseInterceptors(FileInterceptor('receipt', {
    storage: memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ok = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.mimetype);
      cb(ok ? null : new BadRequestException('Type de fichier non autorisé'), ok);
    },
  }))
  recordPayment(@Param('id') id: string, @Req() req: any, @Body() body: any, @UploadedFile() receipt?: Express.Multer.File) {
    const flag = (v: any) => v === true || v === 'true';
    return this.paymentsService.adminRecordPayment(id, req.user.sub, {
      amount: body.amount !== undefined ? Number(body.amount) : undefined,
      planType: body.planType, operator: body.operator,
      offered: flag(body.offered), activate: flag(body.activate),
      durationDays: body.durationDays ? Number(body.durationDays) : undefined,
    }, receipt);
  }

  @Post('payments/:id/mark-gifted')
  markPaymentGifted(@Param('id') id: string) {
    return this.paymentsService.markPaymentGifted(id);
  }

  @Post('import')
  importData(@Body() body: any) {
    const { target, ...data } = body;
    return this.adminService.importFromParser(data, 'FR', (target as string)?.toUpperCase() || 'INFIRMIER');
  }

  @Get('sessions')
  getSessions() {
    return this.adminService.getSessions();
  }

  @Get('settings')
  getSettings() {
    return this.adminService.getSettings();
  }

  @Put('settings/:key')
  setSetting(@Param('key') key: string, @Body() body: { value: string }) {
    return this.adminService.setSetting(key, body.value);
  }

  @Get('pdf-downloads')
  getPdfDownloads(@Query('filename') filename?: string) {
    return this.adminService.getPdfDownloads(filename);
  }

  // ── Fiches Mémo ──
  @Get('fiches-memo')
  getFichesMemo() {
    return this.adminService.getFichesMemo();
  }

  @Post('fiches-memo')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  async createFicheMemo(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { title: string; target: string; lang: string },
  ) {
    if (!file) throw new BadRequestException('Fichier requis');
    const fileUrl = await this.storageService.uploadFiche(file);
    if (!fileUrl) throw new BadRequestException('Erreur upload fichier');
    return this.adminService.createFicheMemo({ title: body.title, fileUrl, target: body.target, lang: body.lang || 'FR' });
  }

  @Patch('fiches-memo/:id')
  updateFicheMemo(@Param('id') id: string, @Body() body: { title?: string; target?: string; lang?: string }) {
    return this.adminService.updateFicheMemo(id, body);
  }

  @Put('fiches-memo/:id/toggle-visibility')
  toggleFicheVisibility(@Param('id') id: string) {
    return this.adminService.toggleFicheVisibility(id);
  }

  @Delete('fiches-memo/:id')
  deleteFicheMemo(@Param('id') id: string) {
    return this.adminService.deleteFicheMemo(id);
  }
}
