import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useSupportCount } from '../lib/useSupportCount'

interface AdminSidebarProps {
  collapsed: boolean
  currentPath: string
  mobileOpen?: boolean
  onMobileClose?: () => void
}

interface NavItem {
  wrap?: boolean   // a long name shows on two lines instead of being cut off
  icon: string
  label: string
  path: string
  external?: boolean
  badge?: 'support'
}

interface Section {
  heading: string
  items: NavItem[]
}

const SECTIONS: Section[] = [
  {
    heading: 'INTELLIGENCE',
    items: [
      { icon: '💰', label: 'Profit Pulse',    path: '/admin' },
      { icon: '🏛️', label: 'Dashboard',        path: '/admin-approvals' },
      { icon: '👥', label: 'Members',          path: '/admin-member-intelligence' },
      { icon: '📝', label: 'Diagnostics',      path: '/admin-diagnostics' },
      { icon: '🎫', label: 'Support Tickets',  path: '/admin-support', badge: 'support' },
    ],
  },
  {
    heading: 'AGENTS',
    items: [
      { icon: '🤖', label: 'Empire Org Chart', path: '/admin-org' },
      { icon: '🔮', label: 'Twin',              path: '/twin' },
      { icon: '🎞️', label: 'Video Hub',         path: '/admin-video-hub' },
      { icon: '🎭', label: 'Micro Drama Studio', path: '/admin-micro-drama' },
    ],
  },
  {
    heading: 'BUILD',
    items: [
      { icon: '🗺️', label: 'Roadmap & Sprint Tracker', path: '/admin-sprints' },
    ],
  },
  {
    heading: 'VIEW',
    items: [
      { icon: '👤', label: 'Member View ↗',   path: 'https://members.druaiconsulting.com', external: true },
      { icon: '🎓', label: 'Student View ↗', path: 'https://courses.druaiconsulting.com', external: true },
    ],
  },
  {
    heading: 'COURSES',
    items: [
      { icon: '🎓', label: 'From Confusion to Confidence', path: '/admin-courses' },
      { icon: '📊', label: 'Dashboard',                   path: '/course-dashboard' },
    ],
  },
  {
    heading: 'RESOURCES',
    items: [
      { icon: '🎬', label: "DeAnna's Leadership Lab", path: '/admin-lab' },
      { icon: '📄', label: 'Bi-Weekly ACC PDF',       path: '/admin-resources' },
      { icon: '📋', label: 'Onboarding Checklist',    path: '/admin-onboarding' },
      { icon: '🧰', label: 'AI Arsenal',               path: '/admin-ai-arsenal' },
    ],
  },
  {
    heading: 'LINKS',
    items: [
      { icon: '📋', label: 'Assessment ↗',  path: 'https://assessment.druaiconsulting.com/',  external: true },
      { icon: '🧩', label: 'Frameworks ↗',  path: 'https://frameworks.druaiconsulting.com/', external: true },
      { icon: '🎓', label: 'Courses ↗',     path: 'https://courses.druaiconsulting.com/',    external: true },
      { icon: '🌐', label: 'Website ↗',     path: 'https://druaiconsulting.com/',            external: true },
      { icon: '🎯', label: 'Marketing Assessment Landing Page ↗', path: 'https://druaiconsulting.com/ai-ready', external: true, wrap: true },
    ],
  },
]

function isActive(itemPath: string, currentPath: string): boolean {
  if (itemPath.startsWith('http')) return false
  if (itemPath === '/admin') return currentPath === '/admin'
  return currentPath === itemPath || currentPath.startsWith(itemPath + '/')
}

// Remembers, across the page load, that the menu was in use, so the arrows keep working.
const KEEP_FOCUS = 'dru-sidebar-focus'

export default function AdminSidebar({ collapsed, currentPath, mobileOpen = false, onMobileClose }: AdminSidebarProps) {
  const supportCount = useSupportCount()
  const SIDEBAR_W   = 264
  const COLLAPSED_W = 64

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768

  // On mobile: always show full-width drawer when open, hidden when closed
  // On desktop: respect collapsed state
  const w        = isMobile ? SIDEBAR_W : (collapsed ? COLLAPSED_W : SIDEBAR_W)
  const showText = isMobile ? true : !collapsed

  const menuRef = useRef<HTMLElement>(null)

  const menuItems = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button[data-path]') ?? [])

  // After a page is opened from the menu, put the highlight back on that page's item.
  useEffect(() => {
    let keep = false
    try { keep = sessionStorage.getItem(KEEP_FOCUS) === '1'; sessionStorage.removeItem(KEEP_FOCUS) } catch { /* storage blocked */ }
    if (!keep || isMobile) return
    const current = menuItems().find(b => isActive(b.dataset.path!, currentPath))
    current?.focus({ preventScroll: true })
    current?.scrollIntoView({ block: 'nearest' })
  }, [])

  // Up and Down move the highlight. Enter opens the item (a button does that by itself).
  const onMenuKeyDown = (e: KeyboardEvent) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const items = menuItems()
    if (!items.length) return
    e.preventDefault()
    let at = items.indexOf(document.activeElement as HTMLButtonElement)
    let next: number
    if (at === -1) {
      // The menu itself was clicked: start from the current page's item.
      at = items.findIndex(b => isActive(b.dataset.path!, currentPath))
      next = at === -1 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1)
    } else {
      next = at + (e.key === 'ArrowDown' ? 1 : -1)
    }
    const target = items[Math.max(0, Math.min(items.length - 1, next))]
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  }

  const focusStyle = (
    <style>{`
      .dru-side-item:focus { outline: 2px solid #D4AF37; outline-offset: -2px; background: rgba(212,175,55,0.22) !important; }
    `}</style>
  )

  const navigate = (path: string, external?: boolean) => {
    if (external) window.open(path, '_blank', 'noopener,noreferrer')
    else {
      try { sessionStorage.setItem(KEEP_FOCUS, '1') } catch { /* storage blocked */ }
      window.location.href = path
    }
    if (isMobile && onMobileClose) onMobileClose()
  }

  const renderItem = (item: NavItem) => {
    const active = isActive(item.path, currentPath)
    return (
      <button
        key={item.path + item.label}
        className="dru-side-item"
        data-path={item.path}
        onClick={() => navigate(item.path, item.external)}
        title={showText ? undefined : item.label}
        onMouseEnter={(e) => {
          if (active) return
          const el = e.currentTarget as HTMLButtonElement
          el.style.background = 'rgba(212,175,55,0.08)'
          el.style.color = 'rgba(212,175,55,0.75)'
        }}
        onMouseLeave={(e) => {
          if (active) return
          const el = e.currentTarget as HTMLButtonElement
          el.style.background = 'transparent'
          el.style.color = '#EDE8DB'
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: showText ? 10 : 0,
          justifyContent: showText ? 'flex-start' : 'center',
          padding: showText ? '8px 12px' : '10px 0',
          borderRadius: 8,
          fontFamily: 'Montserrat, sans-serif',
          fontSize: 13,
          fontWeight: active ? 600 : 400,
          color: active ? '#D4AF37' : '#EDE8DB',
          background: active ? 'rgba(212,175,55,0.15)' : 'transparent',
          borderLeft: active ? '2px solid #D4AF37' : '2px solid transparent',
          borderTop: 'none', borderRight: 'none', borderBottom: 'none',
          transition: 'all 0.15s',
          cursor: 'pointer',
          textAlign: 'left',
          flexShrink: 0,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          marginTop: 2,
          position: 'relative',
        }}>
        <span style={{ fontSize: 15, flexShrink: 0 }}>{item.icon}</span>
        {showText && <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: item.wrap ? 'normal' : undefined }}>{item.label}</span>}
        {item.badge === 'support' && supportCount > 0 && (
          <span
            aria-label={`${supportCount} support tickets waiting`}
            style={{
              background: '#E53935', color: '#FFFFFF',
              fontFamily: 'Montserrat, sans-serif', fontSize: 10, fontWeight: 700,
              minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0, lineHeight: 1,
              ...(showText ? {} : { position: 'absolute', top: 2, right: 6 }),
            }}>
            {supportCount > 99 ? '99+' : supportCount}
          </span>
        )}
      </button>
    )
  }

  // ── Mobile drawer ──────────────────────────────────────────────────────────
  if (isMobile) {
    return (
      <>
        {/* Backdrop overlay */}
        {mobileOpen && (
          <div
            onClick={onMobileClose}
            style={{
              position: 'fixed', inset: 0,
              background: 'rgba(0,0,0,0.6)',
              zIndex: 49,
            }}
          />
        )}
        {/* Drawer */}
        <aside ref={menuRef} tabIndex={-1} onKeyDown={onMenuKeyDown} style={{
          outline: 'none',
          position: 'fixed',
          top: 'var(--topnav-h, 64px)' as any,
          left: mobileOpen ? 0 : -SIDEBAR_W - 10,
          width: SIDEBAR_W,
          height: 'calc(100vh - var(--topnav-h, 64px))' as any,
          background: '#0A2342',
          borderRight: '1px solid rgba(212,175,55,0.15)',
          display: 'flex',
          flexDirection: 'column',
          overflowY: 'auto',
          overflowX: 'hidden',
          transition: 'left 0.25s ease',
          zIndex: 50,
        }}>
          {focusStyle}
          <nav style={{ flex: 1, padding: '8px' }}>
            {SECTIONS.map((section) => (
              <div key={section.heading} style={{ marginBottom: 6 }}>
                <div style={{ padding: '10px 12px 4px', fontFamily: 'Montserrat, sans-serif', fontSize: 10, fontWeight: 700, color: 'rgba(237,232,219,0.45)', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
                  {section.heading}
                </div>
                {section.items.map((item) => renderItem(item))}
              </div>
            ))}
          </nav>
          <div style={{ padding: '12px 16px', borderTop: '1px solid rgba(212,175,55,0.12)', fontFamily: 'Cinzel, serif', fontSize: 9, color: 'rgba(237,232,219,0.25)', letterSpacing: '0.12em', textAlign: 'center', flexShrink: 0 }}>
            DRU AI LEADERSHIP ECOSYSTEM
          </div>
        </aside>
      </>
    )
  }

  // ── Desktop sidebar ────────────────────────────────────────────────────────
  return (
    <aside ref={menuRef} tabIndex={-1} onKeyDown={onMenuKeyDown} style={{
      outline: 'none',
      position: 'fixed',
      top: 'var(--topnav-h, 120px)' as any,
      left: 0,
      width: w,
      height: 'calc(100vh - var(--topnav-h, 120px))' as any,
      background: '#0A2342',
      borderRight: '1px solid rgba(212,175,55,0.15)',
      display: 'flex',
      flexDirection: 'column',
      overflowY: 'auto',
      overflowX: 'hidden',
      transition: 'width 0.25s ease',
      zIndex: 40,
      flexShrink: 0,
    }}>
      {focusStyle}
      <nav style={{ flex: 1, padding: '8px' }}>
        {SECTIONS.map((section) => (
          <div key={section.heading} style={{ marginBottom: 6 }}>
            {showText && (
              <div style={{ padding: '10px 12px 4px', fontFamily: 'Montserrat, sans-serif', fontSize: 10, fontWeight: 700, color: 'rgba(237,232,219,0.45)', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
                {section.heading}
              </div>
            )}
            {!showText && <div style={{ height: 8 }} />}
            {section.items.map((item) => renderItem(item))}
          </div>
        ))}
      </nav>
      {showText && (
        <div style={{ padding: '12px 16px', borderTop: '1px solid rgba(212,175,55,0.12)', fontFamily: 'Cinzel, serif', fontSize: 9, color: 'rgba(237,232,219,0.25)', letterSpacing: '0.12em', textAlign: 'center', flexShrink: 0 }}>
          DRU AI LEADERSHIP ECOSYSTEM
        </div>
      )}
    </aside>
  )
}
