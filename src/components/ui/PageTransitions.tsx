'use client'
// Page transitions (motion system Phase 3 — ui-theme.md "Motion").
//
// Uses the browser's View Transitions API around Next's client-side
// navigation: the outgoing page fades out and the incoming one rises in,
// while the top nav and bottom tab bar are captured separately and stay put.
//
// Behind a flag, off by default:
//   - NEXT_PUBLIC_PAGE_TRANSITIONS=on turns it on for everyone (Vercel env).
//   - Any URL with ?vt=1 turns it on for this device only (localStorage),
//     ?vt=0 turns it off again. That lets one phone try it in production
//     before anyone else sees it.
// It also needs browser support (document.startViewTransition: Chrome/Android
// 111+, Safari/iOS 18+) and is skipped under prefers-reduced-motion.
//
// Opt-in per link: only <a data-vt> (the bottom tabs, More-sheet rows, Home
// tiles and quick actions) and BackButton use it. A global interceptor would
// turn every <Link replace> (e.g. Team Record filter pills) into a push and
// break back navigation, because a Link's props aren't visible in the DOM.
//
// While the flag is on, <html data-vt="on"> is set so the CSS that names the
// nav bars for capture (globals.css) only applies then.

import { createContext, useCallback, useContext, useEffect, useRef, useState, Suspense } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { prefersReducedMotion } from '@/lib/motion'

const STORAGE_KEY = 'hub-vt'
// Never hold the old page's snapshot longer than this waiting for the new
// route to commit (a cold serverless start can take seconds).
const MAX_WAIT_MS = 1500

type ViewTransitionDoc = Document & {
  startViewTransition?: (update: () => Promise<void> | void) => {
    ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void>
  }
}

interface PageTransitionApi {
  /** router.back() wrapped in a page transition when enabled. */
  back: () => void
}

const PageTransitionContext = createContext<PageTransitionApi>({ back: () => {} })

function readDeviceFlag(): boolean | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    return v === '1' ? true : v === '0' ? false : null
  } catch { return null }
}

function supported(): boolean {
  return typeof document !== 'undefined' && typeof (document as ViewTransitionDoc).startViewTransition === 'function'
}

/** Watches the URL; resolves any pending "wait for the new route" promise. */
function RouteWatcher({ onChange }: { onChange: (url: string) => void }) {
  const pathname = usePathname()
  const search = useSearchParams()
  const url = search?.toString() ? `${pathname}?${search.toString()}` : pathname
  useEffect(() => { onChange(url) }, [url, onChange])
  return null
}

export function PageTransitionsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [enabled, setEnabled] = useState(false)
  const currentUrl = useRef<string>('')
  const pending = useRef<{ resolve: () => void; timer: ReturnType<typeof setTimeout> } | null>(null)

  // Resolve the flag once on the client: ?vt=1 / ?vt=0 sets the device flag.
  useEffect(() => {
    try {
      const vt = new URLSearchParams(window.location.search).get('vt')
      if (vt === '1' || vt === '0') window.localStorage.setItem(STORAGE_KEY, vt)
    } catch { /* storage blocked — fall back to the env flag */ }
    const device = readDeviceFlag()
    const env = process.env.NEXT_PUBLIC_PAGE_TRANSITIONS === 'on'
    setEnabled((device ?? env) && supported())
  }, [])

  useEffect(() => {
    const root = document.documentElement
    if (enabled) root.setAttribute('data-vt', 'on')
    else root.removeAttribute('data-vt')
  }, [enabled])

  const onRouteChange = useCallback((url: string) => {
    currentUrl.current = url
    if (pending.current) {
      clearTimeout(pending.current.timer)
      const { resolve } = pending.current
      pending.current = null
      // This effect runs after React has committed the new route, which is
      // all the "new" snapshot needs. Don't wait for requestAnimationFrame:
      // the browser suppresses rendering while the update callback is
      // pending, so a frame callback would never fire and the transition
      // would hang until the browser's own timeout aborts it.
      resolve()
    }
  }, [])

  const run = useCallback((navigate: () => void) => {
    const doc = document as ViewTransitionDoc
    if (!enabled || !doc.startViewTransition || prefersReducedMotion()) { navigate(); return }
    const vt = doc.startViewTransition(() => new Promise<void>(resolve => {
      const timer = setTimeout(() => { pending.current = null; resolve() }, MAX_WAIT_MS)
      pending.current = { resolve, timer }
      navigate()
    }))
    // An aborted or skipped transition rejects these; navigation itself has
    // already happened, so there's nothing to handle beyond silencing them.
    const ignore = () => {}
    vt.ready.catch(ignore); vt.finished.catch(ignore); vt.updateCallbackDone.catch(ignore)
  }, [enabled])

  // Intercept clicks on opted-in links only.
  useEffect(() => {
    if (!enabled) return
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[data-vt]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      const href = url.pathname + url.search + url.hash
      const here = currentUrl.current || window.location.pathname + window.location.search
      if (url.pathname + url.search === here) return // same page: let Link handle it
      // Capture phase runs before React's handlers: Next's <Link> sees
      // defaultPrevented and skips its own navigation; the link's own
      // onClick (e.g. closing the More sheet) still runs.
      e.preventDefault()
      run(() => router.push(href))
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [enabled, run, router])

  const back = useCallback(() => run(() => router.back()), [run, router])

  return (
    <PageTransitionContext.Provider value={{ back }}>
      <Suspense fallback={null}>
        <RouteWatcher onChange={onRouteChange} />
      </Suspense>
      {children}
    </PageTransitionContext.Provider>
  )
}

export function usePageTransitions(): PageTransitionApi {
  return useContext(PageTransitionContext)
}
