import React, { useState, useMemo, useEffect } from 'react';
import { Loader2, CheckCircle2, LayoutDashboard, LayoutGrid } from 'lucide-react';
import { setActiveYear } from './utils/activeYear';
import { loadCancellations, loadLocalCancellations } from './utils/cancellationsStore';
import { calculateCancellationKpis, recordsForYear } from './utils/cancellationsProcessor';
import { 
  getInitialRecords, 
  saveRecordsToStorage, 
  saveBaselineRecords, 
  resetToBaselineRecords 
} from './data/seedDataset';
import { parseCsvToRecords } from './utils/csvParser';
import { rawCsvDataString } from './data/fullCsvData';
import { initialFinancedFunds } from './data/initialFunds';
import { defaultCustomization } from './data/defaultCustomization';
import { 
  RefundRecord, 
  DashboardFilters, 
  ManualInputs, 
  ChartModalState,
  DashboardCustomization 
} from './types';
import { 
  filterRecords, 
  calculateKpis,
  formatMonthLabel,
  parseMonthAndYear
} from './utils/dataProcessor';
import { exportDashboardToPdf, exportSinglePagePdf, exportAllPagesPdf } from './utils/exportUtils';

import { Header } from './components/Header';
import { CancellationRequestsSection } from './components/CancellationRequestsSection';
import { KpiCards } from './components/KpiCards';
import { ManualInputModal } from './components/ManualInputModal';
import { FileUploadModal } from './components/FileUploadModal';
import { AdminPasswordModal } from './components/AdminPasswordModal';
import { AdminPanel } from './components/AdminPanel';
import { PdfExportModal } from './components/PdfExportModal';
import { ChartModal } from './components/ChartModal';
import { getActiveRecordsFromSqlite } from './utils/sqliteStore';
import {
  subscribeToActiveCloudState,
  getActiveCloudDataset,
  getCloudManualInputs,
  saveManualInputsToCloud,
  getCloudCustomization,
  saveCustomizationToCloud,
} from './utils/cloudSync';

import { CSWorkSection } from './components/charts/CSWorkSection';
import { FundsSection } from './components/charts/FundsSection';
import { FinanceSection } from './components/charts/FinanceSection';
import { RequestDonutChart } from './components/charts/RequestDonutChart';
import { AmountTypeDonutChart } from './components/charts/AmountTypeDonutChart';
import { DefaultFunnelChart } from './components/charts/DefaultFunnelChart';
import { CompanyPieChart } from './components/charts/CompanyPieChart';
import { TimelineChart } from './components/charts/TimelineChart';
import { WaterfallChart } from './components/charts/WaterfallChart';
import { FundsVsRefundsTable } from './components/charts/FundsVsRefundsTable';
import { TenureDoubleBarChart } from './components/charts/TenureDoubleBarChart';
import { YearlyComparisonChart } from './components/charts/YearlyComparisonChart';
import { normalizeCompanyName, registerCompanies } from './utils/companies';
import { DynamicChartRenderer } from './components/charts/DynamicChartRenderer';

export default function App() {
  // Main Dataset State (initialized from localStorage if present, or raw csv)
  const [rawRecords, setRecords] = useState<RefundRecord[]>(() => getInitialRecords());

  // Company names are normalised (Fast track / Fastrack / ... -> "Fast track") and the list of companies found in the data
  // is registered ONCE here, so every chart / table / filter shows every company (new ones appear on their own).
  const records = useMemo(() => {
    const normalized = rawRecords.map(r => {
      const c = normalizeCompanyName(r.company);
      return c && c !== r.company ? { ...r, company: c } : r;
    });
    registerCompanies(normalized);
    return normalized;
  }, [rawRecords]);

  // Automatically sync with the project's shared database on load
  useEffect(() => {
    getActiveRecordsFromSqlite().then(({ records: activeRecords }) => {
      if (activeRecords && activeRecords.length > 0) {
        setRecords(activeRecords);
      }
    }).catch(err => {
      console.error('Error initializing active records from storage:', err);
    });

    // Real-time listener: When another user or admin uploads/changes the dataset on the cloud, sync immediately
    const unsubscribe = subscribeToActiveCloudState(() => {
      getActiveCloudDataset().then(({ records: cloudRecs }) => {
        if (cloudRecs && cloudRecs.length > 0) {
          setRecords(cloudRecs);
        }
      }).catch(err => console.warn('Cloud update sync failed:', err));
    });

    return () => unsubscribe();
  }, []);

  // Save records to localStorage on update
  useEffect(() => {
    saveRecordsToStorage(records);
  }, [records]);
  
  // Customization State for full control admin panel (persisted)
  const [customization, setCustomization] = useState<DashboardCustomization>(() => {
    try {
      const saved = localStorage.getItem('dashboard_customization_v5');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Ensure removed charts are filtered out from All Refunds
        parsed.chartConfigs = parsed.chartConfigs.filter((c: any) => 
          c.id !== 'request_donut' && 
          c.id !== 'default_funnel' && 
          c.id !== 'funds_vs_refunds_table'
        );
        
        // Ensure yearly_comparison exists and has half span beside tenure_double_bar
        const hasYearly = parsed.chartConfigs.some((c: any) => c.id === 'yearly_comparison');
        if (!hasYearly) {
          parsed.chartConfigs.push({
            id: 'yearly_comparison',
            title: 'Refunds Comparison: 2025 VS 2026',
            description: '',
            visible: true,
            dataType: 'ALL',
            metricType: 'amount',
            chartType: 'bar',
            gridSpan: 'half',
          });
        } else {
          parsed.chartConfigs = parsed.chartConfigs.map((c: any) => 
            c.id === 'yearly_comparison' ? { ...c, description: '', gridSpan: 'half' } : c
          );
        }

        if (!parsed.headerSubtitle || parsed.headerSubtitle === 'Dynamic Analytics Dashboard') {
          parsed.headerSubtitle = 'Finance companies';
        }
        return parsed;
      }
    } catch (e) {
      console.error('Error loading customization from localStorage', e);
    }
    return defaultCustomization;
  });

  useEffect(() => {
    try {
      localStorage.setItem('dashboard_customization_v5', JSON.stringify(customization));
    } catch (e) {
      console.error('Error saving customization to localStorage', e);
    }
  }, [customization]);

  // On load, fetch the shared customization (colors/theme/etc.) from the
  // project database so every visitor sees the exact same current look —
  // never the app's built-in default colors — regardless of what (if
  // anything) is cached in their own browser's localStorage.
  useEffect(() => {
    getCloudCustomization().then((cloudCustomization) => {
      if (cloudCustomization) {
        setCustomization(cloudCustomization);
      } else {
        // Nothing has ever been published to the shared database yet.
        // Publish THIS browser's current colors/theme as the baseline so
        // that anyone who opens the dashboard link from now on sees the
        // exact same look this browser is showing right now — no edit
        // needed. (Requires this browser to currently be in unlocked edit
        // mode; if not, this silently no-ops and nothing changes.)
        saveCustomizationToCloud(customization).catch(() => {
          // Not authenticated yet in this browser — safe to ignore, the
          // next explicit edit (or unlocking edit mode) will publish it.
        });
      }
    }).catch(err => console.warn('[Cloud Sync] Failed to load customization:', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dashboard Section: 'all_refunds', 'cs_work', 'funds', or 'finance'
  const [activeSection, setActiveSection] = useState<'all_refunds' | 'cs_work' | 'funds' | 'finance' | 'cancellations'>('all_refunds');

  // Filters State
  const [filters, setFilters] = useState<DashboardFilters>({
    year: 'ALL',
    company: 'ALL',
    requestMonth: 'ALL',
    type: 'ALL',
    status: 'ALL',
    acceptanceYear: 'ALL',
  });

  // Manual Inputs State (persisted)
  const [manualInputs, setManualInputs] = useState<ManualInputs>(() => {
    try {
      const saved = localStorage.getItem('dashboard_manual_inputs_v1');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error('Error loading manual inputs from localStorage', e);
    }
    return {
      manualTotalCancellationCount: null,
      financedFunds: initialFinancedFunds,
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem('dashboard_manual_inputs_v1', JSON.stringify(manualInputs));
    } catch (e) {
      console.error('Error saving manual inputs to localStorage', e);
    }
  }, [manualInputs]);

  // On load, fetch the shared Manual Inputs (Total Cancellation Count
  // override + Financed Funds matrix) from the project database so every
  // visitor sees the same manually-entered numbers, not just this browser.
  useEffect(() => {
    getCloudManualInputs().then((cloudInputs) => {
      if (cloudInputs) {
        setManualInputs(cloudInputs);
      } else {
        // No shared row yet — publish this browser's current manual inputs
        // as the baseline (no-ops silently if not in unlocked edit mode).
        saveManualInputsToCloud(manualInputs).catch(() => {});
      }
    }).catch(err => console.warn('[Cloud Sync] Failed to load manual inputs:', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wrapped setters: update local state immediately (so the UI feels
  // instant) AND persist to the shared project database, so that anyone who
  // opens the dashboard link — not just this browser — sees the change.
  const handleSetManualInputs: React.Dispatch<React.SetStateAction<ManualInputs>> = (value) => {
    setManualInputs(prev => {
      const next = typeof value === 'function' ? (value as (p: ManualInputs) => ManualInputs)(prev) : value;
      saveManualInputsToCloud(next).catch(err => {
        console.warn('[Cloud Sync] Failed to save manual inputs to the shared database — they will only be visible on this device until this succeeds:', err);
      });
      return next;
    });
  };

  const handleSetCustomization: React.Dispatch<React.SetStateAction<DashboardCustomization>> = (value) => {
    setCustomization(prev => {
      const next = typeof value === 'function' ? (value as (p: DashboardCustomization) => DashboardCustomization)(prev) : value;
      saveCustomizationToCloud(next).catch(err => {
        console.warn('[Cloud Sync] Failed to save customization to the shared database — the new colors will only be visible on this device until this succeeds:', err);
      });
      return next;
    });
  };

  // UI Modals State
  const [isManualInputOpen, setIsManualInputOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [isPresentationMode, setIsPresentationMode] = useState(true);
  const [isAdminPasswordOpen, setIsAdminPasswordOpen] = useState(false);

  // Global Export Progress Toast State
  const [exportStatus, setExportStatus] = useState<{
    isExporting: boolean;
    isDone?: boolean;
    title: string;
    subtitle: string;
  }>({
    isExporting: false,
    isDone: false,
    title: '',
    subtitle: '',
  });

  const handleExportSinglePage = async (key: 'all_refunds' | 'cs_work' | 'funds' | 'finance', pageName: string) => {
    try {
      setExportStatus({
        isExporting: true,
        isDone: false,
        title: `جاري إنشاء PDF: ${pageName}...`,
        subtitle: 'يرجى الانتظار بضع ثوانٍ',
      });
      const pageIdMap = {
        all_refunds: 'pdf-page-all-refunds',
        cs_work: 'pdf-page-cs-work',
        funds: 'pdf-page-funds',
        finance: 'pdf-page-finance',
      };
      const targetId = pageIdMap[key] || 'dashboard-content';
      const filename = `Refunds_Report_${key}_${filters.company}_${filters.requestMonth}.pdf`;
      await exportSinglePagePdf(targetId, filename, pageName, isLight);
      setExportStatus({
        isExporting: true,
        isDone: true,
        title: 'تم تصدير ملف PDF بنجاح!',
        subtitle: 'بدأ التنزيل الآن على جهازك',
      });
      setTimeout(() => setExportStatus({ isExporting: false, isDone: false, title: '', subtitle: '' }), 2500);
    } catch (err) {
      console.error('Export error:', err);
      setExportStatus({ isExporting: false, isDone: false, title: '', subtitle: '' });
    }
  };

  const handleExportAllPages = async (onProgress?: (curr: number, total: number) => void) => {
    try {
      setExportStatus({
        isExporting: true,
        isDone: false,
        title: 'جاري تصدير تقرير PDF الشامل (4 صفحات)...',
        subtitle: 'تجميع الصفحات والجداول التنفيذية',
      });
      const pages = [
        { id: 'pdf-page-all-refunds', title: `1. Main Dashboard (${allRefundsTitle})` },
        { id: 'pdf-page-cs-work', title: `2. Customer Service Work Report ${activeYear}` },
        { id: 'pdf-page-funds', title: `3. Monthly Funds & Matrix ${activeYear}` },
        { id: 'pdf-page-finance', title: `4. Finance & Cash Liabilities ${activeYear}` },
      ];
      const filename = `Refunds_Complete_4Page_Report_${filters.company}_${filters.requestMonth}.pdf`;
      await exportAllPagesPdf(pages, filename, isLight, (curr, total) => {
        if (onProgress) onProgress(curr, total);
        setExportStatus({
          isExporting: true,
          isDone: false,
          title: `جاري معالجة صفحة ${curr} من ${total} في PDF...`,
          subtitle: pages[curr - 1]?.title || '',
        });
      });
      setExportStatus({
        isExporting: true,
        isDone: true,
        title: 'تم تصدير تقرير PDF الشامل بنجاح!',
        subtitle: 'بدأ التنزيل الآن على جهازك',
      });
      setTimeout(() => setExportStatus({ isExporting: false, isDone: false, title: '', subtitle: '' }), 3000);
    } catch (err) {
      console.error('Export error:', err);
      setExportStatus({ isExporting: false, isDone: false, title: '', subtitle: '' });
    }
  };

  // Fullscreen Chart Modal State
  const [modalState, setModalState] = useState<ChartModalState>({
    isOpen: false,
    title: '',
    chartId: '',
    description: '',
  });

  // Years found in the sheet. The dashboard shows the latest one unless the Year filter says otherwise.
  const availableYears = useMemo(() => {
    const set = new Set<number>(records.map(r => r.year || r.refundYear || 2026));
    return (set.size ? Array.from(set) : [new Date().getFullYear()]).sort((a, b) => b - a);
  }, [records]);
  const activeYear = filters.year !== 'ALL' && availableYears.includes(Number(filters.year))
    ? Number(filters.year)
    : availableYears[0];
  setActiveYear(activeYear);

  const yearRecords = useMemo(() => {
    return records.filter(r => (r.year || r.refundYear || 2026) === activeYear);
  }, [records, activeYear]);

  // Extract unique available request months from the selected year (Request Date column)
  const availableMonths = useMemo(() => {
    const monthsSet = new Set<string>();
    yearRecords.forEach(r => {
      const d = r.requestDate || r.requestMonth || '';
      const parsed = parseMonthAndYear(d);
      if (parsed) {
        monthsSet.add(parsed.monthShort);
      }
    });
    return Array.from(monthsSet);
  }, [yearRecords]);

  // Filtered Dataset for Dashboard (selected year only)
  const filteredRecords = useMemo(() => {
    return filterRecords(yearRecords, filters);
  }, [yearRecords, filters]);

  // Manual inputs are kept per year. 2026 stays where it always was; other years are stored
  // under "<year>::<company>" keys so a new year never shows last year's typed numbers.
  const yearInputs = useMemo<ManualInputs>(() => {
    if (activeYear === 2026) {
      return {
        ...manualInputs,
        financedFunds: Object.fromEntries(Object.entries(manualInputs.financedFunds).filter(([k]) => !k.includes('::'))),
      };
    }
    const prefix = `${activeYear}::`;
    return {
      manualTotalCancellationCount: manualInputs.financedFunds[`${prefix}__count`]?.value ?? null,
      financedFunds: Object.fromEntries(
        Object.entries(manualInputs.financedFunds)
          .filter(([k]) => k.startsWith(prefix) && !k.endsWith('__count'))
          .map(([k, v]) => [k.slice(prefix.length), v])
      ),
    };
  }, [manualInputs, activeYear]);

  const handleSetYearInputs: React.Dispatch<React.SetStateAction<ManualInputs>> = (value) => {
    const next = typeof value === 'function' ? value(yearInputs) : value;
    handleSetManualInputs(prev => {
      const prefix = `${activeYear}::`;
      const keep = Object.entries(prev.financedFunds).filter(([k]) =>
        activeYear === 2026 ? k.includes('::') : !k.startsWith(prefix));
      const own = Object.entries(next.financedFunds).map(([k, v]) =>
        [activeYear === 2026 ? k : `${prefix}${k}`, v] as const);
      const financedFunds = Object.fromEntries([...keep, ...own]) as ManualInputs['financedFunds'];
      if (activeYear === 2026) {
        return { manualTotalCancellationCount: next.manualTotalCancellationCount, financedFunds };
      }
      if (next.manualTotalCancellationCount !== null) {
        financedFunds[`${prefix}__count`] = { value: next.manualTotalCancellationCount };
      }
      return { manualTotalCancellationCount: prev.manualTotalCancellationCount, financedFunds };
    });
  };

  // KPI Calculations (selected year, filtered)
  const kpis = useMemo(() => {
    return calculateKpis(filteredRecords, yearInputs);
  }, [filteredRecords, yearInputs]);

  // "All" view: adds the Cancellation Requests card (Remaining refunds from that page)
  const [showAll, setShowAll] = useState(false);
  const [cancellations, setCancellations] = useState(() => loadLocalCancellations().records);
  useEffect(() => {
    loadCancellations().then(s => setCancellations(s.records));
  }, [activeSection, showAll]);
  const cancellationCard = useMemo(() => {
    if (!showAll) return undefined;
    const k = calculateCancellationKpis(recordsForYear(cancellations, String(activeYear)));
    return { amount: k.remainingRefund, count: k.remainingCount };
  }, [showAll, cancellations, activeYear]);
  const allRefundsTitle = showAll ? `All Refunds ${activeYear}` : `All Refunds for Financing Companies ${activeYear}`;

  // Handle Fullscreen Chart
  const handleOpenExpandChart = (chartId: string, title: string, description?: string) => {
    setModalState({
      isOpen: true,
      title,
      chartId,
      description,
    });
  };

  const handleCloseChartModal = () => {
    setModalState(prev => ({ ...prev, isOpen: false }));
  };

  // Reset Dataset Handler
  const handleResetData = () => {
    if (confirm('Reset dataset back to the uploaded baseline data?')) {
      const baseline = resetToBaselineRecords();
      setRecords(baseline);
      handleSetManualInputs({
        manualTotalCancellationCount: null,
        financedFunds: initialFinancedFunds,
      });
      setFilters({
        year: 'ALL',
        company: 'ALL',
        requestMonth: 'ALL',
        type: 'ALL',
        status: 'ALL',
        acceptanceYear: 'ALL',
      });
    }
  };

  const handleResetCustomization = () => {
    if (confirm('Reset dashboard appearance and chart configs to default?')) {
      localStorage.removeItem('dashboard_customization_v1');
      handleSetCustomization(defaultCustomization);
    }
  };

  // Helper to map chart ID to chart component or dynamic renderer
  const renderChartById = (chartConfig: any) => {
    const { id, title, description, visible } = chartConfig;
    if (!visible) return null;

    switch (id) {
      case 'yearly_comparison':
        return (
          <YearlyComparisonChart
            key={id}
            records={records}
            currentYear={activeYear}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
          />
        );
      case 'request_donut':
        return (
          <RequestDonutChart
            key={id}
            records={filteredRecords}
            manualTotalCancellations={yearInputs.manualTotalCancellationCount}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
          />
        );
      case 'amount_type_donut':
        return (
          <AmountTypeDonutChart
            key={id}
            records={filteredRecords}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
          />
        );
      case 'company_pie':
        return (
          <CompanyPieChart
            key={id}
            records={filteredRecords}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
          />
        );
      case 'company_timeline':
        return (
          <TimelineChart
            key={id}
            records={filteredRecords}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
            selectedCompany={filters.company}
          />
        );
      case 'acceptance_waterfall':
        return (
          <WaterfallChart
            key={id}
            records={filteredRecords}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
          />
        );
      case 'funds_vs_refunds_table':
        return (
          <FundsVsRefundsTable
            key={id}
            records={filteredRecords}
            manualInputs={yearInputs}
            selectedCompany={filters.company}
            onOpenManualInputs={() => setIsManualInputOpen(true)}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
          />
        );
      case 'tenure_double_bar':
        return (
          <TenureDoubleBarChart
            key={id}
            records={filteredRecords}
            onExpandChart={handleOpenExpandChart}
            customTitle={title}
            customDescription={description}
            isLight={isLight}
          />
        );
      default:
        // Render custom created charts dynamically
        return (
          <div key={id} className={chartConfig.gridSpan === 'full' ? 'col-span-1 lg:col-span-2' : ''}>
            <DynamicChartRenderer
              config={chartConfig}
              records={filteredRecords}
              onExpandChart={handleOpenExpandChart}
            />
          </div>
        );
    }
  };

  // Determine theme class
  const isLight = customization.isLightMode || customization.theme === 'clean-light' || customization.theme === 'soft-warm';

  const themeBgClass = 
    isLight ? 'bg-slate-100 text-slate-800' :
    customization.theme === 'zinc-dark' ? 'bg-zinc-950 text-zinc-100' :
    customization.theme === 'obsidian' ? 'bg-black text-neutral-100' :
    customization.theme === 'navy-midnight' ? 'bg-blue-950 text-blue-100' :
    'bg-slate-950 text-slate-200';

  // Font scale class
  const fontScaleClass = 
    customization.fontSize === 'sm' ? 'text-[88%]' :
    customization.fontSize === 'lg' ? 'text-[108%]' :
    customization.fontSize === 'xl' ? 'text-[118%]' :
    'text-[100%]';

  return (
    <div className={`min-h-screen ${themeBgClass} ${fontScaleClass} font-sans antialiased pb-12 transition-colors duration-300`}>
      
      {/* Top Header & Navigation */}
      <Header
        activeSection={activeSection}
        setActiveSection={setActiveSection}
        filters={filters}
        setFilters={setFilters}
        customization={customization}
        setCustomization={handleSetCustomization}
        onOpenUpload={() => setIsUploadOpen(true)}
        onOpenPdfModal={() => setIsPdfModalOpen(true)}
        onOpenManualInputs={() => setIsManualInputOpen(true)}
        availableMonths={availableMonths}
        availableYears={availableYears}
        activeYear={activeYear}
        isExporting={exportStatus.isExporting}
        isPresentationMode={isPresentationMode}
        setIsPresentationMode={setIsPresentationMode}
        onRequestEditMode={() => setIsAdminPasswordOpen(true)}
      />

      <AdminPasswordModal
        isOpen={isAdminPasswordOpen}
        onClose={() => setIsAdminPasswordOpen(false)}
        onSuccess={() => {
          setIsAdminPasswordOpen(false);
          setIsPresentationMode(false);
        }}
      />

      {/* Main Dashboard Container */}
      <main id="dashboard-content" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {!isPresentationMode && (
         <AdminPanel
    records={records}
    setRecords={setRecords}
    customization={customization}
    setCustomization={handleSetCustomization}
    onResetData={handleResetData}
    onResetCustomization={handleResetCustomization}
  />
)}
      {/* Header Banner */}
{activeSection === 'all_refunds' && (
  <div className="bg-gradient-to-r from-indigo-950 via-slate-900 to-blue-950 text-white rounded-2xl p-6 shadow-xl border border-indigo-500/30">
    <div className="flex items-center gap-4">
      <div className="w-12 h-12 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center border border-indigo-400/30 shadow-inner">
        <LayoutDashboard className="w-6 h-6" />
      </div>
      <div>
        <h2 className="text-xl font-extrabold flex items-center gap-2">
          {allRefundsTitle}
        </h2>
      </div>
      <button
        type="button"
        data-html2canvas-ignore
        onClick={() => setShowAll(v => !v)}
        aria-pressed={showAll}
        title={showAll ? 'Back to Financing Companies' : 'Show all refunds'}
        className={`ml-auto shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
          showAll ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-white/10 border-white/20 text-indigo-100 hover:bg-white/20'
        }`}
      >
        <LayoutGrid className="w-4 h-4" /> All
      </button>
    </div>
  </div>
)}  
        {/* KPI Summary Cards */}
        {activeSection === 'all_refunds' && (
          <KpiCards 
            kpis={kpis} 
            hasManualOverride={yearInputs.manualTotalCancellationCount !== null} 
            configs={customization.kpiConfigs}
            customization={customization}
            cancellationCard={cancellationCard}
          />
        )}

        {/* SECTION 1: Customer Service Work (From PDF) */}
        {activeSection === 'cs_work' && (
          <CSWorkSection
            records={filteredRecords}
            onExpandChart={handleOpenExpandChart}
            isLight={isLight}
          />
        )}

        {/* SECTION 2: All Refunds Dashboard (Grid dynamically populated from customization.chartConfigs) */}
        {activeSection === 'all_refunds' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-fadeIn">
            {customization.chartConfigs.map(chart => renderChartById(chart))}
          </div>
        )}

        {/* SECTION 3: Funds Page (صفحة التمويل) */}
        {activeSection === 'funds' && (
          <FundsSection
            records={filteredRecords}
            manualInputs={yearInputs}
            selectedCompany={filters.company}
            onOpenManualInputs={() => setIsManualInputOpen(true)}
            onExpandChart={handleOpenExpandChart}
            isLight={isLight}
          />
        )}

        {/* SECTION 5: Cancellation Requests 2026 (own sheet, own filters) */}
        {activeSection === 'cancellations' && (
          <CancellationRequestsSection isLight={isLight} isPresentationMode={isPresentationMode} />
        )}

        {/* SECTION 4: Finance Page (صفحة المالية) */}
        {activeSection === 'finance' && (
          <FinanceSection
            records={filteredRecords}
            manualInputs={yearInputs}
            selectedCompany={filters.company}
            onExpandChart={handleOpenExpandChart}
            isLight={isLight}
          />
        )}

      </main>

      {/* Fullscreen Chart Modal */}
      <ChartModal modalState={modalState} onClose={handleCloseChartModal} isLight={isLight}>
        {modalState.chartId === 'yearly_comparison' && (
          <YearlyComparisonChart records={records} currentYear={activeYear} onExpandChart={() => {}} isLight={isLight} isFullscreen={true} />
        )}
        {modalState.chartId === 'amount_type_donut' && (
          <AmountTypeDonutChart records={filteredRecords} onExpandChart={() => {}} isLight={isLight} isFullscreen={true} />
        )}
        {modalState.chartId === 'company_pie' && (
          <CompanyPieChart records={filteredRecords} onExpandChart={() => {}} isLight={isLight} isFullscreen={true} />
        )}
        {modalState.chartId === 'company_timeline' && (
          <TimelineChart records={filteredRecords} onExpandChart={() => {}} isLight={isLight} selectedCompany={filters.company} isFullscreen={true} />
        )}
        {modalState.chartId === 'acceptance_waterfall' && (
          <WaterfallChart records={filteredRecords} onExpandChart={() => {}} isLight={isLight} isFullscreen={true} />
        )}
        {modalState.chartId === 'funds_vs_refunds_table' && (
          <FundsVsRefundsTable
            records={filteredRecords}
            manualInputs={yearInputs}
            selectedCompany={filters.company}
            onOpenManualInputs={() => setIsManualInputOpen(true)}
            onExpandChart={() => {}}
            isLight={isLight}
            isFullscreen={true}
          />
        )}
        {modalState.chartId === 'tenure_double_bar' && (
          <TenureDoubleBarChart records={filteredRecords} onExpandChart={() => {}} isLight={isLight} isFullscreen={true} />
        )}
        {(modalState.chartId === 'cs_company_breakdown' ||
          modalState.chartId === 'cs_company_donut' ||
          modalState.chartId === 'cs_company_metrics_table' ||
          modalState.chartId === 'cs_company_feedback_full') && (
          <CSWorkSection records={filteredRecords} onExpandChart={() => {}} isLight={isLight} standaloneChartId={modalState.chartId} />
        )}
        {(modalState.chartId === 'funds_vs_refunds_barchart' || modalState.chartId === 'funds_distribution_pie') && (
          <FundsSection records={filteredRecords} manualInputs={yearInputs} selectedCompany={filters.company} onOpenManualInputs={() => setIsManualInputOpen(true)} onExpandChart={() => {}} isLight={isLight} standaloneChartId={modalState.chartId} />
        )}
        {(modalState.chartId === 'finance_company_exposure' || modalState.chartId === 'finance_cash_burn_trend' || modalState.chartId === 'finance_settlement_table' || modalState.chartId === 'finance_cheques_table') && (
          <FinanceSection records={filteredRecords} manualInputs={yearInputs} selectedCompany={filters.company} onExpandChart={() => {}} isLight={isLight} standaloneChartId={modalState.chartId} />
        )}
        {!['yearly_comparison', 'request_donut', 'amount_type_donut', 'default_funnel', 'company_pie', 'company_timeline', 'acceptance_waterfall', 'funds_vs_refunds_table', 'tenure_double_bar', 'cs_company_breakdown', 'cs_company_donut', 'cs_company_metrics_table', 'cs_company_feedback_full', 'funds_vs_refunds_barchart', 'funds_distribution_pie', 'finance_company_exposure', 'finance_cash_burn_trend', 'finance_settlement_table', 'finance_cheques_table'].includes(modalState.chartId) && customization.chartConfigs.find(c => c.id === modalState.chartId) && (
          <DynamicChartRenderer
            config={customization.chartConfigs.find(c => c.id === modalState.chartId)!}
            records={filteredRecords}
            onExpandChart={() => {}}
          />
        )}
      </ChartModal>

      {/* Manual Inputs Override Modal */}
      <ManualInputModal
        isOpen={isManualInputOpen}
        onClose={() => setIsManualInputOpen(false)}
        manualInputs={yearInputs}
        setManualInputs={handleSetYearInputs}
        autoTotalCancellations={filteredRecords.filter(r => r.status.toLowerCase() === 'cancelled').length}
      />

      {/* File Upload Modal */}
      <FileUploadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onDatasetUpdate={(newRecords) => {
          saveBaselineRecords(newRecords);
          setRecords(newRecords);
        }}
      />

      {/* PDF & PPT Export Modal */}
      <PdfExportModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        activeSection={activeSection}
        filters={filters}
        isLight={isLight}
        onExportSinglePage={handleExportSinglePage}
        onExportAllPages={handleExportAllPages}
      />

      {/* Hidden Off-screen Render Container for Clean 4-Page PDF & PPT Captures */}
      <div
        id="pdf-export-offscreen-container"
        style={{
          position: 'fixed',
          top: '0',
          left: '-99999px',
          width: '1280px',
          // NOTE: intentionally no `opacity: 0` here — html2canvas renders the
          // actual computed style of the element, so opacity 0 produced a
          // blank/transparent capture (charts & numbers missing from the
          // exported PDF). Being off-screen (far negative `left`) is already
          // enough to keep this container invisible to the user.
          pointerEvents: 'none',
          zIndex: -9999,
        }}
        className="space-y-12"
      >
          {/* PAGE 1: All Refunds Main Dashboard */}
          <div id="pdf-page-all-refunds" className={`p-8 rounded-2xl space-y-6 ${isLight ? 'bg-slate-100 text-slate-900 border border-slate-300' : 'bg-slate-950 text-white border border-slate-800'}`}>
            <div className="border-b pb-4 border-slate-800 flex justify-between items-center">
              <div>
                <h1 className="text-xl font-black text-amber-500">1. All Refunds Executive Dashboard</h1>
                <p className="text-xs text-slate-400">Refunds Project Management & Key KPI Performance Summary</p>
              </div>
              <div className="text-right text-xs text-slate-400 font-mono">
                <span>Filter: Company ({filters.company}) | Month ({formatMonthLabel(filters.requestMonth)})</span>
                <div>Page 1 of 4</div>
              </div>
            </div>
            <KpiCards 
              kpis={kpis} 
              hasManualOverride={yearInputs.manualTotalCancellationCount !== null} 
              configs={customization.kpiConfigs}
              customization={customization}
              cancellationCard={cancellationCard}
            />
            <div className="grid grid-cols-2 gap-6">
              {customization.chartConfigs.map(chart => renderChartById(chart))}
            </div>
          </div>

          {/* PAGE 2: Customer Service Work */}
          <div id="pdf-page-cs-work" className={`p-8 rounded-2xl space-y-6 ${isLight ? 'bg-slate-100 text-slate-900 border border-slate-300' : 'bg-slate-950 text-white border border-slate-800'}`}>
            <div className="border-b pb-4 border-slate-800 flex justify-between items-center">
              <div>
                <h1 className="text-xl font-black text-cyan-400">2. Customer Service Work Report {activeYear}</h1>
                <p className="text-xs text-slate-400">Default Member Outreach, Reachability Rates & Retained Memberships</p>
              </div>
              <div className="text-right text-xs text-slate-400 font-mono">
                <span>Filter: Company ({filters.company}) | Month ({formatMonthLabel(filters.requestMonth)})</span>
                <div>Page 2 of 4</div>
              </div>
            </div>
            <CSWorkSection records={filteredRecords} onExpandChart={() => {}} isLight={isLight} />
          </div>

          {/* PAGE 3: Funds Section */}
          <div id="pdf-page-funds" className={`p-8 rounded-2xl space-y-6 ${isLight ? 'bg-slate-100 text-slate-900 border border-slate-300' : 'bg-slate-950 text-white border border-slate-800'}`}>
            <div className="border-b pb-4 border-slate-800 flex justify-between items-center">
              <div>
                <h1 className="text-xl font-black text-emerald-400">3. Monthly Funds &amp; Financing Matrix {activeYear}</h1>
                <p className="text-xs text-slate-400">Financed Funds vs Refund Amount Comparison per Partner Company</p>
              </div>
              <div className="text-right text-xs text-slate-400 font-mono">
                <span>Filter: Company ({filters.company}) | Month ({formatMonthLabel(filters.requestMonth)})</span>
                <div>Page 3 of 4</div>
              </div>
            </div>
            <FundsSection
              records={filteredRecords}
              manualInputs={manualInputs}
              selectedCompany={filters.company}
              onOpenManualInputs={() => {}}
              onExpandChart={() => {}}
              isLight={isLight}
            />
          </div>

          {/* PAGE 4: Finance Section */}
          <div id="pdf-page-finance" className={`p-8 rounded-2xl space-y-6 ${isLight ? 'bg-slate-100 text-slate-900 border border-slate-300' : 'bg-slate-950 text-white border border-slate-800'}`}>
            <div className="border-b pb-4 border-slate-800 flex justify-between items-center">
              <div>
                <h1 className="text-xl font-black text-amber-400">4. Finance & Cash Liabilities Overview {activeYear}</h1>
                <p className="text-xs text-slate-400">Cheque Pending Obligations, Cancelled Refunds & Audit Settlement Matrix</p>
              </div>
              <div className="text-right text-xs text-slate-400 font-mono">
                <span>Filter: Company ({filters.company}) | Month ({formatMonthLabel(filters.requestMonth)})</span>
                <div>Page 4 of 4</div>
              </div>
            </div>
            <FinanceSection
              records={filteredRecords}
              manualInputs={manualInputs}
              selectedCompany={filters.company}
              isLight={isLight}
            />
          </div>
        </div>

      {/* Floating Active Export Progress Toast */}
      {exportStatus.isExporting && (
        <div className="fixed bottom-6 right-6 z-[99999] max-w-sm px-4 py-3 bg-slate-900/95 border border-indigo-500/70 text-white rounded-2xl shadow-2xl backdrop-blur-md flex items-center gap-3.5 animate-bounce">
          {exportStatus.isDone ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
          ) : (
            <Loader2 className="w-5 h-5 text-indigo-400 animate-spin flex-shrink-0" />
          )}
          <div className="text-left">
            <p className="text-xs font-bold text-slate-100">{exportStatus.title}</p>
            <p className="text-[11px] text-slate-400">{exportStatus.subtitle}</p>
          </div>
        </div>
      )}

    </div>
  );
}
