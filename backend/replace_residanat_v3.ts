/**
 * Remplacement complet du contenu Résidanat par l'édition v3 du fournisseur (29/12/2026, 9 030 QCM + 5 QCM « Bloc 4 sein » retranscrits).
 * - Réutilise les sous-thèmes existants (mêmes id → liens et réglages conservés), en crée un seul (Cellule normale).
 * - Pour chaque chapitre : supprime ses anciennes questions puis insère les nouvelles, dans une transaction.
 * - Images : envoyées dans question-images/residanat/v3/<hash>.jpg ; énoncé → imageUrl, commentaire → [[image:URL]].
 * Sauvegarde préalable : D:\Telechargement\Sauvegarde_Residanat_avant_edition_v3_2026-12-29.json
 * Usage : npx ts-node --transpile-only replace_residanat_v3.ts <dossier contenant plan.json et jpg/> [--dry-run]
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';

const prisma = new PrismaClient();
function env(key: string) {
  const txt = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
  const m = new RegExp(`^${key}="?([^"\\n]+)"?`, 'm').exec(txt);
  if (!m) throw new Error('Variable manquante dans .env : ' + key);
  return m[1];
}
type Q = { text: string; A: string; B: string; C: string; D: string; E: string; answer: string; explanation: string; image: string | null };
type Ch = { module: string; order: number; subThemeId: string | null; name: string; questions: Q[] };

async function main() {
  const dir = process.argv[2];
  const dry = process.argv.includes('--dry-run');
  const plan: Ch[] = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  const themes = await prisma.theme.findMany({ where: { target: 'RESIDENT' } });
  const themeId = (m: string) => { const t = themes.find((x) => x.name === m); if (!t) throw new Error('Module introuvable : ' + m); return t.id; };

  // 1. Images
  const locals = new Set<string>();
  for (const c of plan) for (const q of c.questions) {
    if (q.image) locals.add(q.image);
    for (const m of q.explanation.matchAll(/\[\[image:(jpg\/[^\]]+)\]\]/g)) locals.add(m[1]);
  }
  const url = new Map<string, string>();
  if (!dry) {
    const supabase = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_KEY'));
    for (const l of locals) {
      const key = 'residanat/v3/' + path.basename(l);
      const { error } = await supabase.storage.from('question-images').upload(key, fs.readFileSync(path.join(dir, l)), { contentType: 'image/jpeg', upsert: true });
      if (error) throw new Error(`Upload ${l} : ${error.message}`);
      url.set(l, supabase.storage.from('question-images').getPublicUrl(key).data.publicUrl);
    }
  }
  console.log(`Images : ${locals.size} ${dry ? '(non envoyées, simulation)' : 'envoyées'}`);
  const fix = (s: string) => s.replace(/\[\[image:(jpg\/[^\]]+)\]\]/g, (_, l) => `[[image:${dry ? 'URL/' + l : url.get(l)}]]`);

  // 2. Chapitres
  let total = 0, deleted = 0, created = 0;
  for (const c of plan) {
    const data = (subThemeId: string) => c.questions.map((q, i) => ({
      text: q.text, choiceA: q.A, choiceB: q.B, choiceC: q.C, choiceD: q.D, choiceE: q.E, correctAnswer: q.answer,
      explanation: fix(q.explanation), imageUrl: q.image ? (dry ? 'URL/' + q.image : url.get(q.image)!) : null, order: i, isActive: true, subThemeId,
    }));
    const old = c.subThemeId ? await prisma.question.count({ where: { subThemeId: c.subThemeId } }) : 0;
    total += c.questions.length; deleted += old; if (!c.subThemeId) created++;
    if (dry) continue;
    await prisma.$transaction(async (tx) => {
      let sid = c.subThemeId;
      if (sid) {
        await tx.question.deleteMany({ where: { subThemeId: sid } });
        await tx.subTheme.update({ where: { id: sid }, data: { name: c.name, order: c.order } });
      } else {
        sid = (await tx.subTheme.create({ data: { name: c.name, order: c.order, themeId: themeId(c.module) } })).id;
      }
      await tx.question.createMany({ data: data(sid) });
    }, { timeout: 120000 });
    process.stdout.write('.');
  }
  console.log(`\nChapitres : ${plan.length} (dont ${created} nouveau) · anciennes questions ${dry ? 'à supprimer' : 'supprimées'} : ${deleted} · nouvelles ${dry ? 'à insérer' : 'insérées'} : ${total}`);

  // 3. Vérification
  if (!dry) {
    for (const m of ['Sciences fondamentales', 'Pathologie médicale', 'Pathologie chirurgicale']) {
      const subs = await prisma.subTheme.findMany({ where: { themeId: themeId(m) }, select: { _count: { select: { questions: true } } } });
      console.log(`${m} : ${subs.length} chapitres · ${subs.reduce((a, s) => a + s._count.questions, 0)} QCM`);
    }
  }
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
