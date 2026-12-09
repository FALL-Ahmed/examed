// Pass Concours : accès d'1 an
export const CONCOURS_PLAN_DAYS = 365;
// Solo et Pack Amis : accès de 6 mois (durée annoncée sur le site)
export const STANDARD_PLAN_DAYS = 180;

/** Durée d'accès d'une formule, fixée côté serveur (la durée envoyée par le navigateur est ignorée). */
export function planDays(planType?: string | null): number {
  return planType === 'CONCOURS' ? CONCOURS_PLAN_DAYS : STANDARD_PLAN_DAYS;
}
