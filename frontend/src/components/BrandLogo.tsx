/* eslint-disable @next/next/no-img-element */

/** Logo officiel Al Bourour (« Al » blanc, « bourour » vert d'eau sur fond marine), lisible sur fond clair comme foncé. */
export function BrandLogo({ className = 'h-9' }: { className?: string }) {
  return (
    <img src="/logo-badge.png" alt="Al Bourour" width={600} height={154}
      className={`${className} w-auto rounded-lg flex-shrink-0 select-none`} draggable={false} />
  );
}
