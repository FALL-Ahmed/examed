'use client';
import { Suspense, useState, useEffect, memo } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { authApi, settingsApi, freemiumApi } from '@/lib/api';
import { useLang } from '@/components/LanguageProvider';
import { computePrices, SHOW_PACK_SPECIAL } from '@/lib/promo';
import { BookOpen, Loader2, Eye, EyeOff, Copy, CheckCheck, Upload, X, MessageCircle, Gift, Crown } from 'lucide-react';
import { LanguageSwitcherLight } from '@/components/LanguageSwitcher';

declare function gtag(...args: any[]): void;
const gtrack = (event: string, params?: Record<string, any>) => {
  if (typeof gtag !== 'undefined') gtag('event', event, params);
};

const pad = (n: number) => String(n).padStart(2, '0');

const CountdownTimer = memo(({ isAr, endDate }: { isAr: boolean; endDate?: string | null }) => {
  const [t, setT] = useState({ h: 0, m: 0, s: 0 });
  useEffect(() => {
    const target = endDate ? new Date(endDate).getTime() + 86400000 : Date.now() + 24 * 3600 * 1000;
    const tick = () => {
      const diff = target - Date.now();
      if (diff <= 0) { setT({ h: 0, m: 0, s: 0 }); return; }
      setT({ h: Math.floor(diff / 3600000), m: Math.floor((diff % 3600000) / 60000), s: Math.floor((diff % 60000) / 1000) });
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endDate]);
  return (
    <div className="flex items-center gap-1.5 mt-1">
      {[
        { v: pad(t.h), l: isAr ? 'س' : 'h' },
        { v: pad(t.m), l: isAr ? 'د' : 'm' },
        { v: pad(t.s), l: isAr ? 'ث' : 's' },
      ].map(({ v, l }, i) => (
        <div key={i} className="flex items-center gap-1">
          <span className="bg-red-700 text-white font-extrabold text-sm px-2 py-0.5 rounded-md tabular-nums">{v}</span>
          <span className="text-red-400 text-xs font-semibold">{l}</span>
          {i < 2 && <span className="text-red-400 font-bold mx-0.5">:</span>}
        </div>
      ))}
    </div>
  );
});



const OPERATORS = [
  { id: 'BANKILY', name: 'Bankily', image: '/images/bankily.png' },
  { id: 'MASRIVI', name: 'Masrivi', image: '/images/masrivi.png' },
  { id: 'SEDAD',   name: 'Sedad',   image: '/images/sedad.png'   },
];

function RegisterContent() {
  const searchParams = useSearchParams();
  const { t, lang } = useLang();
  const isAr = lang === 'ar';

  // Rubrique choisie sur l'accueil : ?concours=residanat → seul le Résidanat ; ?concours=sante → infirmier, sage-femme, biologiste.
  // (?profil=resident, ancien lien de la page /residanat, équivaut à ?concours=residanat)
  // « Recrutement fonction publique » propose les mêmes profils que le concours de santé
  const concoursParam = searchParams.get('concours') ?? (searchParams.get('profil') === 'resident' ? 'residanat' : null);
  const concoursAsked = concoursParam === 'fonction-publique' ? 'sante' : concoursParam;
  // Inscriptions Résidanat ouvertes/fermées depuis l'admin : si fermées, on propose les profils du concours de santé
  const [resOpen, setResOpen] = useState(true);
  const residanatClosed = !resOpen && concoursAsked === 'residanat';
  const concours = residanatClosed ? 'sante' : concoursAsked;
  const [form, setForm] = useState({
    firstName: '', lastName: '', email: '', password: '', profession: concoursAsked === 'residanat' ? 'resident' : '', phone: '',
  });
  const [showPwd, setShowPwd] = useState(false);
  const [formError, setFormError] = useState('');

  const [operators, setOperators] = useState<Record<string, string>>({});
  const [pricing, setPricing] = useState<any>({ solo1m: { price: 1000 }, groupPerP: { price: 700 }, groupMin: 3 });
  const [promoSettings, setPromoSettings] = useState<{ active: boolean; discount: number; endDate?: string | null; includesGroup?: boolean; bio?: { active: boolean; discount: number; endDate?: string | null; includesGroup?: boolean } } | null>(null);
  const planParam = searchParams.get('plan');
  const [selectedPlan, setSelectedPlan] = useState<'SOLO_1M' | 'CONCOURS' | 'GROUP'>(
    planParam === 'GROUP' ? 'GROUP' : planParam === 'SOLO_1M' || !SHOW_PACK_SPECIAL ? 'SOLO_1M' : 'CONCOURS'
  );
  const [groupSize, setGroupSize] = useState(3);
  const [groupEmailsText, setGroupEmailsText] = useState('');
  const [selectedOp, setSelectedOp] = useState('');
  const [copied, setCopied] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [started, setStarted] = useState(false);
  const [waPhone, setWaPhone] = useState<string | null>(null);
  // Champ piège : invisible pour un humain, rempli par les robots
  const [website, setWebsite] = useState('');
  // Essai gratuit : proposé uniquement pendant une campagne ouverte (réglée dans l'admin)
  const [freemium, setFreemium] = useState<{ open: boolean; endDate: string | null }>({ open: false, endDate: null });
  const [accessMode, setAccessMode] = useState<'PAID' | 'FREEMIUM'>(planParam === 'FREEMIUM' ? 'FREEMIUM' : 'PAID');
  const isResident = form.profession === 'resident';
  // Pas d'essai gratuit pour le Résidanat (aucun chapitre gratuit défini pour ce parcours)
  const isFreemium = freemium.open && accessMode === 'FREEMIUM' && !isResident;

  useEffect(() => {
    freemiumApi.status().then((r) => setFreemium(r.data)).catch(() => {});
    settingsApi.features().then((r) => {
      if (r.data.residanatRegistrationEnabled === false) {
        setResOpen(false);
        setForm((f) => (f.profession === 'resident' ? { ...f, profession: '' } : f));
      }
    }).catch(() => {});
    settingsApi.whatsapp().then((r) => setWaPhone(r.data.phone)).catch(() => {});
    settingsApi.operators().then((r) => {
      const map: Record<string, string> = {};
      r.data.forEach((op: any) => { map[op.id] = op.phone; });
      setOperators(map);
    }).catch(() => {});
  }, []);

  // Tarifs et promo : ceux du Résidanat si le profil Résident est choisi, sinon les tarifs habituels
  useEffect(() => {
    const profile = isResident ? 'resident' : undefined;
    settingsApi.pricing(profile).then((r) => {
      setPricing(r.data);
      setGroupSize(r.data.groupMin ?? 5);
    }).catch(() => {});
    settingsApi.promo(profile).then((r) => setPromoSettings(r.data)).catch(() => {});
  }, [isResident]);

  const isBiologiste = form.profession === 'biologiste';
  const bioPromo = promoSettings?.bio;
  const solo1mBase = pricing.solo1m?.price ?? 500;
  const groupPerP  = pricing.groupPerP?.price ?? 400;
  // Prix promo : fixes si saisis dans l'admin, sinon pourcentage (calcul partagé avec /abonnement)
  const prices = computePrices({ soloBase: solo1mBase, perPerson: groupPerP, groupSize, promo: promoSettings, isBiologiste, concoursBase: pricing.concours?.price ?? 1400 });
  // Formule 1 an (plan CONCOURS, 365 jours côté serveur) : proposée à tous, recommandée
  const showPass = SHOW_PACK_SPECIAL;
  useEffect(() => { if (!showPass && selectedPlan === 'CONCOURS') setSelectedPlan('SOLO_1M'); }, [showPass, selectedPlan]);
  const promoActive = prices.active;
  const promoEndDate = prices.endDate;
  const promoIncludesGroup = prices.onGroup;
  const groupBase  = prices.groupBase;
  const solo1mPrice = prices.solo;
  const groupPrice  = prices.group;

  const concoursPrice = prices.concours;
  const computedAmount   = selectedPlan === 'SOLO_1M' ? solo1mPrice : selectedPlan === 'CONCOURS' ? concoursPrice : groupPrice;
  const computedDuration = selectedPlan === 'CONCOURS' ? (pricing.concours?.duration ?? 365) : 180; // indicatif : le serveur fixe la durée

  function set(key: string, value: string) {
    if (!started) { setStarted(true); gtrack('register_start', { lang }); }
    setForm((p) => ({ ...p, [key]: value }));
  }

  function scrollTo(id: string) {
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }

  function fail(msg: string, fieldId: string, reason: string) {
    setFormError(msg);
    scrollTo(fieldId);
    gtrack('register_error', { reason });
  }

  async function handleSubmit() {
    setFormError('');
    gtrack('register_submit_attempt', { plan: selectedPlan, lang });

    if (!form.firstName.trim() || !form.lastName.trim())
      return fail(isAr ? 'الاسم الأول والأخير مطلوبان' : 'Prénom et nom requis', 'field-name', 'missing_name');
    if (!form.email.trim())
      return fail(isAr ? 'البريد الإلكتروني مطلوب' : 'Email requis', 'field-email', 'missing_email');
    if (!form.phone.trim())
      return fail(isAr ? 'رقم الهاتف مطلوب' : 'Numéro de téléphone requis', 'field-phone', 'missing_phone');
    if (!form.profession)
      return fail(isAr ? 'يرجى تحديد مهنتك' : 'Veuillez sélectionner votre profession', 'field-profession', 'missing_profession');
    if (!form.password || form.password.length < 8)
      return fail(isAr ? 'كلمة المرور 8 أحرف على الأقل' : 'Mot de passe minimum 8 caractères', 'field-password', 'weak_password');
    if (isFreemium) return submitFreemium();
    if (!selectedOp)
      return fail(isAr ? 'اختر مشغل الدفع' : 'Choisissez un opérateur de paiement', 'field-operator', 'missing_operator');
    if (!receipt)
      return fail(isAr ? 'يرجى رفع إيصال الدفع' : 'Veuillez uploader votre reçu de paiement', 'field-receipt', 'missing_receipt');

    if (selectedPlan === 'GROUP') {
      const emails = groupEmailsText.split('\n').map((e: string) => e.trim()).filter(Boolean);
      const required = groupSize - 1;
      if (emails.length !== required)
        return fail(isAr ? `يجب إدخال ${required} بريد إلكتروني بالضبط.` : `Vous devez entrer exactement ${required} email${required > 1 ? 's' : ''}.`, 'field-group-emails', 'group_emails_count');
      const invalid = emails.filter((e: string) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
      if (invalid.length > 0)
        return fail((isAr ? 'بريد غير صالح: ' : 'Email invalide : ') + invalid[0], 'field-group-emails', 'invalid_email');
      const lowered = emails.map((e: string) => e.toLowerCase());
      if (new Set(lowered).size !== emails.length)
        return fail(isAr ? 'بعض الإيميلات مكررة.' : 'Certains emails sont en double.', 'field-group-emails', 'duplicate_emails');
      if (lowered.includes(form.email.trim().toLowerCase()))
        return fail(isAr ? 'بريدك لا يجب أن يظهر في قائمة الأعضاء.' : 'Votre email ne doit pas figurer dans la liste des membres.', 'field-group-emails', 'organizer_in_members');
    }

    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('fullName', `${form.firstName.trim()} ${form.lastName.trim()}`);
      if (website) fd.append('website', website);
      fd.append('email', form.email.trim());
      fd.append('password', form.password);
      if (form.profession) fd.append('profession', form.profession);
      if (form.phone.trim()) fd.append('phone', form.phone.trim());
      fd.append('operator', selectedOp);
      fd.append('amount', String(computedAmount));
      fd.append('paymentMethod', 'MOBILE_MONEY');
      fd.append('planType', selectedPlan);
      fd.append('durationDays', String(computedDuration));
      if (selectedPlan === 'GROUP') {
        fd.append('groupSize', String(groupSize));
        const emails = groupEmailsText.split('\n').map((e: string) => e.trim()).filter(Boolean);
        fd.append('groupEmails', JSON.stringify(emails));
      }
      fd.append('receipt', receipt!);
      const fpSource = typeof window !== 'undefined' ? localStorage.getItem('albourour_source') : null;
      if (fpSource) fd.append('source', fpSource);
      const utmSource = typeof window !== 'undefined' ? localStorage.getItem('albourour_utm_source') : null;
      if (utmSource) fd.append('utmSource', utmSource);

      await authApi.register(fd);
      const { data: ld } = await authApi.login({ email: form.email.trim(), password: form.password });
      const { default: Cookies } = await import('js-cookie');
      Cookies.set('access_token', ld.accessToken, { expires: 1 });
      Cookies.set('refresh_token', ld.refreshToken, { expires: 7 });

      gtrack('register_success', { plan: selectedPlan, operator: selectedOp, lang });
      window.location.href = '/pending';
    } catch (err: any) {
      const msg = err.response?.data?.message || 'server_error';
      setFormError(msg || (isAr ? 'حدث خطأ' : 'Une erreur est survenue'));
      gtrack('register_error', { reason: 'server_error', message: msg });
      setLoading(false);
    }
  }

  async function submitFreemium() {
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('fullName', `${form.firstName.trim()} ${form.lastName.trim()}`);
      if (website) fd.append('website', website);
      fd.append('email', form.email.trim());
      fd.append('password', form.password);
      fd.append('profession', form.profession);
      fd.append('phone', form.phone.trim());
      fd.append('planType', 'FREEMIUM');
      const fpSource = typeof window !== 'undefined' ? localStorage.getItem('albourour_source') : null;
      if (fpSource) fd.append('source', fpSource);
      const utmSource = typeof window !== 'undefined' ? localStorage.getItem('albourour_utm_source') : null;
      if (utmSource) fd.append('utmSource', utmSource);

      await authApi.register(fd);
      const { data: ld } = await authApi.login({ email: form.email.trim(), password: form.password });
      const { default: Cookies } = await import('js-cookie');
      Cookies.set('access_token', ld.accessToken, { expires: 1 });
      Cookies.set('refresh_token', ld.refreshToken, { expires: 7 });

      gtrack('register_success', { plan: 'FREEMIUM', lang });
      window.location.href = '/dashboard';
    } catch (err: any) {
      const msg = err.response?.data?.message || 'server_error';
      setFormError(msg || (isAr ? 'حدث خطأ' : 'Une erreur est survenue'));
      gtrack('register_error', { reason: 'server_error', message: msg });
      setLoading(false);
    }
  }

  function copyPhone() {
    const phone = operators[selectedOp];
    if (phone) { navigator.clipboard.writeText(phone.replace(/^\+?222\s*/, '')); setCopied(true); setTimeout(() => setCopied(false), 2000); }
  }

  const inputClass = 'w-full px-4 py-3 bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-300 focus:border-violet-400 transition text-sm placeholder:text-gray-400 text-gray-800';
  const labelClass = 'block text-sm font-semibold text-gray-700 mb-1.5';
  const selectedPhone = selectedOp ? operators[selectedOp]?.replace(/^\+?222\s*/, '') : null;

  const checkIcon = (
    <svg className="w-2.5 h-2.5 text-white" fill="currentColor" viewBox="0 0 20 20">
      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
    </svg>
  );

  return (
    <div className="h-screen flex overflow-hidden" dir={isAr ? 'rtl' : 'ltr'}>

      {/* Left panel — fixe, ne scrolle pas */}
      <div className="hidden lg:flex lg:w-[38%] flex-col justify-between p-12 relative overflow-hidden flex-shrink-0"
        style={{ background: 'linear-gradient(145deg,#0f0a2e 0%,#1a1040 50%,#0d1b3e 100%)' }}>
        <div className="absolute inset-0 opacity-[0.04]"
          style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.4) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.4) 1px,transparent 1px)', backgroundSize: '32px 32px' }} />
        <div className="absolute top-1/3 left-0 w-64 h-64 rounded-full blur-3xl opacity-20"
          style={{ background: 'radial-gradient(circle,#7c3aed,transparent)' }} />

        <div className="relative flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#7c3aed,#6366f1)' }}>
            <BookOpen className="w-4 h-4 text-white" />
          </div>
          <span className="text-white font-bold text-lg">{t('app.name')}</span>
        </div>

        <div className="relative space-y-8">
          <div>
            <p className="text-indigo-300 text-xs font-bold uppercase tracking-widest mb-3">
              {isResident
                ? (isAr ? 'مسابقة الإقامة — موريتانيا' : 'Concours de Résidanat — Mauritanie')
                : (isAr ? 'التحضير للمسابقات — موريتانيا' : 'Préparation aux concours — Mauritanie')}
            </p>
            <h2 className="text-3xl font-extrabold text-white leading-tight">
              {isAr ? 'أنشئ حسابك' : 'Créez votre compte'}
            </h2>
            <p className="text-white/45 text-sm mt-3 leading-relaxed max-w-xs">
              {isFreemium
                ? (isAr ? 'أنشئ حسابك وابدأ التدرب مجاناً، بدون دفع.' : 'Créez votre compte et commencez à vous entraîner gratuitement, sans paiement.')
                : isAr
                  ? 'أدخل معلوماتك وأرسل إيصال الدفع لتفعيل وصولك الكامل فوراً.'
                  : 'Renseignez vos informations et envoyez votre reçu pour activer votre accès immédiatement.'}
            </p>
          </div>

          <div className="space-y-2.5">
            {(isResident
              ? (isAr
                ? ['+8000 سؤال مصحّح ومعلّق عليه', '3 وحدات: العلوم الأساسية، الأمراض الباطنية، الأمراض الجراحية', 'المحتوى بالفرنسية', 'وصول فوري بعد التحقق']
                : ['8 000+ QCM corrigés et commentés', '3 modules : sciences fondamentales, pathologie médicale, pathologie chirurgicale', 'Contenu en français', 'Accès activé dès validation'])
              : (isAr
                ? ['أسئلة طبية معتمدة', 'للممرضين والأطباء والتقنيين', 'مكيّف مع المسابقات الموريتانية', 'وصول فوري بعد التحقق']
                : ['Questions médicales validées', 'Pour infirmiers, médecins, techniciens', 'Adapté aux concours mauritaniens', 'Accès activé dès validation'])
            ).map((item) => (
              <div key={item} className="flex items-center gap-2.5">
                <div className="w-1.5 h-1.5 rounded-full bg-violet-400 flex-shrink-0" />
                <span className="text-white/50 text-xs">{item}</span>
              </div>
            ))}
          </div>

          <div>
            <p className="text-white/30 text-xs mb-2.5">{isAr ? 'يُقبل الدفع عبر' : 'Paiement accepté via'}</p>
            <div className="flex items-center gap-3">
              {OPERATORS.map((op) => (
                <img key={op.id} src={op.image} alt={op.name} className="h-7 w-auto object-contain opacity-75" />
              ))}
            </div>
          </div>
        </div>

        <p className="relative text-white/20 text-xs">© 2025 Al Bourour · Mauritanie</p>
      </div>

      {/* Right form — seule partie qui scrolle */}
      <div className="flex-1 flex items-start justify-center p-6 bg-gray-50 overflow-y-auto relative h-full">
        <div className="absolute top-4 right-4">
          <LanguageSwitcherLight />
        </div>
        <div className="w-full max-w-lg py-8">

          <div className="lg:hidden flex items-center gap-2 mb-6">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#7c3aed,#6366f1)' }}>
              <BookOpen className="w-4 h-4 text-white" />
            </div>
            <span className="font-bold text-lg">{t('app.name')}</span>
          </div>

          <h2 className="text-2xl font-extrabold text-gray-900 mb-1">
            {isAr ? 'إنشاء حساب' : 'Créer un compte'}
          </h2>
          <p className="text-gray-400 text-sm mb-6">
            {isFreemium
              ? (isAr ? 'بضع معلومات وتبدأ التدرب فوراً.' : 'Quelques informations et vous commencez tout de suite.')
              : (isAr ? 'أكمل النموذج أدناه لتفعيل اشتراكك.' : 'Complétez le formulaire pour activer votre abonnement.')}
          </p>

          {formError && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl mb-5 text-sm font-medium">{formError}</div>
          )}

          {/* ── Choix : Premium (par défaut) ou Essai gratuit, pendant une campagne ── */}
          {freemium.open && !isResident && (
            <div className="grid grid-cols-2 gap-3 mb-5">
              {([
                {
                  id: 'PAID' as const, icon: Crown, title: 'Premium',
                  desc: isAr ? 'كل الأسئلة وكل المواضيع' : 'Toutes les questions et tous les thèmes',
                  on: 'border-violet-500 bg-violet-50 ring-2 ring-violet-200', off: 'border-gray-200 bg-white hover:border-gray-300',
                  dot: 'bg-violet-500', iconCls: 'text-violet-600',
                },
                {
                  id: 'FREEMIUM' as const, icon: Gift, title: isAr ? 'تجربة مجانية' : 'Essai gratuit',
                  desc: isAr ? 'جزء من الأسئلة، بدون دفع' : 'Une partie des questions, sans paiement',
                  // Toujours en vert pour attirer l'œil, même non sélectionné
                  on: 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-200', off: 'border-emerald-300 bg-emerald-50/60 hover:border-emerald-400',
                  dot: 'bg-emerald-500', iconCls: 'text-emerald-600',
                },
              ]).map((opt) => (
                <button key={opt.id} type="button"
                  onClick={() => { setAccessMode(opt.id); gtrack('register_access_selected', { access: opt.id }); }}
                  className={`relative flex flex-col items-start gap-1 p-4 rounded-2xl border-2 text-start transition
                    ${accessMode === opt.id ? opt.on : opt.off}`}>
                  <opt.icon className={`w-5 h-5 ${opt.iconCls}`} />
                  <span className="font-extrabold text-gray-900 text-base mt-1">{opt.title}</span>
                  <span className="text-xs text-gray-500 leading-snug">{opt.desc}</span>
                  {accessMode === opt.id && (
                    <span className={`absolute top-3 ${isAr ? 'left-3' : 'right-3'} w-5 h-5 rounded-full flex items-center justify-center ${opt.dot}`}>{checkIcon}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {isFreemium && (
            <div className="relative overflow-hidden rounded-3xl p-6 mb-5 text-white shadow-xl shadow-emerald-200"
              style={{ background: 'linear-gradient(135deg,#059669 0%,#10b981 55%,#34d399 100%)' }}>
              <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '16px 16px' }} />
              <div className="relative">
                <span className="inline-flex items-center gap-1.5 bg-white text-emerald-700 text-xs font-black px-3 py-1 rounded-full">
                  <Gift className="w-3.5 h-3.5" /> {isAr ? 'تجربة مجانية' : 'ESSAI GRATUIT'}
                </span>
                <h3 className="text-2xl font-black mt-3 leading-tight">
                  {isAr ? 'ابدأ مجاناً، بدون دفع' : 'Commencez gratuitement, sans paiement'}
                </h3>
                <ul className="mt-4 space-y-2 text-sm text-white/95">
                  {(isAr
                    ? ['مئات الأسئلة المصححة لتتدرب فوراً', 'وضع الامتحان، المراجعة والإحصائيات', 'وصول فوري، بدون إيصال دفع']
                    : ['Des centaines de questions corrigées dès maintenant', 'Mode examen, révision et statistiques inclus', 'Accès immédiat, aucun reçu à envoyer']
                  ).map((item) => (
                    <li key={item} className="flex items-center gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-white/25 flex items-center justify-center flex-shrink-0">{checkIcon}</span>
                      {item}
                    </li>
                  ))}
                </ul>
                {freemium.endDate && (
                  <p className="mt-4 text-xs font-semibold bg-white/20 rounded-xl px-3 py-2 inline-block">
                    ⏰ {isAr ? 'العرض متاح حتى ' : "Offre valable jusqu'au "}
                    {new Date(freemium.endDate).toLocaleDateString(isAr ? 'ar-EG' : 'fr-FR', { day: 'numeric', month: 'long' })}
                  </p>
                )}
              </div>
            </div>
          )}

          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website}
            onChange={(e) => setWebsite(e.target.value)} className="absolute -left-[9999px] w-px h-px opacity-0" />

          {/* ── Section 1 : Profil ── */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 mb-4">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-5">
              {isAr ? '👤 ملفك الشخصي' : '👤 Votre profil'}
            </p>
            <div className="space-y-4">

              <div id="field-name" className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>{isAr ? 'الاسم الأول' : 'Prénom'} <span className="text-red-400">*</span></label>
                  <input type="text" value={form.firstName} onChange={(e) => set('firstName', e.target.value)}
                    className={inputClass} placeholder={isAr ? 'محمد' : 'Mohamed'} />
                </div>
                <div>
                  <label className={labelClass}>{isAr ? 'اللقب' : 'Nom'} <span className="text-red-400">*</span></label>
                  <input type="text" value={form.lastName} onChange={(e) => set('lastName', e.target.value)}
                    className={inputClass} placeholder={isAr ? 'ولد أحمد' : 'Ould Ahmed'} />
                </div>
              </div>

              <div id="field-email">
                <label className={labelClass}>{isAr ? 'البريد الإلكتروني' : 'Email'} <span className="text-red-400">*</span></label>
                <input type="text" inputMode="email" value={form.email} onChange={(e) => set('email', e.target.value.replace(/[^\x20-\x7E]/g, '').trim())}
                  className={inputClass} placeholder="votre@email.com" dir="ltr" />
              </div>

              <div id="field-phone">
                <label className={labelClass}>
                  {isAr ? 'الهاتف' : 'Téléphone'} <span className="text-red-400">*</span>
                </label>
                <input type="tel" inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)}
                  className={inputClass} placeholder="+222 XX XX XX XX" dir="ltr" />
              </div>

              <div id="field-password">
                <label className={labelClass}>{isAr ? 'كلمة المرور' : 'Mot de passe'} <span className="text-red-400">*</span></label>
                <div className="relative">
                  <input type={showPwd ? 'text' : 'password'} value={form.password}
                    onChange={(e) => set('password', e.target.value)}
                    className={`${inputClass} ${isAr ? 'pl-12' : 'pr-12'}`}
                    placeholder={isAr ? '8 أحرف على الأقل' : 'Minimum 8 caractères'} dir="ltr" />
                  <button type="button" onClick={() => setShowPwd(!showPwd)}
                    className={`absolute ${isAr ? 'left-3.5' : 'right-3.5'} top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600`}>
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div id="field-profession">
                <label className={labelClass}>{isAr ? 'المهنة' : 'Profession'} <span className="text-red-400">*</span></label>
                {residanatClosed && (
                  <p className="mt-1 mb-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    {isAr ? 'التسجيل في مسابقة الإقامة مغلق حالياً. يمكنك التسجيل في مسابقة الصحة.' : 'Les inscriptions au Résidanat sont fermées pour le moment. Vous pouvez vous inscrire pour le concours de santé.'}
                  </p>
                )}
                <div className={`grid ${concours === 'residanat' ? 'grid-cols-1' : concours === 'sante' ? 'grid-cols-3' : 'grid-cols-2'} gap-3 mt-1`}>
                  {[
                    { value: 'etudiant_infirmier', fr: 'Infirmier(e)', ar: 'ممرض / ممرضة', icon: '🏥', active: 'border-indigo-500 bg-indigo-50 text-indigo-700' },
                    { value: 'sage_femme',          fr: 'Sage-femme',  ar: 'قابلة',         icon: '👶', active: 'border-pink-500 bg-pink-50 text-pink-700' },
                    { value: 'biologiste',          fr: 'Biologiste',  ar: 'بيولوجي',       icon: '🔬', active: 'border-emerald-500 bg-emerald-50 text-emerald-700' },
                    { value: 'resident',            fr: 'Résidanat',   ar: 'الإقامة (Résidanat)', icon: '🩺', active: 'border-sky-500 bg-sky-50 text-sky-700' },
                  ].filter((p) => (p.value !== 'resident' || resOpen) && (concours === 'residanat' ? p.value === 'resident' : concours === 'sante' ? p.value !== 'resident' : true)).map((p) => (
                    <button key={p.value} type="button" onClick={() => set('profession', p.value)}
                      className={`flex flex-col items-center gap-2 py-4 px-3 rounded-2xl border-2 font-semibold text-sm transition
                        ${form.profession === p.value ? p.active : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300 hover:bg-gray-50'}`}>
                      <span className="text-2xl">{p.icon}</span>
                      <span>{isAr ? p.ar : p.fr}</span>
                    </button>
                  ))}
                </div>
              </div>

            </div>
          </div>

          {/* ── Section 2 : Abonnement & Paiement ── */}
          {!isFreemium && (
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 mb-5">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-5">
              {isAr ? '💳 اشتراكك ودفعك' : '💳 Votre abonnement & paiement'}
            </p>

            {promoActive && (
              <div className={`relative overflow-hidden rounded-2xl mb-5 p-5 ${isBiologiste && bioPromo?.active ? 'bg-gradient-to-br from-emerald-500 via-teal-500 to-emerald-600' : 'bg-gradient-to-br from-red-500 via-orange-500 to-red-600'}`}>
                <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '16px 16px' }} />
                <div className="relative text-center">
                  {/* Badge discount centré et grand */}
                  <div className="flex items-center justify-center gap-3 mb-3">
                    <div className="bg-white rounded-2xl px-5 py-2 shadow-lg">
                      {prices.upTo && <p className={`text-[11px] font-bold uppercase ${isBiologiste && bioPromo?.active ? 'text-emerald-600' : 'text-red-600'}`}>{isAr ? 'حتى' : "jusqu'à"}</p>}
                      <p className={`font-black text-4xl leading-none ${isBiologiste && bioPromo?.active ? 'text-emerald-600' : 'text-red-600'}`}>-{prices.maxPct}%</p>
                    </div>
                  </div>
                  {/* Titre */}
                  <p className="text-white font-extrabold text-sm mb-3">
                    {isAr ? '🎉 عرض خاص محدود' : '🎉 Offre spéciale limitée'}
                  </p>
                  {/* Date — grande et bien visible */}
                  {promoEndDate ? (
                    <div className="bg-white/20 border-2 border-white/40 rounded-xl px-4 py-3">
                      <p className="text-white/80 text-[10px] uppercase tracking-widest font-bold mb-1">⏰ {isAr ? 'ينتهي في' : 'Expire le'}</p>
                      <p className="text-white font-black text-2xl leading-tight">
                        {new Date(promoEndDate).toLocaleDateString(isAr ? 'ar-EG' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
                      </p>
                    </div>
                  ) : (
                    <p className="text-white font-bold text-base">{isAr ? 'عرض محدود' : 'Offre limitée'}</p>
                  )}
                </div>
              </div>
            )}

            {/* Plans */}
            <div className="space-y-3 mb-5">
              {/* Solo 1 mois */}
              <button type="button" onClick={() => { setSelectedPlan('SOLO_1M'); gtrack('register_plan_selected', { plan: 'SOLO_1M' }); }}
                className={`relative w-full flex items-center justify-between p-4 rounded-2xl border-2 transition-all text-left
                  ${selectedPlan === 'SOLO_1M' ? 'border-violet-500 bg-violet-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                <div>
                  <p className="font-bold text-gray-900 text-sm">{isAr ? 'فردي · 6 أشهر' : 'Solo · 6 mois'}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{isAr ? 'وصول كامل لمدة 6 أشهر' : 'Accès pendant 6 mois'}</p>
                </div>
                <div className="text-right flex-shrink-0 ml-4">
                  {promoActive && <p className="text-xs text-gray-400 line-through">{solo1mBase} MRU</p>}
                  <p className="font-extrabold text-violet-700 text-lg">{solo1mPrice} <span className="text-sm font-semibold">MRU</span></p>
                  {promoActive && prices.soloPct > 0 && <span className="text-xs font-bold bg-red-100 text-red-600 px-1.5 py-0.5 rounded-full">-{prices.soloPct}%</span>}
                </div>
                {selectedPlan === 'SOLO_1M' && (
                  <div className="absolute top-3 right-3 w-4 h-4 rounded-full bg-violet-500 flex items-center justify-center">{checkIcon}</div>
                )}
              </button>

              {/* Pass Concours / Formule 1 an (recommandé) — masqué si SHOW_PACK_SPECIAL = false */}
              {showPass && <button type="button" onClick={() => { setSelectedPlan('CONCOURS'); gtrack('register_plan_selected', { plan: 'CONCOURS' }); }}
                className={`relative w-full flex items-center justify-between p-4 pt-5 rounded-2xl border-2 transition-all text-left
                  ${selectedPlan === 'CONCOURS' ? 'border-amber-500 bg-amber-50' : 'border-amber-300 bg-white hover:border-amber-400'}`}>
                <span className="absolute -top-2.5 left-4 bg-amber-500 text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full">
                  {isAr ? '⭐ موصى به' : '⭐ Recommandé'}
                </span>
                <div>
                  <p className="font-bold text-gray-900 text-sm">{isResident ? (isAr ? 'سنة كاملة' : '1 an') : (isAr ? 'باس المسابقة' : 'Pass Concours')}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{isAr ? 'وصول كامل لمدة سنة' : 'Accès pendant 1 an'}</p>
                </div>
                <div className="text-right flex-shrink-0 ml-4">
                  {prices.concoursPct > 0 && <p className="text-xs text-gray-400 line-through">{prices.concoursBase} MRU</p>}
                  <p className="font-extrabold text-amber-600 text-lg">{concoursPrice} <span className="text-sm font-semibold">MRU</span></p>
                </div>
                {selectedPlan === 'CONCOURS' && (
                  <div className="absolute top-3 right-3 w-4 h-4 rounded-full bg-amber-500 flex items-center justify-center">{checkIcon}</div>
                )}
              </button>}

              {/* Groupe */}
              <button type="button" onClick={() => { setSelectedPlan('GROUP'); gtrack('register_plan_selected', { plan: 'GROUP' }); }}
                className={`relative w-full flex flex-col p-4 rounded-2xl border-2 transition-all text-left
                  ${selectedPlan === 'GROUP' ? 'border-violet-500 bg-violet-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                <div className="flex items-center justify-between w-full">
                  <div>
                    <p className="font-bold text-gray-900 text-sm">{isAr ? 'باك الأصدقاء · 6 أشهر' : 'Pack Amis · 6 mois'}</p>
                    <p className="text-xs text-emerald-600 font-semibold mt-0.5">
                      {isAr ? '🎁 ادفع لـ 2، وتعالوا 3' : '🎁 Payez pour 2, venez à 3'}
                    </p>
                  </div>
                  <div className="text-right flex-shrink-0 ml-4">
                    {promoActive && promoIncludesGroup && <p className="text-xs text-gray-400 line-through">{groupBase} MRU</p>}
                    <p className="font-extrabold text-violet-700 text-lg">{groupPrice} <span className="text-sm font-semibold">MRU</span></p>
                    {promoActive && promoIncludesGroup && (
                      <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${isBiologiste && bioPromo?.active ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>-{prices.groupPct}%</span>
                    )}
                  </div>
                  {selectedPlan === 'GROUP' && (
                    <div className="absolute top-3 right-3 w-4 h-4 rounded-full bg-violet-500 flex items-center justify-center">{checkIcon}</div>
                  )}
                </div>
                {selectedPlan === 'GROUP' && (
                  <div className="mt-3 flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                    <span className="text-xs font-semibold text-gray-600">{isAr ? 'الأعضاء :' : 'Membres :'}</span>
                    <button type="button" onClick={() => setGroupSize(Math.max(pricing.groupMin ?? 3, groupSize - 1))}
                      className="w-7 h-7 rounded-full bg-white border border-gray-300 text-gray-700 font-bold flex items-center justify-center hover:bg-gray-50">−</button>
                    <span className="w-6 text-center font-bold text-gray-900">{groupSize}</span>
                    <button type="button" onClick={() => setGroupSize(groupSize + 1)}
                      className="w-7 h-7 rounded-full bg-white border border-gray-300 text-gray-700 font-bold flex items-center justify-center hover:bg-gray-50">+</button>
                    <span className="text-xs text-gray-500 ml-1">= <strong>{groupPrice} MRU</strong> {isAr ? 'إجمالاً' : 'total'}</span>
                  </div>
                )}
              </button>
            </div>

            {/* Emails membres groupe */}
            {selectedPlan === 'GROUP' && (
              <div id="field-group-emails" className="mb-5">
                <label className={labelClass}>
                  {isAr ? 'إيميلات الأعضاء' : 'Emails des membres'} <span className="text-red-400">*</span>
                  <span className="text-gray-400 font-normal ml-1 text-xs">
                    ({groupSize - 1} {isAr ? 'بريد مطلوب' : `email${groupSize - 1 > 1 ? 's' : ''} requis`})
                  </span>
                </label>
                <textarea
                  value={groupEmailsText}
                  onChange={(e) => setGroupEmailsText(e.target.value)}
                  rows={Math.max(3, groupSize - 1)}
                  placeholder={'membre1@email.com\nmembre2@email.com\n...'}
                  className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-300 focus:border-violet-400 transition text-sm placeholder:text-gray-400 text-gray-800 font-mono"
                  dir="ltr"
                />
                <p className="text-xs text-gray-400 mt-1.5">
                  {isAr ? 'بريد إلكتروني واحد لكل سطر · أنت مدرج بالفعل كمنظم' : "Un email par ligne · Vous êtes déjà inclus en tant qu'organisateur"}
                </p>
              </div>
            )}

            {/* Opérateur */}
            <div id="field-operator" className="mb-5">
              <p className={labelClass}>{isAr ? 'مشغل الدفع' : 'Opérateur de paiement'} <span className="text-red-400">*</span></p>
              <div className="grid grid-cols-3 gap-3">
                {OPERATORS.map((op) => (
                  <button key={op.id} type="button" onClick={() => { setSelectedOp(op.id); gtrack('register_operator_selected', { operator: op.id }); }}
                    className={`relative flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all
                      ${selectedOp === op.id ? 'border-violet-500 bg-violet-50 shadow-md shadow-violet-100' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    {selectedOp === op.id && (
                      <div className="absolute top-2 right-2 w-4 h-4 rounded-full bg-violet-500 flex items-center justify-center">{checkIcon}</div>
                    )}
                    <img src={op.image} alt={op.name} className="h-10 w-auto object-contain" />
                    <span className="text-xs font-bold text-gray-700">{op.name}</span>
                    {operators[op.id] && (
                      <span className="text-xs font-black text-violet-600 tracking-wider" dir="ltr">{operators[op.id].replace(/^\+?222\s*/, '')}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Numéro de paiement */}
            {selectedOp && selectedPhone && (
              <div className="mb-5 p-4 rounded-2xl bg-violet-50 border border-violet-200">
                <p className="text-xs font-bold text-violet-600 uppercase tracking-wide mb-2">
                  {isAr ? 'رقم الدفع' : 'Numéro de paiement'}
                </p>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xl font-extrabold text-gray-900 tracking-wider" dir="ltr">{selectedPhone}</p>
                  <button type="button" onClick={copyPhone}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-white border border-violet-200 text-violet-600 hover:bg-violet-100 transition">
                    {copied
                      ? <><CheckCheck className="w-3.5 h-3.5" /> {isAr ? 'تم النسخ' : 'Copié'}</>
                      : <><Copy className="w-3.5 h-3.5" /> {isAr ? 'نسخ' : 'Copier'}</>}
                  </button>
                </div>
                <p className="text-xs text-violet-500 mt-2">
                  {isAr
                    ? 'أرسل المبلغ إلى هذا الرقم ثم ارفع الإيصال أدناه.'
                    : 'Envoyez le montant à ce numéro puis uploadez votre reçu ci-dessous.'}
                </p>
              </div>
            )}

            {selectedOp && !selectedPhone && (
              <div className="mb-5 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-sm text-amber-700">
                {isAr ? 'رقم هذا المشغل لم يُضبط بعد. تواصل مع المسؤول.' : "Le numéro de cet opérateur n'est pas encore configuré. Contactez l'administrateur."}
              </div>
            )}

            {/* Upload reçu */}
            <div id="field-receipt">
              <p className={labelClass}>{isAr ? 'إيصال الدفع' : 'Reçu de paiement'} <span className="text-red-400">*</span></p>
              {receipt ? (
                <div className="flex items-center gap-3 p-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500 flex items-center justify-center flex-shrink-0">
                    <Upload className="w-4 h-4 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-800 truncate">{receipt.name}</p>
                    <p className="text-xs text-gray-400">{(receipt.size / 1024).toFixed(0)} KB</p>
                  </div>
                  <button type="button" onClick={() => setReceipt(null)} className="text-gray-400 hover:text-red-500 transition">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center gap-3 p-8 rounded-2xl border-2 border-dashed border-gray-300 bg-white hover:border-violet-400 hover:bg-violet-50 cursor-pointer transition-all">
                  <div className="w-12 h-12 rounded-2xl bg-gray-100 flex items-center justify-center">
                    <Upload className="w-5 h-5 text-gray-400" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-gray-700">
                      {isAr ? 'انقر لرفع إيصالك' : 'Cliquez pour uploader votre reçu'}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">PNG, JPG {isAr ? 'حتى 10 MB' : "jusqu'à 10 MB"}</p>
                  </div>
                  <input type="file" accept="image/*" className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0] || null; setReceipt(f); if (f) gtrack('register_receipt_uploaded'); }} />
                </label>
              )}
            </div>

            {/* WhatsApp support */}
            {waPhone && (
              <a
                href={`https://wa.me/${waPhone.replace(/\D/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2.5 w-full py-3 rounded-xl font-bold text-sm text-white hover:opacity-90 transition shadow-md mt-5"
                style={{ background: 'linear-gradient(135deg,#25d366,#128c7e)' }}
              >
                <MessageCircle className="w-4 h-4" />
                {isAr ? 'تواصل مع الدعم' : 'Contacter le support'}
                <span className="font-normal opacity-80 text-xs ml-1">· {waPhone}</span>
              </a>
            )}
          </div>
          )}

          {/* Submit */}
          <button type="button" onClick={handleSubmit} disabled={loading}
            className={`w-full py-4 rounded-2xl font-bold text-base text-white flex items-center justify-center gap-2 hover:opacity-90 transition disabled:opacity-60 shadow-lg ${isFreemium ? 'shadow-emerald-200' : 'shadow-violet-200'}`}
            style={{ background: isFreemium ? 'linear-gradient(135deg,#059669,#10b981)' : 'linear-gradient(135deg,#7c3aed,#6366f1)' }}>
            {loading
              ? <><Loader2 className="w-5 h-5 animate-spin" /> {isAr ? 'جارٍ الإرسال…' : 'Envoi en cours…'}</>
              : isFreemium
                ? (isAr ? 'ابدأ تجربتي المجانية ←' : 'Commencer mon essai gratuit →')
                : (isAr ? 'إنشاء حسابي الآن ←' : 'Créer mon compte maintenant →')}
          </button>

          <p className="text-center text-xs text-gray-400 mt-3">
            {isFreemium
              ? (isAr ? 'وصول فوري، بدون دفع.' : 'Accès immédiat, sans paiement.')
              : isAr
                ? 'سيتم تفعيل وصولك فور التحقق من الدفع.'
                : 'Votre accès sera activé dès validation de votre paiement.'}
          </p>

          {/* Logos paiement mobile */}
          <div className="lg:hidden flex items-center justify-center gap-4 mt-4">
            {OPERATORS.map((op) => (
              <img key={op.id} src={op.image} alt={op.name} className="h-6 w-auto object-contain opacity-60" />
            ))}
          </div>

          <p className="text-center text-sm text-gray-400 mt-5">
            {t('auth.register.hasAccount')}{' '}
            <Link href="/login" className="text-violet-600 font-semibold hover:underline">{t('auth.register.login')}</Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="w-8 h-8 border-4 border-violet-500 border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <RegisterContent />
    </Suspense>
  );
}
