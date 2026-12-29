// Which heading font a page takes, so it matches the monitoring board: the board sets
// Power and Incidents in mono and the water, land and weather domains in serif
// (lib/monitoring-domains.js). Pages without a single domain are serif too.
// DashboardLayout puts the answer on <main data-display>; index.css defines the fonts.
const MONO_PAGES = ['/grid-status', '/electricity', '/pr-iom', '/outages', '/alerts', '/events', '/sector/power']

export function pageFont(pathname) {
  const path = pathname.toLowerCase()
  return MONO_PAGES.some((page) => path === page || path.startsWith(`${page}/`)) ? 'mono' : 'serif'
}
