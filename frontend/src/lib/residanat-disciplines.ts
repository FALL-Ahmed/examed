/**
 * Regroupement des chapitres du Résidanat par discipline (document « liste des modules », programme officiel).
 * Clé = ordre du module (1 Sciences fondamentales, 2 Pathologie médicale, 3 Pathologie chirurgicale) ;
 * chaque discipline liste les numéros officiels des chapitres (= champ `order` du sous-thème en base).
 * Un chapitre absent de cette table est affiché dans « Autres chapitres » (jamais masqué).
 */
export type Discipline = { name: string; orders: number[] };

export const RESIDANAT_DISCIPLINES: Record<number, Discipline[]> = {
  1: [
    { name: 'Anatomie', orders: [22, 23, 24, 25, 26, 27, 28, 29, 30] },
    { name: 'Physiologie', orders: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
    { name: 'Hématologie fondamentale', orders: [13, 14, 15] },
    { name: 'Immunologie', orders: [16] },
    { name: 'Anatomie pathologique', orders: [17, 18] },
    { name: 'Génétique et biologie moléculaire', orders: [19] },
    { name: 'Biochimie', orders: [20] },
    { name: 'Biologie cellulaire', orders: [21] },
  ],
  2: [
    { name: 'Cardiologie et médecine vasculaire', orders: [1, 2, 3, 4, 5, 6, 7, 8] },
    { name: 'Pneumologie', orders: [10, 11, 12, 14] },
    { name: 'Neurologie', orders: [15, 16, 17, 18, 19] },
    { name: 'Gastro-entérologie et hépatologie', orders: [20, 21, 23, 24, 25, 26] },
    { name: 'Néphrologie', orders: [27, 28, 29, 30] },
    { name: 'Infectiologie', orders: [32, 33, 34, 35, 36, 37] },
    { name: 'Hématologie', orders: [22, 38, 39, 40] },
    { name: 'Endocrinologie et diabétologie', orders: [41, 42, 43] },
    { name: 'Urgences et réanimation médicale', orders: [9, 13, 44] },
    { name: 'Médecine interne et rhumatologie', orders: [45, 46] },
    { name: 'Gynécologie-obstétrique', orders: [31] },
    { name: 'Psychiatrie', orders: [47, 48, 49] },
  ],
  3: [
    { name: 'Chirurgie digestive et viscérale', orders: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16] },
    { name: 'Chirurgie vasculaire', orders: [1, 2] },
    { name: 'Chirurgie thoracique', orders: [3] },
    { name: 'Orthopédie et traumatologie', orders: [18, 19, 20, 21, 22, 23] },
    { name: 'Neurochirurgie', orders: [17] },
    { name: 'Urologie', orders: [24, 25, 26, 27, 28] },
    { name: 'Gynécologie chirurgicale et sénologie', orders: [30, 31, 32, 33] },
    { name: 'Chirurgie pédiatrique', orders: [34] },
    { name: 'ORL', orders: [35, 36] },
    { name: 'Urgences chirurgicales et réanimation', orders: [14, 29] },
  ],
};

/** Répartit les chapitres d'un module en disciplines (ordre du programme), le reste dans « Autres chapitres ». */
export function groupByDiscipline<T extends { order: number }>(moduleOrder: number, subs: T[]): { name: string; subs: T[] }[] {
  const table = RESIDANAT_DISCIPLINES[moduleOrder];
  if (!table) return [{ name: '', subs }];
  const byOrder = new Map(subs.map((s) => [s.order, s]));
  const used = new Set<number>();
  const groups = table
    .map((d) => ({ name: d.name, subs: d.orders.map((o) => { used.add(o); return byOrder.get(o); }).filter(Boolean) as T[] }))
    .filter((g) => g.subs.length);
  const rest = subs.filter((s) => !used.has(s.order));
  if (rest.length) groups.push({ name: 'Autres chapitres', subs: rest });
  return groups;
}
