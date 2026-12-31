interface PageTopbarProps {
  breadcrumb?: string
  title: string
  subtitle?: string
  actions?: React.ReactNode
}

/** En el móvil, solo el título y sus botones: la pantalla es para el trabajo. */
export function PageTopbar({ breadcrumb, title, subtitle, actions }: PageTopbarProps) {
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[var(--line)] px-4 py-3 md:items-end md:px-9 md:pb-[22px] md:pt-7">
      <div className="min-w-0">
        {breadcrumb && <div className="micro-caps mb-1.5 hidden text-[var(--ink-mute)] md:block">{breadcrumb}</div>}
        <h1 className="m-0 text-[22px] font-medium leading-tight tracking-[-0.025em] text-[var(--ink)] md:text-[32px]">{title}</h1>
        {subtitle && <p className="mt-1 hidden text-[13px] text-[var(--ink-dim)] md:block">{subtitle}</p>}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
    </header>
  )
}
