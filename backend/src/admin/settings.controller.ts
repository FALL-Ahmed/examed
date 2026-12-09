import { Controller, Get, Query } from '@nestjs/common';
import { AdminService } from './admin.service';
import { CONCOURS_PLAN_DAYS, STANDARD_PLAN_DAYS } from '../common/utils/plans';

const OPERATOR_DEFAULTS: Record<string, { name: string; phone: string }> = {
  BANKILY: { name: 'Bankily', phone: '+222 20 00 00 01' },
  MASRIVI: { name: 'Masrivi', phone: '+222 30 00 00 01' },
  SEDAD:   { name: 'Sedad',   phone: '+222 40 00 00 01' },
};

@Controller('settings')
export class SettingsController {
  constructor(private adminService: AdminService) {}

  @Get('price')
  async getPrice() {
    const raw = await this.adminService.getSetting('PREMIUM_PRICE');
    return { price: raw ? parseInt(raw) : 500 };
  }

  @Get('whatsapp')
  async getWhatsapp() {
    const phone = await this.adminService.getSetting('WHATSAPP_PHONE');
    return { phone: phone ?? null };
  }

  // Tarifs : le Résidanat a ses propres réglages (préfixe RES_), modifiables sans toucher aux autres profils
  @Get('pricing')
  async getPricing(@Query('profile') profile?: string) {
    const P = profile === 'resident' ? 'RES_' : '';
    const [price1m, priceGroup, groupMin, priceConcours] = await Promise.all([
      this.adminService.getSetting(`${P}PRICE_1M`),
      this.adminService.getSetting(`${P}PRICE_GROUP_PER_PERSON`),
      this.adminService.getSetting(`${P}GROUP_MIN_MEMBERS`),
      this.adminService.getSetting(`${P}PRICE_CONCOURS`),
    ]);
    return {
      solo1m:    { price: price1m    ? parseInt(price1m)    : 1000, duration: STANDARD_PLAN_DAYS },
      concours:  { price: priceConcours ? parseInt(priceConcours) : 1000, duration: CONCOURS_PLAN_DAYS },
      groupPerP: { price: priceGroup ? parseInt(priceGroup) : 700 },
      groupMin:  groupMin ? parseInt(groupMin) : 3,
    };
  }

  @Get('contact')
  async getContact() {
    const [whatsapp, email] = await Promise.all([
      this.adminService.getSetting('WHATSAPP_PHONE'),
      this.adminService.getSetting('SUPPORT_EMAIL'),
    ]);
    return { whatsapp: whatsapp ?? null, email: email ?? null };
  }

  @Get('operators')
  async getOperators() {
    const keys = Object.keys(OPERATOR_DEFAULTS).map((id) => `${id}_PHONE`);
    const values = await Promise.all(keys.map((k) => this.adminService.getSetting(k)));
    return Object.keys(OPERATOR_DEFAULTS).map((id, i) => ({
      id,
      name: OPERATOR_DEFAULTS[id].name,
      phone: values[i] ?? OPERATOR_DEFAULTS[id].phone,
    }));
  }

  @Get('features')
  async getFeatures() {
    const [fichesMemo, residanat] = await Promise.all([
      this.adminService.getSetting('FICHES_MEMO_ENABLED'),
      this.adminService.getSetting('RESIDANAT_REGISTRATION_ENABLED'),
    ]);
    return {
      fichesMemoEnabled: fichesMemo !== 'false',          // activé par défaut
      residanatRegistrationEnabled: residanat !== 'false', // inscriptions Résidanat ouvertes par défaut
    };
  }

  @Get('promo')
  async getPromo(@Query('profile') profile?: string) {
    if (profile === 'resident') return this.getResidentPromo();
    const [active, discount, endDate, includesGroup, bioActive, bioDiscount, bioEndDate, bioIncludesGroup, soloPrice, groupPerPerson, price1m, priceGroup] = await Promise.all([
      this.adminService.getSetting('PROMO_ACTIVE'),
      this.adminService.getSetting('PROMO_DISCOUNT'),
      this.adminService.getSetting('PROMO_END_DATE'),
      this.adminService.getSetting('PROMO_INCLUDES_GROUP'),
      this.adminService.getSetting('PROMO_BIO_ACTIVE'),
      this.adminService.getSetting('PROMO_BIO_DISCOUNT'),
      this.adminService.getSetting('PROMO_BIO_END_DATE'),
      this.adminService.getSetting('PROMO_BIO_INCLUDES_GROUP'),
      this.adminService.getSetting('PROMO_PRICE_SOLO'),
      this.adminService.getSetting('PROMO_PRICE_GROUP_PP'),
      this.adminService.getSetting('PRICE_1M'),
      this.adminService.getSetting('PRICE_GROUP_PER_PERSON'),
    ]);
    // Prix promo fixes (facultatifs) : s'ils sont renseignés, ils remplacent le pourcentage
    const fixed = (v: string | null) => (v && parseInt(v) > 0 ? parseInt(v) : null);
    const pct = discount ? parseInt(discount) : 30;
    // Réduction réelle affichée (« -65 % ») : calculée depuis les prix fixes s'il y en a
    const realPct = (promoPrice: number | null, base: string | null) => {
      const b = base ? parseInt(base) : 0;
      return promoPrice && b > 0 ? Math.round((1 - promoPrice / b) * 100) : pct;
    };
    const soloPct = realPct(fixed(soloPrice), price1m);
    const groupPct = includesGroup === 'true' ? realPct(fixed(groupPerPerson), priceGroup) : 0;
    return {
      active: active === 'true',
      discount: pct,
      maxPct: Math.max(soloPct, groupPct),
      endDate: endDate ?? null,
      includesGroup: includesGroup === 'true',
      soloPrice: fixed(soloPrice),
      groupPerPerson: fixed(groupPerPerson),
      bio: {
        active: bioActive === 'true',
        discount: bioDiscount ? parseInt(bioDiscount) : 30,
        endDate: bioEndDate ?? null,
        includesGroup: bioIncludesGroup === 'true',
      },
    };
  }

  // Promo propre au Résidanat (clés RES_PROMO_*) — même format de réponse que /settings/promo
  private async getResidentPromo() {
    const [active, discount, endDate, includesGroup, soloPrice, groupPerPerson, price1m, priceGroup] = await Promise.all([
      this.adminService.getSetting('RES_PROMO_ACTIVE'),
      this.adminService.getSetting('RES_PROMO_DISCOUNT'),
      this.adminService.getSetting('RES_PROMO_END_DATE'),
      this.adminService.getSetting('RES_PROMO_INCLUDES_GROUP'),
      this.adminService.getSetting('RES_PROMO_PRICE_SOLO'),
      this.adminService.getSetting('RES_PROMO_PRICE_GROUP_PP'),
      this.adminService.getSetting('RES_PRICE_1M'),
      this.adminService.getSetting('RES_PRICE_GROUP_PER_PERSON'),
    ]);
    const fixed = (v: string | null) => (v && parseInt(v) > 0 ? parseInt(v) : null);
    const pct = discount ? parseInt(discount) : 30;
    const realPct = (promoPrice: number | null, base: string | null) => {
      const b = base ? parseInt(base) : 0;
      return promoPrice && b > 0 ? Math.round((1 - promoPrice / b) * 100) : pct;
    };
    const soloPct = realPct(fixed(soloPrice), price1m);
    const groupPct = includesGroup === 'true' ? realPct(fixed(groupPerPerson), priceGroup) : 0;
    return {
      active: active === 'true',
      discount: pct,
      maxPct: Math.max(soloPct, groupPct),
      endDate: endDate ?? null,
      includesGroup: includesGroup === 'true',
      soloPrice: fixed(soloPrice),
      groupPerPerson: fixed(groupPerPerson),
      bio: { active: false, discount: 0, endDate: null, includesGroup: false },
    };
  }
}
