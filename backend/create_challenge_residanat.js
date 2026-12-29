// Challenge de lancement Résidanat : importe les 100 QCM (3 fichiers Word du fournisseur, parsés en JSON)
// dans un thème caché (target RESIDENT_CHALLENGE, non publié : jamais visible dans la banque),
// puis crée les 3 épreuves (ExamenBlanc kind CONCOURS, target RESIDENT, ouvertes à tous).
// Usage : node create_challenge_residanat.js <challenge.json> <startsAtISO> <endsAtISO> <resultsAtISO>
// Rejouable : si le thème existe déjà, rien n'est réimporté.
const fs = require('fs');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const PARTS = [
  { mod: 'SF', name: 'Sciences fondamentales', durationMin: 40 },
  { mod: 'PM', name: 'Pathologie médicale', durationMin: 50 },
  { mod: 'PC', name: 'Pathologie chirurgicale', durationMin: 40 },
];
const THEME = { name: 'Challenge Résidanat', language: 'FR', target: 'RESIDENT_CHALLENGE' };
const stripRefs = (s) => s.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '').trim();

async function main() {
  const [file, startsAt, endsAt, resultsAt] = process.argv.slice(2);
  if (!file || !startsAt || !endsAt || !resultsAt) throw new Error('arguments manquants');
  const qs = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (qs.length !== 100) throw new Error(`100 QCM attendus, ${qs.length} trouvés`);

  const exists = await prisma.theme.findUnique({ where: { name_language_target: THEME } });
  if (exists) throw new Error('Le thème du challenge existe déjà : rien à faire');

  const result = await prisma.$transaction(async (tx) => {
    const theme = await tx.theme.create({ data: { ...THEME, isPublished: false, order: 999 } });
    const out = [];
    for (const [i, part] of PARTS.entries()) {
      const sub = await tx.subTheme.create({ data: { name: part.name, order: i + 1, themeId: theme.id } });
      const items = qs.filter((q) => q.mod === part.mod);
      const ids = [];
      for (const [j, q] of items.entries()) {
        const created = await tx.question.create({
          data: {
            text: q.text.trim(),
            choiceA: q.ch.A.trim(), choiceB: q.ch.B.trim(), choiceC: q.ch.C.trim(), choiceD: q.ch.D.trim(), choiceE: (q.ch.E || '').trim(),
            correctAnswer: q.ans,
            explanation: stripRefs(q.expl),
            order: j + 1,
            subThemeId: sub.id,
          },
          select: { id: true },
        });
        ids.push(created.id);
      }
      const eb = await tx.examenBlanc.create({
        data: {
          title: `Challenge Résidanat — ${part.name}`,
          descriptionFr: `${items.length} QCM · ${part.durationMin} minutes`,
          startsAt: new Date(startsAt), endsAt: new Date(endsAt), resultsAt: new Date(resultsAt),
          questionIdsFr: ids, questionIdsAr: [],
          totalQ: ids.length, durationMin: part.durationMin,
          isActive: true, requiresAccount: false, target: 'RESIDENT', kind: 'CONCOURS',
        },
      });
      out.push({ part: part.name, examenBlancId: eb.id, subThemeId: sub.id, questions: ids.length, durationMin: part.durationMin });
      // createdAt distinct : l'ordre d'affichage des épreuves suit l'ordre de création
      await new Promise((r) => setTimeout(r, 20));
    }
    return { themeId: theme.id, parts: out };
  }, { timeout: 120000 });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => { console.error(e.message || e); process.exit(1); }).finally(() => prisma.$disconnect());
