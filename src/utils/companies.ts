/**
 * Central company registry.
 *
 * Every chart / table / filter reads its list of companies from here instead of a hard-coded list,
 * so a company that appears in the uploaded sheet (e.g. "Fast track") shows up everywhere on its own.
 *
 *  - names are normalised (Fast track / Fastrack / FAST TRACK / فاست تراك -> "Fast track")
 *  - the four original companies keep their order and colours
 *  - other companies get a stable colour from the palette
 *  - FUNDS_EXCLUDED_COMPANIES = companies that are NOT shown in the Funds section (Contact)
 */

/** The original companies: they always exist, in this order, with these colours. */
export const BASE_COMPANIES = ['Ollin', 'Premium', 'Aman', 'Contact'];

export const BASE_COMPANY_COLORS: Record<string, string> = {
  Ollin: '#2563eb',
  Premium: '#ec4899',
  Aman: '#10b981',
  Contact: '#f59e0b',
};

/** Companies that must not appear in the Funds section. */
export const FUNDS_EXCLUDED_COMPANIES = ['Contact'];

/** Other spellings -> display name. Keys are compared after `companyKey()` (lower case, no spaces / symbols). */
const COMPANY_ALIASES: Record<string, string> = {
  fasttrack: 'Fast track',
  fastrack: 'Fast track',
  فاستتراك: 'Fast track',
  فاستراك: 'Fast track',
  onefinance: 'One Finance',
};

const EXTRA_PALETTE = [
  '#8b5cf6', '#06b6d4', '#ef4444', '#84cc16', '#f97316',
  '#14b8a6', '#a855f7', '#eab308', '#0ea5e9', '#d946ef',
  '#22c55e', '#64748b',
];

/** lower case, without spaces / symbols (Arabic letters are kept) */
export const companyKey = (s: string): string =>
  String(s ?? '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]/g, '');

/** Canonical display name of a company as written in the sheet. */
export function normalizeCompanyName(raw: string | undefined | null): string {
  const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return clean;
  const key = companyKey(clean);
  const base = BASE_COMPANIES.find(b => companyKey(b) === key);
  if (base) return base;
  if (COMPANY_ALIASES[key]) return COMPANY_ALIASES[key];
  return clean;
}

/* ---------------------------------------------------------------------------------------------
 * Registry: filled once from ALL records (before filters) so the lists do not change when a
 * company filter is active.
 * ------------------------------------------------------------------------------------------- */
let registered: string[] = [];
const listeners = new Set<() => void>();

export function registerCompanies(records: { company?: string }[]): void {
  const seen = new Set<string>();
  records.forEach(r => {
    const c = normalizeCompanyName(r.company);
    if (c && c.toLowerCase() !== 'unknown') seen.add(c);
  });
  const extras = Array.from(seen).filter(c => !BASE_COMPANIES.includes(c)).sort((a, b) => a.localeCompare(b));
  const next = [...BASE_COMPANIES, ...extras];
  if (next.join('|') !== registered.join('|')) {
    registered = next;
    listeners.forEach(l => l());
  }
}

/** All companies: the 4 originals first, then every other company found in the data (A-Z). */
export function getCompanies(extra: string[] = []): string[] {
  const base = registered.length ? registered : [...BASE_COMPANIES];
  const more = extra.map(normalizeCompanyName).filter(c => c && !base.includes(c) && c.toLowerCase() !== 'unknown');
  return more.length ? [...base, ...Array.from(new Set(more)).sort((a, b) => a.localeCompare(b))] : base;
}

/** Companies shown in the Funds section (everything except FUNDS_EXCLUDED_COMPANIES). */
export function getFundsCompanies(extra: string[] = []): string[] {
  return getCompanies(extra).filter(c => !FUNDS_EXCLUDED_COMPANIES.includes(c));
}

/** Colour of a company: fixed for the originals, a stable palette colour for the others. */
export function getCompanyColor(name: string): string {
  const c = normalizeCompanyName(name);
  if (BASE_COMPANY_COLORS[c]) return BASE_COMPANY_COLORS[c];
  const extras = getCompanies().filter(x => !BASE_COMPANIES.includes(x));
  const taken = new Set<number>();
  // stable: hash of the name decides the colour; a clash moves to the next free colour
  const order = [...extras].sort((a, b) => hash(a) - hash(b) || a.localeCompare(b));
  const map: Record<string, number> = {};
  order.forEach(x => {
    let idx = hash(x) % EXTRA_PALETTE.length;
    while (taken.has(idx) && taken.size < EXTRA_PALETTE.length) idx = (idx + 1) % EXTRA_PALETTE.length;
    taken.add(idx);
    map[x] = idx;
  });
  return EXTRA_PALETTE[map[c] ?? hash(c) % EXTRA_PALETTE.length];
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Key used for the dynamic per-company fields of the waterfall rows, e.g. "Fast trackAmount". */
export const companyAmountKey = (c: string) => `${c}Amount`;
export const companyCountKey = (c: string) => `${c}Count`;

/** For React: re-render when the list of companies changes. */
export function subscribeCompanies(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/* ---------------------------------------------------------------------------------------------
 * Text colours for the company columns of the tables (header / cell / footer).
 * The originals keep their Tailwind classes; any other company uses its palette colour inline.
 * ------------------------------------------------------------------------------------------- */
const BASE_TONES: Record<string, { headLight: string; headDark: string; cell: string; foot: string }> = {
  Ollin: { headLight: 'text-blue-300', headDark: 'text-blue-400', cell: 'text-blue-600 dark:text-blue-400', foot: 'text-blue-300' },
  Premium: { headLight: 'text-pink-300', headDark: 'text-pink-400', cell: 'text-pink-600 dark:text-pink-400', foot: 'text-pink-300' },
  Aman: { headLight: 'text-emerald-300', headDark: 'text-emerald-400', cell: 'text-emerald-600 dark:text-emerald-400', foot: 'text-emerald-300' },
  Contact: { headLight: 'text-amber-300', headDark: 'text-amber-400', cell: 'text-amber-600 dark:text-amber-400', foot: 'text-amber-300' },
};

export function companyTone(
  name: string,
  kind: 'head' | 'cell' | 'foot',
  isLight = true
): { className: string; style?: { color: string } } {
  const t = BASE_TONES[normalizeCompanyName(name)];
  if (t) {
    return { className: kind === 'head' ? (isLight ? t.headLight : t.headDark) : kind === 'cell' ? t.cell : t.foot };
  }
  return { className: '', style: { color: getCompanyColor(name) } };
}
