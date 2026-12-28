import { useEffect, useState } from 'react'

export function useIsMobile(breakpoint = 768) {
  // The same edge as the style sheets (767.98px). At a zoom level that gives a
  // fractional width, a 767px query would leave a gap where the page is laid out
  // for a phone and the code believes it is not.
  const query = `(max-width: ${breakpoint - 0.02}px)`
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const handler = (e) => setIsMobile(e.matches)
    setIsMobile(mq.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [query])
  return isMobile
}
