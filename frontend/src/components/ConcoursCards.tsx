'use client';
import Link from 'next/link';

/** Bandeau « fonction publique » : couleurs du drapeau mauritanien */
function PublicBanner() {
  return (
    <svg viewBox="0 0 400 120" preserveAspectRatio="xMidYMid slice" className="w-full h-full" aria-hidden>
      <rect width="400" height="120" fill="#00A95C" />
      <rect width="400" height="16" fill="#D01C1F" /><rect y="104" width="400" height="16" fill="#D01C1F" />
      <path d="M170 50 A30 30 0 0 0 230 50 A30 26 0 0 1 170 50 Z" fill="#FFD700" />
      <polygon fill="#FFD700" points="200,30 203.5,40 214,40 205.5,46 208.5,56 200,50 191.5,56 194.5,46 186,40 196.5,40" />
    </svg>
  );
}

type Card = { key: string; title: string; desc: string; banner: React.ReactNode; primary: { label: string; href: string }; secondary?: { label: string; href: string }; soon?: boolean; closed?: boolean };

/** Rubriques de l'accueil (style « catalogue d'examens ») : Résidanat en premier */
export function ConcoursCards({ lang, residanatOpen = true }: { lang: 'fr' | 'ar'; residanatOpen?: boolean }) {
  const ar = lang === 'ar';
  const cards: Card[] = [
    {
      key: 'residanat',
      title: ar ? 'مسابقة الإقامة (Résidanat)' : 'Concours de Résidanat',
      desc: ar
        ? 'أكثر من 8000 سؤال مصحّح ومعلّق عليه في 3 وحدات: العلوم الأساسية، الأمراض الباطنية والأمراض الجراحية. المحتوى بالفرنسية.'
        : 'Plus de 8 000 QCM corrigés et commentés, répartis en 3 modules : sciences fondamentales, pathologie médicale et pathologie chirurgicale. Contenu en français.',
      banner: <img src="/images/concours/residanat.jpg" alt="" className="w-full h-full object-cover" />,
      primary: { label: ar ? 'اكتشف' : 'Découvrir', href: '/residanat' },
      // Inscriptions fermées depuis l'admin : on garde « Découvrir », sans bouton d'inscription
      secondary: residanatOpen ? { label: ar ? 'سجّل' : "S'inscrire", href: '/register?concours=residanat' } : undefined,
      closed: !residanatOpen,
    },
    {
      key: 'fonction-publique',
      title: ar ? 'مسابقات التوظيف في الوظيفة العمومية' : 'Recrutement fonction publique',
      desc: ar
        ? 'التحضير لمسابقات التوظيف في الوظيفة العمومية الصحية: نفس بنك الأسئلة للممرضين والقابلات والبيولوجيين، بالعربية والفرنسية.'
        : 'Préparation aux concours de recrutement de la fonction publique de santé : la même banque de QCM pour infirmiers, sages-femmes et biologistes, en français et en arabe.',
      banner: <PublicBanner />,
      primary: { label: ar ? 'تجربة مجانية' : 'Essai gratuit', href: `/free-practice${ar ? '?lang=ar' : ''}` },
      secondary: { label: ar ? 'سجّل' : "S'inscrire", href: '/register?concours=fonction-publique' },
    },
  ];
  const shown = cards.filter((c) => !c.closed); // Résidanat masqué quand les inscriptions sont fermées (admin)
  return (
    <section className="py-14 px-6 lg:px-10 bg-slate-50 border-b border-gray-100">
      <div className={`mx-auto grid grid-cols-1 gap-6 ${shown.length === 1 ? 'max-w-md' : shown.length === 2 ? 'max-w-4xl md:grid-cols-2' : 'max-w-6xl md:grid-cols-3'}`}>
        {shown.map((c) => (
          <div key={c.key} className="bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden flex flex-col">
            <div className="h-28 bg-gray-100 overflow-hidden">{c.banner}</div>
            <div className="p-5 flex flex-col flex-1">
              <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2 flex-wrap">
                {c.title}
                {c.soon && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">{ar ? 'قريباً' : 'Bientôt'}</span>}
                {c.closed && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">{ar ? 'التسجيل مغلق حالياً' : 'Inscriptions fermées'}</span>}
              </h3>
              <p className="mt-2 text-sm text-gray-600 leading-relaxed flex-1">{c.desc}</p>
              <div className="mt-4 inline-flex self-start rounded-md overflow-hidden border border-gray-300 text-sm font-medium">
                {c.soon ? (
                  <span className="px-3 py-1.5 text-gray-400 cursor-default">{c.primary.label}</span>
                ) : (
                  <>
                    <Link href={c.primary.href} className="px-3 py-1.5 text-violet-700 hover:bg-violet-50 transition">{c.primary.label}</Link>
                    {c.secondary && (
                      <Link href={c.secondary.href} className="px-3 py-1.5 text-indigo-700 hover:bg-indigo-50 border-s border-gray-300 transition">{c.secondary.label}</Link>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
