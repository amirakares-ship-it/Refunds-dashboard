import React, { useState, useMemo, useRef, useEffect } from 'react';
import { RefundRecord } from '../../types';
import { formatEGP, formatEGPFull, extractPossibleMonthIndices, parseMonthAndYear } from '../../utils/dataProcessor';
import { Calendar, Maximize2, DollarSign, Hash, ArrowUpRight, ArrowDownRight, Filter, RotateCcw, Building2, Layers, Clock } from 'lucide-react';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  Tooltip, 
  ResponsiveContainer, 
  Legend, 
  CartesianGrid,
  LabelList 
} from 'recharts';

interface YearlyComparisonChartProps {
  records: RefundRecord[];
  onExpandChart?: (chartId: string, title: string, desc?: string) => void;
  currentYear: number;
  customTitle?: string;
  customDescription?: string;
  isLight?: boolean;
  isFullscreen?: boolean;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Safely resolves the Year and Month Index (0..11) based strictly on Action Date
 */
export function getRecordActionDateInfo(r: RefundRecord): { year: number; monthIdx: number } {
  // Priority: actionDate -> csDate -> requestDate -> requestMonth
  const targetDateStr = r.actionDate || r.csDate || r.requestDate || r.requestMonth || '';
  let resolvedYear = r.year || r.refundYear || 2026;
  let resolvedMonthIdx = 0; // default to Jan (0)

  // 1. Try structured parse
  const parsed = parseMonthAndYear(targetDateStr);
  if (parsed) {
    if (parsed.year && parsed.year >= 2021 && parsed.year <= 2099) {
      resolvedYear = parsed.year;
    }
    if (parsed.monthIndex >= 1 && parsed.monthIndex <= 12) {
      resolvedMonthIdx = parsed.monthIndex - 1;
    }
  } else {
    // 2. Extract possible month index
    const mIndices = extractPossibleMonthIndices(targetDateStr);
    if (mIndices.length > 0) {
      resolvedMonthIdx = Math.max(0, Math.min(11, mIndices[0] - 1));
    }
    // 3. Extract 4-digit year if present in target date string
    const match = String(targetDateStr).match(/\b(20[2-9]\d)\b/);
    if (match) {
      resolvedYear = parseInt(match[1], 10);
    }
  }

  // If actionDate specifically contains a 4-digit year in text/numbers
  if (r.actionDate) {
    const yrMatch = String(r.actionDate).match(/\b(20[2-9]\d)\b/);
    if (yrMatch) {
      resolvedYear = parseInt(yrMatch[1], 10);
    }
  }

  return {
    year: resolvedYear,
    monthIdx: resolvedMonthIdx,
  };
}

// Helper to format amount in Millions (e.g. 1.25M, 0.45M, 2M)
function formatPerMillion(amount: number): string {
  if (!amount || amount === 0) return '0M';
  const m = amount / 1000000;
  if (m >= 100) {
    return `${m.toFixed(1)}M`;
  }
  if (m >= 1) {
    return `${m.toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (m >= 0.01) {
    return `${m.toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  return `${m.toFixed(3)}M`;
}

/** Newest year first: purple, sky, amber */
const YEAR_COLORS = [
  { bar: '#a855f7', light: '#9333ea', dark: '#c084fc' },
  { bar: '#0ea5e9', light: '#0284c7', dark: '#38bdf8' },
  { bar: '#f59e0b', light: '#b45309', dark: '#fbbf24' },
];

export const YearlyComparisonChart: React.FC<YearlyComparisonChartProps> = ({
  records,
  onExpandChart,
  customTitle,
  customDescription,
  currentYear,
  isLight = false,
  isFullscreen = false,
}) => {
  const [span, setSpan] = useState<2 | 3>(2);
  const years = Array.from({ length: span }, (_, i) => currentYear - span + 1 + i);
  const colorOf = (y: number) => YEAR_COLORS[currentYear - y];
  const prevYear = currentYear - 1;
  // A title saved with old years in it follows the data; a custom title is kept.
  const title = !customTitle || /^Refunds Comparison/i.test(customTitle)
    ? `Refunds Comparison: ${years.join(' VS ')}`
    : customTitle;
  const [metric, setMetric] = useState<'amount' | 'count'>('amount');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'default' | 'Request'>('ALL');
  const [companyFilter, setCompanyFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'monthly' | 'company'>('monthly');
  const [isFilterOpen, setIsFilterOpen] = useState<boolean>(false);
  const filterRef = useRef<HTMLDivElement>(null);

  // Close filter dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    if (isFilterOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isFilterOpen]);

  // Discover available companies dynamically
  const availableCompanies = useMemo(() => {
    const set = new Set<string>();
    records.forEach(r => {
      if (r.company) {
        const c = r.company.trim();
        if (c) set.add(c);
      }
    });
    if (set.size === 0) return ['Aman', 'Ollin', 'Premium', 'Contact'];
    return Array.from(set).sort();
  }, [records]);

  // Count active filters
  const activeFiltersCount = (typeFilter !== 'ALL' ? 1 : 0) + (companyFilter !== 'ALL' ? 1 : 0);

  // Filter valid refund records (Cancelled & Cheque Pending, excluding Reactive)
  const validRecords = useMemo(() => {
    return records.filter(r => {
      if (r.reactive) return false;
      const statusLower = (r.status || '').toLowerCase();
      const isValidStatus = statusLower === 'cancelled' || statusLower === 'cheque pending';
      if (!isValidStatus) return false;

      if (typeFilter !== 'ALL' && r.type.toLowerCase() !== typeFilter.toLowerCase()) {
        return false;
      }
      if (companyFilter !== 'ALL' && r.company.toLowerCase() !== companyFilter.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [records, typeFilter, companyFilter]);

  // Totals per year / month / company, based on Action Date. Keys: amount_<year>, count_<year>
  const { totals, monthlyData, companyData } = useMemo(() => {
    const empty = () => {
      const row: Record<string, any> = {};
      for (let y = currentYear - 2; y <= currentYear; y++) { row[`amount_${y}`] = 0; row[`count_${y}`] = 0; }
      return row;
    };
    const totals = empty();
    const monthly = MONTH_NAMES.map(monthName => ({ ...empty(), monthName }));
    const byCompany = availableCompanies.map(company => ({ ...empty(), company }));

    validRecords.forEach(r => {
      const { year, monthIdx } = getRecordActionDateInfo(r);
      if (year < currentYear - 2 || year > currentYear) return;
      const comp = byCompany.find(c => c.company.toLowerCase() === (r.company || '').toLowerCase());
      [totals, monthly[monthIdx], comp].forEach(row => {
        if (!row) return;
        row[`amount_${year}`] += r.amount;
        row[`count_${year}`] += 1;
      });
    });

    return { totals, monthlyData: monthly, companyData: byCompany };
  }, [validRecords, availableCompanies, currentYear]);

  // Newest year against the one before it
  const change = (row: Record<string, any>, key: 'amount' | 'count') => {
    const now = row[`${key}_${currentYear}`];
    const before = row[`${key}_${prevYear}`];
    const diff = now - before;
    return { diff, pct: before > 0 ? (diff / before) * 100 : 0 };
  };
  const signed = (n: number, money: boolean) => `${n >= 0 ? '+' : '-'}${money ? formatEGP(Math.abs(n)) : Math.abs(n)}`;
  const pctText = (p: number) => `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;

  const cardBg = isLight 
    ? 'bg-white border-slate-200 text-slate-900 shadow-sm' 
    : 'bg-slate-900/90 border-slate-800 text-slate-100 shadow-lg';

  const subTextColor = isLight ? 'text-slate-500' : 'text-slate-400';
  const activePill = isLight ? 'bg-blue-600 text-white font-bold' : 'bg-blue-600 text-white font-bold';

  const currentChartData = viewMode === 'monthly' ? monthlyData : companyData;
  const xKey = viewMode === 'monthly' ? 'monthName' : 'company';

  const resetFilters = () => {
    setTypeFilter('ALL');
    setCompanyFilter('ALL');
  };

  return (
    <div 
      id="chart-yearly-comparison" 
      className={`${cardBg} rounded-2xl ${isFullscreen ? 'p-3 sm:p-4' : 'p-5'} border transition-all relative flex flex-col justify-between`}
    >
      {/* Header & Controls */}
      <div>
        <div className={`flex flex-col md:flex-row md:items-center justify-between gap-2.5 ${isFullscreen ? 'mb-2 sm:mb-2.5' : 'mb-4'}`}>
          <div className="flex items-center gap-2">
            <div className="p-1.5 sm:p-2 rounded-xl bg-indigo-500/10 text-indigo-500">
              <Calendar className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base flex items-center gap-2">
                {title}
              </h3>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] sm:text-[11px] text-indigo-400 dark:text-indigo-300 font-medium flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5 sm:w-3 sm:h-3 inline-block" />
                  Based on Action Date
                </span>
              </div>
            </div>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* View Mode Toggle (Monthly / By Company) */}
            <div className={`flex rounded-lg p-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-800'}`}>
              <button
                id="btn-yearly-view-monthly"
                onClick={() => setViewMode('monthly')}
                className={`text-[11px] sm:text-xs px-2 sm:px-2.5 py-1 rounded-md transition-all ${viewMode === 'monthly' ? activePill : 'text-slate-400'}`}
              >
                Monthly Trend
              </button>
              <button
                id="btn-yearly-view-company"
                onClick={() => setViewMode('company')}
                className={`text-[11px] sm:text-xs px-2 sm:px-2.5 py-1 rounded-md transition-all ${viewMode === 'company' ? activePill : 'text-slate-400'}`}
              >
                By Company
              </button>
            </div>

            {/* 2 or 3 years */}
            <div className={`flex rounded-lg p-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-800'}`}>
              {([2, 3] as const).map(n => (
                <button key={n} onClick={() => setSpan(n)}
                  className={`text-[11px] sm:text-xs px-2 sm:px-2.5 py-1 rounded-md transition-all cursor-pointer ${span === n ? activePill : 'text-slate-400'}`}>
                  {n} Years
                </button>
              ))}
            </div>

            {/* Metric Toggle (Amount / Count) */}
            <div className={`flex rounded-lg p-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-800'}`}>
              <button
                id="btn-yearly-metric-amount"
                onClick={() => setMetric('amount')}
                className={`text-[11px] sm:text-xs px-2 sm:px-2.5 py-1 rounded-md flex items-center gap-1 transition-all ${metric === 'amount' ? activePill : 'text-slate-400'}`}
                title="Amount (EGP)"
              >
                <DollarSign className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                Amount
              </button>
              <button
                id="btn-yearly-metric-count"
                onClick={() => setMetric('count')}
                className={`text-[11px] sm:text-xs px-2 sm:px-2.5 py-1 rounded-md flex items-center gap-1 transition-all ${metric === 'count' ? activePill : 'text-slate-400'}`}
                title="Count (#)"
              >
                <Hash className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                Count
              </button>
            </div>

            {/* Filter Popover Button */}
            <div className="relative" ref={filterRef}>
              <button
                id="btn-yearly-filter-toggle"
                onClick={() => setIsFilterOpen(prev => !prev)}
                className={`text-[11px] sm:text-xs px-2 sm:px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeFiltersCount > 0
                    ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border-blue-500/40 shadow-xs'
                    : isLight
                    ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                }`}
                title="Filter records"
              >
                <Filter className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-blue-500" />
                <span>Filters</span>
                {activeFiltersCount > 0 && (
                  <span className="w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full bg-blue-600 text-white text-[9px] sm:text-[10px] flex items-center justify-center font-bold ml-0.5">
                    {activeFiltersCount}
                  </span>
                )}
              </button>

              {/* Filter Dropdown Popover */}
              {isFilterOpen && (
                <div 
                  className={`absolute right-0 mt-2 w-64 p-3.5 rounded-xl shadow-2xl border z-50 animate-fadeIn text-xs ${
                    isLight 
                      ? 'bg-white border-slate-200 text-slate-800 shadow-slate-300/50' 
                      : 'bg-slate-900 border-slate-700 text-slate-100 shadow-black/80'
                  }`}
                >
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-200 dark:border-slate-800">
                    <span className="font-bold text-xs flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5 text-blue-500" />
                      Filter Comparison
                    </span>
                    {activeFiltersCount > 0 && (
                      <button
                        onClick={resetFilters}
                        className="text-[11px] text-rose-500 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        Reset
                      </button>
                    )}
                  </div>

                  {/* Filter 1: Type */}
                  <div className="mb-3 space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400 flex items-center gap-1">
                      <Layers className="w-3 h-3 text-amber-500" />
                      Refund Type
                    </label>
                    <select
                      id="select-yearly-type-filter"
                      value={typeFilter}
                      onChange={(e) => setTypeFilter(e.target.value as any)}
                      className={`w-full text-xs px-2.5 py-1.5 rounded-lg border outline-none font-medium ${
                        isLight ? 'bg-slate-50 border-slate-300 text-slate-800' : 'bg-slate-800 border-slate-700 text-slate-200'
                      }`}
                    >
                      <option value="ALL">All Types</option>
                      <option value="default">Default Only</option>
                      <option value="Request">Request Only</option>
                    </select>
                  </div>

                  {/* Filter 2: Company */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400 flex items-center gap-1">
                      <Building2 className="w-3 h-3 text-purple-500" />
                      Company
                    </label>
                    <select
                      id="select-yearly-company-filter"
                      value={companyFilter}
                      onChange={(e) => setCompanyFilter(e.target.value)}
                      className={`w-full text-xs px-2.5 py-1.5 rounded-lg border outline-none font-medium ${
                        isLight ? 'bg-slate-50 border-slate-300 text-slate-800' : 'bg-slate-800 border-slate-700 text-slate-200'
                      }`}
                    >
                      <option value="ALL">All Companies</option>
                      {availableCompanies.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-end">
                    <button
                      onClick={() => setIsFilterOpen(false)}
                      className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg text-xs transition-colors cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Expand / Fullscreen Button */}
            {!isFullscreen && onExpandChart && (
              <button
                id="btn-yearly-expand"
                onClick={() => onExpandChart('yearly_comparison', title, customDescription)}
                className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                  isLight 
                    ? 'border-slate-300 hover:bg-slate-100 text-slate-600' 
                    : 'border-slate-700 hover:bg-slate-800 text-slate-300'
                }`}
                title="Expand fullscreen"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Top Highlight Summary Strip */}
        <div className={`grid grid-cols-1 gap-2 ${span === 3 ? 'sm:grid-cols-2 xl:grid-cols-4' : 'sm:grid-cols-3'} ${isFullscreen ? 'mb-2 sm:mb-2.5' : 'mb-4'}`}>
          {years.map(y => {
            const color = isLight ? colorOf(y).light : colorOf(y).dark;
            return (
              <div key={y} className={`p-2.5 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-800/40 border-slate-700/50'}`}>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] sm:text-xs font-semibold flex items-center gap-1" style={{ color }}>
                    <span className="w-2 h-2 rounded-full inline-block" style={{ background: colorOf(y).bar }} />
                    Total {y}
                  </span>
                  <span className="text-[11px] font-bold font-mono" style={{ color }}>#{totals[`count_${y}`]}</span>
                </div>
                <div className={`${isFullscreen ? 'text-base sm:text-lg' : 'text-xl'} font-black mt-0.5 tracking-tight`} style={{ color }}>
                  {formatEGP(totals[`amount_${y}`])}
                </div>
                <div className={`text-[9px] sm:text-[10px] font-mono mt-0.5 ${subTextColor}`}>{formatEGPFull(totals[`amount_${y}`])}</div>
              </div>
            );
          })}

          {/* Variance: newest year vs the previous one */}
          {(() => {
            const main = change(totals, metric);
            const other = change(totals, metric === 'amount' ? 'count' : 'amount');
            const up = main.diff >= 0;
            const tone = up ? 'text-rose-500' : 'text-emerald-500';
            return (
              <div className={`p-2.5 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-800/40 border-slate-700/50'}`}>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-400">{currentYear} vs {prevYear}</span>
                  <span className={`text-[11px] font-bold font-mono flex items-center gap-0.5 ${tone}`}>
                    {up ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                    {pctText(main.pct)}
                  </span>
                </div>
                <div className={`${isFullscreen ? 'text-base sm:text-lg' : 'text-xl'} font-black mt-0.5 tracking-tight ${tone}`}>
                  {signed(main.diff, metric === 'amount')}
                </div>
                <div className={`text-[9px] sm:text-[10px] font-mono mt-0.5 ${subTextColor}`}>
                  {metric === 'amount' ? 'Count' : 'Amount'}: {signed(other.diff, metric !== 'amount')} ({pctText(other.pct)})
                </div>
              </div>
            );
          })()}
        </div>

        {/* Grouped Bar Chart */}
        <div style={{ width: '100%', height: isFullscreen ? 360 : 340 }} className="w-full mt-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={currentChartData} margin={{ top: 36, right: 15, left: 5, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={isLight ? '#e2e8f0' : '#334155'} opacity={0.6} />
              <XAxis 
                dataKey={xKey} 
                stroke={isLight ? '#64748b' : '#94a3b8'} 
                tick={{ fill: isLight ? '#475569' : '#cbd5e1', fontSize: 11 }}
              />
              <YAxis 
                stroke={isLight ? '#64748b' : '#94a3b8'} 
                tick={{ fill: isLight ? '#475569' : '#cbd5e1', fontSize: 11 }}
                tickFormatter={(val) => metric === 'amount' ? `${(val / 1000000).toFixed(1)}M` : `${val}`}
                domain={[0, (dataMax: number) => Math.ceil(dataMax * 1.22)]}
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload;
                  const main = change(d, metric);
                  return (
                    <div className={`p-3 rounded-xl border shadow-xl text-xs space-y-1.5 ${
                      isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-slate-900 border-slate-700 text-white'
                    }`}>
                      <div className="font-bold">{label}</div>
                      {years.map(y => (
                        <div key={y} className="flex justify-between gap-4">
                          <span className="font-semibold" style={{ color: colorOf(y).bar }}>{y}:</span>
                          <span className="font-mono font-bold">{formatEGPFull(d[`amount_${y}`])} (#{d[`count_${y}`]})</span>
                        </div>
                      ))}
                      <div className={`font-mono font-bold pt-1 ${main.diff >= 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
                        {currentYear} vs {prevYear}: {signed(main.diff, metric === 'amount')} ({pctText(main.pct)})
                      </div>
                    </div>
                  );
                }}
              />
              <Legend 
                verticalAlign="top" 
                align="right" 
                wrapperStyle={{ paddingBottom: 6, fontSize: 11 }}
                formatter={(value) => <span className={isLight ? 'text-slate-700' : 'text-slate-200'}>{value}</span>}
              />
              {years.map(y => (
                <Bar key={y} dataKey={`${metric}_${y}`} name={`${y} Refunds`} fill={colorOf(y).bar} radius={[4, 4, 0, 0]} maxBarSize={36}>
                  <LabelList
                    dataKey={`${metric}_${y}`}
                    position="top"
                    formatter={(v: any) => (Number(v) > 0 ? (metric === 'amount' ? formatPerMillion(Number(v)) : Number(v).toLocaleString()) : '')}
                    style={{ fill: isLight ? colorOf(y).light : colorOf(y).dark, fontSize: span === 3 ? 9 : 11.5, fontWeight: 800 }}
                  />
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
