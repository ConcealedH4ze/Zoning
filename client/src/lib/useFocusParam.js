import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

/** Scroll to and focus the field named by `?focus=<fieldId>` once the form finishes loading. */
export function useFocusParam(loading) {
  const [searchParams] = useSearchParams()
  const target = searchParams.get('focus')

  useEffect(() => {
    if (loading || !target) return undefined
    const timer = window.setTimeout(() => {
      const element = document.getElementById(target)
      if (!element) return
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      element.focus?.({ preventScroll: true })
    }, 140)
    return () => window.clearTimeout(timer)
  }, [loading, target])
}
