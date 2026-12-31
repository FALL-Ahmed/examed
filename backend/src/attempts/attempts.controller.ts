import { Controller, Post, Get, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsNumber, IsIn, IsArray, IsBoolean } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AttemptsService } from './attempts.service';

class StartAttemptDto {
  @IsIn(['PRACTICE', 'EXAM', 'REVIEW'])
  mode: 'PRACTICE' | 'EXAM' | 'REVIEW';

  @IsOptional() @IsString()
  themeId?: string;

  @IsOptional() @IsArray()
  themeIds?: string[];

  @IsOptional() @IsString()
  subThemeId?: string;

  @IsOptional() @IsArray()
  subThemeIds?: string[];

  @IsOptional() @IsNumber()
  count?: number;

  @IsOptional() @IsNumber()
  durationMinutes?: number;

  @IsOptional() @IsString()
  language?: string;

  @IsOptional() @IsArray() @IsString({ each: true })
  questionIds?: string[];

  // Uniquement des questions jamais répondues par l'utilisateur (« nouvelles questions »)
  @IsOptional() @IsBoolean()
  excludeAnswered?: boolean;

  // Questions jamais faites, déjà faites, ou moitié-moitié
  @IsOptional() @IsIn(['new', 'old', 'mixed'])
  pool?: 'new' | 'old' | 'mixed';
}

class SubmitAnswerDto {
  @IsString()
  questionId: string;

  @IsString()
  answer: string;
}

@ApiTags('Attempts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('attempts')
export class AttemptsController {
  constructor(private attemptsService: AttemptsService) {}

  @Post('start')
  start(@Req() req: any, @Body() dto: StartAttemptDto) {
    return this.attemptsService.startAttempt(req.user.sub, req.user.role, dto);
  }

  @Post(':id/answer')
  answer(@Req() req: any, @Param('id') id: string, @Body() dto: SubmitAnswerDto) {
    return this.attemptsService.submitAnswer(req.user.sub, id, dto, req.user.role);
  }

  @Post(':id/finish')
  finish(@Req() req: any, @Param('id') id: string) {
    return this.attemptsService.finishAttempt(req.user.sub, id);
  }

  @Get(':id/review')
  review(@Req() req: any, @Param('id') id: string) {
    return this.attemptsService.getAttemptReview(req.user.sub, id);
  }

  @Get('history/me')
  history(@Req() req: any) {
    return this.attemptsService.getUserHistory(req.user.sub);
  }

  @Get('weak-theme')
  weakTheme(@Req() req: any) {
    return this.attemptsService.getWeakTheme(req.user.sub);
  }

  // Progression par chapitre : questions déjà faites et réussies (dernière réponse), pour l'écran de sélection
  @Get('subtheme-stats')
  subThemeStats(@Req() req: any) {
    return this.attemptsService.getSubThemeStats(req.user.sub);
  }

  @Get('theme-progress')
  themeProgress(
    @Req() req: any,
    @Query('themeId') themeId?: string,
    @Query('subThemeId') subThemeId?: string,
    @Query('excludeId') excludeId?: string,
  ) {
    return this.attemptsService.getThemeProgress(req.user.sub, themeId, subThemeId, excludeId);
  }
}
