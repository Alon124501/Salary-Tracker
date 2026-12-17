// Loading placeholders: grey pulsing shapes that copy the real layout of each
// page (same card padding, radius, icon sizes) so nothing jumps when data lands.

const CARD_SHADOW = { boxShadow: '0 2px 8px rgba(0,0,0,0.04)' };

export function Bone({ className = '', style }) {
  return <div aria-hidden="true" style={style} className={`animate-pulse motion-reduce:animate-none bg-slate-200/70 rounded-md ${className}`} />;
}

function Loading({ className = '', children }) {
  return <div role="status" aria-label="טוען..." className={className}>{children}</div>;
}

// One list row. Shapes:
//  variant: 'card' (white bordered card) | 'row' (flat row with bottom border, inside sheets)
//           | 'soft' (slate-50 rounded tile, inside white panels)
//  lead:    'square' | 'circle' | 'check' | null   (icon/avatar on the RTL start side)
//  lines:   1 | 2 | 3
//  trail:   null | 'icon' | 'pill' | 'two-icons'   (actions on the RTL end side)
export function RowSkeleton({ variant = 'card', padding = 'px-4 py-3.5', lead = 'square', leadSize = 'w-10 h-10', lines = 2, trail = null }) {
  const shell = {
    card: `bg-white rounded-2xl border border-slate-100 ${padding}`,
    row: 'px-5 py-4 border-b border-slate-50',
    soft: 'bg-slate-50 rounded-2xl px-4 py-3',
  }[variant];
  return (
    <div className={`${shell} flex items-center gap-3`} style={variant === 'card' ? CARD_SHADOW : undefined}>
      {lead === 'square' && <Bone className={`${leadSize} rounded-xl shrink-0`} />}
      {lead === 'circle' && <Bone className={`${leadSize} rounded-full shrink-0`} />}
      {lead === 'check' && <Bone className="w-4 h-4 rounded shrink-0" />}
      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <Bone className="h-3.5 w-2/5" />
        {lines >= 2 && <Bone className="h-3 w-3/5" />}
        {lines >= 3 && <Bone className="h-3 w-1/4" />}
      </div>
      {trail === 'icon' && <Bone className="w-5 h-5 rounded shrink-0" />}
      {trail === 'pill' && <Bone className="w-20 h-9 rounded-xl shrink-0" />}
      {trail === 'two-icons' && <><Bone className="w-9 h-9 rounded-xl shrink-0" /><Bone className="w-9 h-9 rounded-xl shrink-0" /></>}
    </div>
  );
}

export function ListSkeleton({ rows = 3, gap = 'gap-3', className = '', ...row }) {
  return (
    <Loading className={`flex flex-col ${row.variant === 'row' ? '' : gap} ${className}`}>
      {Array.from({ length: rows }).map((_, i) => <RowSkeleton key={i} {...row} />)}
    </Loading>
  );
}

// Section heading like "<icon> כותרת" (text-base h2 with an 18px icon).
export function SectionTitleSkeleton({ className = 'mb-3 px-1' }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <Bone className="w-5 h-5 rounded" />
      <Bone className="h-4 w-28" />
    </div>
  );
}

// Card with label/input pairs (EditProfile-style section).
export function FormSectionSkeleton({ pairs = 1, singles = 1 }) {
  return (
    <section className="bg-white rounded-2xl border border-slate-100 p-6 flex flex-col gap-5" style={CARD_SHADOW}>
      <div className="flex flex-col gap-1.5">
        <Bone className="h-3.5 w-24" />
        <Bone className="h-3 w-48" />
      </div>
      {Array.from({ length: pairs }).map((_, i) => (
        <div key={`p${i}`} className="grid grid-cols-2 gap-3">
          {[0, 1].map(j => (
            <div key={j} className="flex flex-col gap-1.5">
              <Bone className="h-3 w-16" />
              <Bone className="h-12 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ))}
      {Array.from({ length: singles }).map((_, i) => (
        <div key={`s${i}`} className="flex flex-col gap-1.5">
          <Bone className="h-3 w-24" />
          <Bone className="h-12 w-full rounded-xl" />
        </div>
      ))}
    </section>
  );
}

// FAQ: category heading + collapsed question cards (FAQ page and Portal FAQ tab).
export function FaqSkeleton({ categories = 2, rows = 3 }) {
  return (
    <Loading>
      {Array.from({ length: categories }).map((_, c) => (
        <div key={c} className="mb-8">
          <Bone className="h-4 w-32 mb-3 mx-1" />
          <div className="flex flex-col gap-3">
            {Array.from({ length: rows }).map((_, i) => (
              <RowSkeleton key={i} padding="px-5 py-4" lead={null} lines={1} trail="icon" />
            ))}
          </div>
        </div>
      ))}
    </Loading>
  );
}

// Portal app-credential card: icon + name, then username / password rows.
export function CredentialSkeleton({ rows = 3 }) {
  return (
    <Loading className="flex flex-col gap-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="bg-white rounded-2xl border border-slate-100 px-5 py-4" style={CARD_SHADOW}>
          <div className="flex items-center gap-3 mb-3">
            <Bone className="w-10 h-10 rounded-xl shrink-0" />
            <Bone className="h-3.5 w-28" />
          </div>
          <div className="space-y-2">
            {[0, 1].map(j => (
              <div key={j} className="flex items-center gap-2">
                <Bone className="h-3 w-14 shrink-0 me-6" />
                <Bone className="h-3.5 flex-1 max-w-[140px]" />
                <div className="flex-1" />
                <Bone className="w-8 h-8 rounded-lg shrink-0" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </Loading>
  );
}

export { Loading as SkeletonGroup };
