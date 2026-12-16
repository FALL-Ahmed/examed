import { Controller, Get, Post, Patch, Body, Req, Param, Query, Res, UseGuards, NotFoundException, HttpException, HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get('me')
  getMe(@Req() req: any) {
    return this.usersService.findById(req.user.sub);
  }

  @Get('me/stats')
  getStats(@Req() req: any) {
    return this.usersService.getStats(req.user.sub);
  }

  @Patch('me')
  updateMe(@Req() req: any, @Body() body: { fullName?: string; gender?: string; phone?: string; wilaya?: string; profession?: string }) {
    return this.usersService.updateMe(req.user.sub, body);
  }

  @Post('track-pdf')
  trackPdf(@Req() req: any, @Body() body: { filename: string; source?: string }) {
    return this.usersService.trackPdfDownload(req.user.sub, body.filename || 'fiche-memo.pdf', body.source || 'app');
  }

  @Get('fiches-memo')
  getFichesMemo(@Req() req: any, @Query('lang') lang?: string) {
    return this.usersService.getFichesMemo(req.user.sub, lang);
  }

  @Get('fiches-memo/:id/view')
  async viewFiche(@Param('id') id: string, @Req() req: any, @Res() res: Response) {
    const buffer = await this.usersService.getFicheWatermarked(req.user.sub, id);
    if (!buffer) throw new NotFoundException('Fiche introuvable');
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    res.end(buffer);
  }

  // Téléchargement d'une fiche : fichier joint, limité par élève et par jour, gardé 7 jours par le navigateur
  @Get('fiches-memo/:id/download')
  async downloadFiche(@Param('id') id: string, @Req() req: any, @Res() res: Response) {
    const result = await this.usersService.downloadFiche(req.user.sub, id);
    if (result === 'LIMIT') {
      throw new HttpException('Limite de téléchargements atteinte pour aujourd’hui. Réessayez demain.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!result) throw new NotFoundException('Fiche introuvable');
    const ascii = result.filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w .()-]+/g, '').trim() || 'fiche-memo.jpg';
    res.set({
      'Content-Type': 'image/jpeg',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
      'Cache-Control': 'private, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(result.buffer);
  }

  @Get('fiches-memo/:id/thumb')
  async thumbFiche(@Param('id') id: string, @Req() req: any, @Res() res: Response) {
    const result = await this.usersService.getFicheThumbnail(req.user.sub, id);
    if (!result) throw new NotFoundException('Fiche introuvable');
    res.set({ 'Content-Type': result.contentType, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(result.buffer);
  }
}
