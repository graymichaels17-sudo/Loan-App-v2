import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Landmark,
  RefreshCw,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Wallet,
  ShieldCheck,
  Settings,
  LogOut,
  KeyRound,
  PiggyBank,
  Building2,
  Vault,
  Shield,
  History,
  Search,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Plus,
  Bell,
  MessageCircle,
  ClipboardList,
} from 'lucide-react';
import { apiFetch, canPerm, NavIntent, PermissionMatrix, setActiveCurrency, setAuthToken, setUnauthorizedHandler, User } from './lib/api';
import { Modal, ToastBanner } from './components/ui/Common';
import { AccountSecurityModal, LoginView } from './components/LoginView';
import { DashboardView } from './views/DashboardView';
import { ClientsView } from './views/ClientsView';
import { LoansView } from './views/LoansView';
import { RolloversView } from './views/RolloversView';
import { BadDebtsView } from './views/BadDebtsView';
import { ReportsView } from './views/ReportsView';
import { AccountingView } from './views/AccountingView';
import { PayrollView } from './views/PayrollView';
import { UsersView } from './views/UsersView';
import { SettingsView } from './views/SettingsView';
import { SavingsView } from './views/SavingsView';
import { FixedAssetsView } from './views/FixedAssetsView';
import { TreasuryView } from './views/TreasuryView';
import { CollateralView } from './views/CollateralView';
import { AuditView } from './views/AuditView';
import { CollectionsView } from './views/CollectionsView';
import { BorrowerPortalView } from './views/BorrowerPortalView';
import { CommunicationsView } from './views/CommunicationsView';
import { ApplicationsView } from './views/ApplicationsView';
import { ComplianceView } from './views/ComplianceView';
import { LoanApplicationView } from './views/LoanApplicationView';

type NavGroup =
  | 'Overview'
  | 'Lending & Credit'
  | 'Treasury & Deposits'
  | 'Finance & People'
  | 'Governance';

interface NavItem {
  id: string;
  label: string;
  group: NavGroup;
  icon: React.ComponentType<{ className?: string }>;
  modulePerm?: string;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Executive Dashboard', group: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', group: 'Lending & Credit', icon: Users, modulePerm: 'Clients' },
  { id: 'loans', label: 'Loans & Schedule', group: 'Lending & Credit', icon: Landmark, modulePerm: 'Loans' },
  { id: 'collections', label: 'Collections Cockpit', group: 'Lending & Credit', icon: AlertTriangle, modulePerm: 'Loans' },
  { id: 'communications', label: 'Communications', group: 'Lending & Credit', icon: MessageCircle, modulePerm: 'Loans' },
  { id: 'applications', label: 'Loan Applications', group: 'Lending & Credit', icon: ClipboardList, modulePerm: 'Loans' },
  { id: 'collateral', label: 'Collateral & LTV', group: 'Lending & Credit', icon: Shield, modulePerm: 'Collateral' },
  { id: 'rollovers', label: 'Rollovers', group: 'Lending & Credit', icon: RefreshCw, modulePerm: 'Rollovers' },
  { id: 'bad_debts', label: 'Bad Debts', group: 'Lending & Credit', icon: AlertTriangle, modulePerm: 'Bad Debts' },
  { id: 'savings', label: 'Savings & Deposits', group: 'Treasury & Deposits', icon: PiggyBank, modulePerm: 'Savings' },
  { id: 'treasury', label: 'Treasury & Recon', group: 'Treasury & Deposits', icon: Vault, modulePerm: 'Treasury' },
  { id: 'assets', label: 'Fixed Assets', group: 'Finance & People', icon: Building2, modulePerm: 'Fixed Assets' },
  { id: 'accounting', label: 'Accounting & GL', group: 'Finance & People', icon: BookOpen, modulePerm: 'Accounting' },
  { id: 'reports', label: 'Portfolio Reports', group: 'Finance & People', icon: BarChart3, modulePerm: 'Reports' },
  { id: 'payroll', label: 'Payroll & Leave', group: 'Finance & People', icon: Wallet, modulePerm: 'Payroll' },
  { id: 'audit', label: 'Audit Trail', group: 'Governance', icon: History, modulePerm: 'Audit' },
  { id: 'compliance', label: 'Compliance & Approvals', group: 'Governance', icon: ShieldCheck, modulePerm: 'Audit' },
  { id: 'users', label: 'Users & Access', group: 'Governance', icon: ShieldCheck, adminOnly: true },
  { id: 'settings', label: 'Institution Settings', group: 'Governance', icon: Settings, adminOnly: true },
];

function BrandMark() {
  return (
    <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1">
        <path d="M3 20h18M5 20V11m4 9V7m5 13V12m5 8V4" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function getHashPage(): string {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#/, '').trim();
  return NAV_ITEMS.some((n) => n.id === raw) ? raw : 'dashboard';
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [perms, setPerms] = useState<PermissionMatrix>({});
  const [usingDefaultPassword, setUsingDefaultPassword] = useState(false);
  const [activeSessionsCount, setActiveSessionsCount] = useState(1);
  const [company, setCompany] = useState<Record<string, string>>({});
  const [booting, setBooting] = useState(true);
  const [lockNotice, setLockNotice] = useState('');
  const lastActivityRef = useRef<number>(Date.now());
  const [activePage, setActivePage] = useState<string>(getHashPage);
  const [navIntent, setNavIntent] = useState<NavIntent | null>(null);
  const [securityModal, setSecurityModal] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const quickCreateRef = useRef<HTMLDivElement>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<Array<{
    id: string;
    severity: 'critical' | 'warning' | 'info';
    title: string;
    detail: string;
    page: string;
    tab?: string;
  }>>([]);

  useEffect(() => {
    if (!user) return;
    const loadNotifications = () => {
      apiFetch<{ items: typeof notifications }>('/api/notifications')
        .then((res) => setNotifications(res.items || []))
        .catch(() => setNotifications([]));
    };
    loadNotifications();
    const timer = window.setInterval(loadNotifications, 60_000);
    return () => window.clearInterval(timer);
  }, [user]);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('mf_theme') : null;
    return saved === 'dark' ? 'dark' : 'light';
  });
  const portalMode = typeof window !== 'undefined' &&
    (window.location.hash.toLowerCase() === '#portal' || window.location.pathname.toLowerCase() === '/portal');
  const applicationMode = typeof window !== 'undefined' &&
    (window.location.hash.toLowerCase() === '#apply' || window.location.pathname.toLowerCase() === '/apply');

  // Global Command Search (Ctrl+K)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCursor, setSearchCursor] = useState(0);
  const [searchResults, setSearchResults] = useState<
    Array<{ type: string; id: number; title: string; subtitle: string; nav: string }>
  >([]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('mf_theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  const showToast = (type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((cur) => (cur?.message === message ? null : cur));
    }, 4500);
  };

  const loadCompany = async () => {
    try {
      const c = await apiFetch<Record<string, string>>('/api/company');
      setCompany(c);
      setActiveCurrency(c.base_currency_code, c.currency_symbol);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadCompany();
    if (typeof window !== 'undefined' &&
      (window.location.hash.toLowerCase() === '#portal' ||
       window.location.pathname.toLowerCase() === '/portal' ||
       window.location.hash.toLowerCase() === '#apply' ||
       window.location.pathname.toLowerCase() === '/apply')) {
      setBooting(false);
      return;
    }
    apiFetch<{
      user: User;
      permissions: PermissionMatrix;
      using_default_password?: boolean;
      active_sessions_count?: number;
    }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setPerms(res.permissions);
        setUsingDefaultPassword(Boolean(res.using_default_password));
        setActiveSessionsCount(res.active_sessions_count || 1);
      })
      .catch(() => {
        setAuthToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  // Sync URL hash for back/forward navigation
  useEffect(() => {
    const onHash = () => {
      const next = getHashPage();
      setActivePage(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Close Quick Create dropdown when clicking outside
  useEffect(() => {
    if (!quickCreateOpen) return;
    const onDown = (e: MouseEvent) => {
      if (quickCreateRef.current && !quickCreateRef.current.contains(e.target as Node)) {
        setQuickCreateOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [quickCreateOpen]);

  const visibleNav = useMemo(() => {
    if (!user) return [];
    return NAV_ITEMS.filter((item) => {
      if (item.adminOnly && user.role !== 'admin') return false;
      if (item.modulePerm && !canPerm(perms, user.role, item.modulePerm, 'view')) return false;
      return true;
    });
  }, [user, perms]);

  // Ensure activePage is permitted when user/perms resolve
  useEffect(() => {
    if (!user || visibleNav.length === 0) return;
    if (!visibleNav.some((n) => n.id === activePage)) {
      const fallback = visibleNav[0].id;
      setActivePage(fallback);
      if (typeof window !== 'undefined') window.location.hash = `#${fallback}`;
    }
  }, [user, visibleNav, activePage]);

  const navigateTo = (target: string | NavIntent) => {
    const intent: NavIntent | null =
      typeof target === 'string'
        ? null
        : { ...target, nonce: Date.now() };
    const page = typeof target === 'string' ? target : target.page;
    setActivePage(page);
    setNavIntent(intent);
    setMobileNavOpen(false);
    setQuickCreateOpen(false);
    if (typeof window !== 'undefined' && window.location.hash !== `#${page}`) {
      window.location.hash = `#${page}`;
    }
  };

  // Global shortcuts: Ctrl/Cmd+K for command palette, Alt+1..9 for navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchQuery('');
        setSearchCursor(0);
        setSearchOpen((o) => !o);
        return;
      }
      if (e.altKey && e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        if (visibleNav[idx]) {
          e.preventDefault();
          navigateTo(visibleNav[idx].id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleNav]);

  useEffect(() => {
    if (!searchOpen || !user) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearchCursor(0);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<{ items: typeof searchResults }>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          setSearchResults(res.items || []);
          setSearchCursor(0);
        })
        .catch(() => setSearchResults([]));
    }, 140);
    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen, user]);

  const quickActions = useMemo(() => {
    if (!user) return [];
    const actions: Array<{
      id: string;
      label: string;
      subtitle: string;
      badge: string;
      run: () => void;
    }> = [];
    if (canPerm(perms, user.role, 'Clients', 'edit')) {
      actions.push({
        id: 'act-new-client',
        label: 'New Client Registration',
        subtitle: 'Open client KYC form',
        badge: 'Action',
        run: () => navigateTo({ page: 'clients', action: 'new' }),
      });
    }
    if (canPerm(perms, user.role, 'Loans', 'edit')) {
      actions.push({
        id: 'act-new-loan',
        label: 'New Loan Application',
        subtitle: 'Originate & quote a loan facility',
        badge: 'Action',
        run: () => navigateTo({ page: 'loans', tab: 'new' }),
      });
      actions.push({
        id: 'act-repayment',
        label: 'Record Loan Repayment',
        subtitle: 'Post installment collection & receipt',
        badge: 'Action',
        run: () => navigateTo({ page: 'loans', tab: 'repayment' }),
      });
    }
    if (canPerm(perms, user.role, 'Accounting', 'edit')) {
      actions.push({
        id: 'act-journal',
        label: 'Post Journal Entry',
        subtitle: 'Create a double-entry general ledger voucher',
        badge: 'Action',
        run: () => navigateTo({ page: 'accounting', tab: 'journal' }),
      });
    }
    if (canPerm(perms, user.role, 'Savings', 'edit')) {
      actions.push({
        id: 'act-savings',
        label: 'Savings Deposit / Withdrawal',
        subtitle: 'Open member deposit desk',
        badge: 'Action',
        run: () => navigateTo({ page: 'savings' }),
      });
    }
    return actions;
  }, [user, perms]);

  const commandItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const recordItems = searchResults.map((item) => ({
      key: `rec-${item.type}-${item.id}`,
      badge: item.type,
      title: item.title,
      subtitle: item.subtitle,
      run: () => {
        if (item.type === 'Loan') {
          navigateTo({ page: 'loans', tab: 'statement', entityId: item.id });
        } else if (item.type === 'Client') {
          navigateTo({ page: 'clients', entityId: item.id });
        } else {
          navigateTo({ page: item.nav, entityId: item.id });
        }
      },
    }));

    const navMatches = visibleNav
      .filter((n) => !q || `${n.label} ${n.group}`.toLowerCase().includes(q))
      .slice(0, q ? 4 : 6)
      .map((n) => ({
        key: `nav-${n.id}`,
        badge: 'Module',
        title: n.label,
        subtitle: n.group,
        run: () => navigateTo(n.id),
      }));

    const actionMatches = quickActions
      .filter((a) => !q || `${a.label} ${a.subtitle}`.toLowerCase().includes(q))
      .map((a) => ({
        key: a.id,
        badge: a.badge,
        title: a.label,
        subtitle: a.subtitle,
        run: a.run,
      }));

    if (!q) {
      return [
        ...actionMatches,
        ...navMatches,
        {
          key: 'util-theme',
          badge: 'Utility',
          title: theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
          subtitle: 'Toggle institutional display theme',
          run: () => toggleTheme(),
        },
        {
          key: 'util-sec',
          badge: 'Security',
          title: 'Account Security & Active Sessions',
          subtitle: `${activeSessionsCount} active session(s)`,
          run: () => setSecurityModal(true),
        },
      ];
    }
    return [...recordItems, ...actionMatches, ...navMatches];
  }, [searchQuery, searchResults, visibleNav, quickActions, theme, activeSessionsCount]);

  const handleLogout = async (noticeMsg = '') => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setPerms({});
    setUsingDefaultPassword(false);
    setLockNotice(noticeMsg);
    setActivePage('dashboard');
    if (typeof window !== 'undefined') window.location.hash = '#dashboard';
  };

  useEffect(() => {
    if (!user) {
      setUnauthorizedHandler(null);
      return;
    }
    const IDLE_LOCK_MS = 2 * 60 * 1000;
    lastActivityRef.current = Date.now();
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    let lastPing = Date.now();
    const checkIdle = () => {
      const now = Date.now();
      const idleFor = now - lastActivityRef.current;
      if (idleFor >= IDLE_LOCK_MS) {
        void handleLogout('Session locked due to inactivity. Please sign in to continue.');
        return;
      }
      if (idleFor < 60000 && now - lastPing >= 45000) {
        lastPing = now;
        apiFetch('/api/auth/me').catch(() => {});
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };
    setUnauthorizedHandler((msg) => {
      setAuthToken(null);
      setUser(null);
      setPerms({});
      setUsingDefaultPassword(false);
      setLockNotice(msg || 'Session locked due to inactivity. Please sign in to continue.');
      setActivePage('dashboard');
      if (typeof window !== 'undefined') window.location.hash = '#dashboard';
    });
    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'pointerdown',
      'keydown',
      'input',
      'wheel',
      'scroll',
      'touchstart',
    ];
    events.forEach((ev) => window.addEventListener(ev, markActive, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(checkIdle, 15000);
    return () => {
      setUnauthorizedHandler(null);
      events.forEach((ev) => window.removeEventListener(ev, markActive, { capture: true }));
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, [user]);

  if (portalMode) {
    return <BorrowerPortalView theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (applicationMode) {
    return <LoanApplicationView theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-slate-500 dark:text-slate-400 text-sm">
        Loading Microfinance Manager...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        companyName={company.company_name || 'Microfinance Manager'}
        theme={theme}
        initialNotice={lockNotice}
        onToggleTheme={toggleTheme}
        onSuccess={(u, p, meta) => {
          setLockNotice('');
          setUser(u);
          setPerms(p);
          setUsingDefaultPassword(Boolean(meta?.using_default_password));
          setActiveSessionsCount(meta?.active_sessions_count || 1);
          navigateTo('dashboard');
        }}
      />
    );
  }

  const groups: NavGroup[] = [
    'Overview',
    'Lending & Credit',
    'Treasury & Deposits',
    'Finance & People',
    'Governance',
  ];

  const activeNav = NAV_ITEMS.find((n) => n.id === activePage) || NAV_ITEMS[0];

  const toggleGroup = (grp: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [grp]: !prev[grp] }));
  };

  return (
    <div className="h-screen overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex print:h-auto print:overflow-visible print:block print:bg-white">
      {/* Desktop Left Sidebar */}
      <aside
        className={`hidden md:flex flex-col shrink-0 h-full overflow-y-auto bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-all duration-200 no-print ${
          collapsed ? 'w-[68px]' : 'w-72'
        }`}
      >
        <div className="h-14 px-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <BrandMark />
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                {company.company_name || 'Microfinance Manager'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {company.trading_name || 'Financial Suite'}
              </div>
            </div>
          )}
        </div>

        <nav className="flex-1 p-2.5 space-y-3 overflow-y-auto">
          {groups.map((grp) => {
            const items = visibleNav.filter((n) => n.group === grp);
            if (items.length === 0) return null;
            const isGroupCollapsed = Boolean(collapsedGroups[grp]) && !collapsed;
            return (
              <div key={grp}>
                {!collapsed && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(grp)}
                    className="w-full flex items-center justify-between px-2.5 mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  >
                    <span>{grp}</span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}
                {!isGroupCollapsed && (
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          title={collapsed ? item.label : undefined}
                          onClick={() => navigateTo(item.id)}
                          className={`w-full flex items-center ${
                            collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                          } py-2 text-[13px] font-medium rounded-lg transition-colors ${
                            active
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
          {!collapsed ? (
            <div className="space-y-2">
              <div className="px-1.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{user.full_name}</div>
                <div className="text-[11px] text-blue-600 dark:text-blue-400 uppercase font-semibold">
                  {user.role.replace('_', ' ')}
                </div>
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setSecurityModal(true)}
                  className="relative flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  <KeyRound className="w-3.5 h-3.5" /> Security
                  {usingDefaultPassword && (
                    <span
                      title="Default password in use — update in Security"
                      className="w-2 h-2 rounded-sm bg-amber-500 ml-0.5"
                    />
                  )}
                </button>
                <button
                  onClick={() => handleLogout()}
                  className="flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60"
                >
                  <LogOut className="w-3.5 h-3.5" /> Out
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <button
                onClick={() => setSecurityModal(true)}
                title="Account Security & Sessions"
                className="relative p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <KeyRound className="w-4 h-4" />
                {usingDefaultPassword && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-sm bg-amber-500" />
                )}
              </button>
              <button
                onClick={() => handleLogout()}
                title="Sign Out"
                className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 z-10">
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandMark />
                <span className="font-display font-bold text-sm text-slate-900 dark:text-white truncate">
                  {company.company_name || 'Microfinance Manager'}
                </span>
              </div>
              <button onClick={() => setMobileNavOpen(false)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
              {groups.map((grp) => {
                const items = visibleNav.filter((n) => n.group === grp);
                if (!items.length) return null;
                return (
                  <div key={grp}>
                    <div className="px-2 mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {grp}
                    </div>
                    {items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          onClick={() => navigateTo(item.id)}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg ${
                            activePage === item.id
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <Icon className="w-4 h-4" /> {item.label}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col print:block print:h-auto print:overflow-visible">
        {/* 3-Zone Top Contextual Bar */}
        <header className="h-14 shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 md:px-6 flex items-center justify-between gap-4 no-print">
          {/* Left: Collapse + Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden md:inline-flex p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
            <div className="flex items-center gap-1.5 text-xs truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">{activeNav.group}</span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">{activeNav.label}</span>
            </div>
          </div>

          {/* Center: Global Command Search */}
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSearchCursor(0);
              setSearchOpen(true);
            }}
            className="flex items-center justify-between gap-3 w-full max-w-xs sm:max-w-sm px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 hover:border-blue-500 transition-colors"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Search records or jump to actions...</span>
            </span>
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-500 dark:text-slate-400 shrink-0">
              Ctrl+K
            </kbd>
          </button>

          {/* Right: Reporting Currency + Notifications + Quick Create + Theme Switch */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo({ page: 'accounting', tab: 'settings' })}
              title="Reporting currency (configured in Accounting Settings)"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <span className="text-blue-600 dark:text-blue-400">{(company.base_currency_code || 'USD').toUpperCase()}</span>
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                title="Operational notifications"
                className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <Bell className="w-4 h-4" />
                {notifications.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center">
                    {notifications.length}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="text-sm font-bold text-slate-900 dark:text-white">Operational priorities</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Updated automatically</div>
                  </div>
                  {notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No urgent operational items.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {notifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setNotificationsOpen(false);
                            navigateTo(item.tab ? { page: item.page, tab: item.tab } : item.page);
                          }}
                          className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <div className="flex items-start gap-2.5">
                            <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                              item.severity === 'critical'
                                ? 'bg-rose-500'
                                : item.severity === 'warning'
                                  ? 'bg-amber-500'
                                  : 'bg-blue-500'
                            }`} />
                            <div>
                              <div className="text-xs font-semibold text-slate-900 dark:text-white">{item.title}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{item.detail}</div>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {quickActions.length > 0 && (
              <div className="relative" ref={quickCreateRef}>
                <button
                  type="button"
                  onClick={() => setQuickCreateOpen((o) => !o)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Quick Create</span>
                </button>
                {quickCreateOpen && (
                  <div className="absolute right-0 mt-1.5 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl py-1.5 z-50">
                    <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Operational Shortcuts
                    </div>
                    {quickActions.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={act.run}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">{act.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{act.subtitle}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-600" />
              )}
              <span className="hidden lg:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 min-w-0 min-h-0 p-4 md:p-6 overflow-y-auto overflow-x-auto print:block print:h-auto print:p-0 print:overflow-visible">
          {activePage === 'dashboard' && (
            <DashboardView company={company} onToast={showToast} onNavigate={navigateTo} />
          )}
          {activePage === 'clients' && (
            <ClientsView user={user} perms={perms} onToast={showToast} navIntent={navIntent} />
          )}
          {activePage === 'loans' && (
            <LoansView user={user} perms={perms} onToast={showToast} navIntent={navIntent} />
          )}
          {activePage === 'collections' && (
            <CollectionsView user={user} perms={perms} onToast={showToast} onNavigate={navigateTo} />
          )}
          {activePage === 'communications' && <CommunicationsView onToast={showToast} />}
          {activePage === 'applications' && <ApplicationsView onToast={showToast} />}
          {activePage === 'collateral' && <CollateralView user={user} perms={perms} onToast={showToast} />}
          {activePage === 'rollovers' && <RolloversView user={user} perms={perms} onToast={showToast} />}
          {activePage === 'bad_debts' && <BadDebtsView user={user} perms={perms} onToast={showToast} />}
          {activePage === 'savings' && <SavingsView user={user} perms={perms} onToast={showToast} />}
          {activePage === 'treasury' && <TreasuryView user={user} perms={perms} onToast={showToast} />}
          {activePage === 'assets' && <FixedAssetsView user={user} perms={perms} onToast={showToast} />}
          {activePage === 'reports' && <ReportsView onToast={showToast} />}
          {activePage === 'accounting' && (
            <AccountingView
              user={user}
              perms={perms}
              onToast={showToast}
              navIntent={navIntent}
              onCompanyUpdated={loadCompany}
            />
          )}
          {activePage === 'payroll' && <PayrollView company={company} onToast={showToast} />}
          {activePage === 'audit' && <AuditView onToast={showToast} />}
          {activePage === 'compliance' && <ComplianceView onToast={showToast} />}
          {activePage === 'users' && user.role === 'admin' && <UsersView onToast={showToast} />}
          {activePage === 'settings' && user.role === 'admin' && (
            <SettingsView onToast={showToast} onCompanyUpdated={loadCompany} />
          )}
        </main>
      </div>

      {/* Global Command Search Modal */}
      <Modal
        open={searchOpen}
        title="Institutional Command Palette"
        onClose={() => setSearchOpen(false)}
        widthClass="max-w-lg"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSearchCursor((c) => Math.min(c + 1, Math.max(0, commandItems.length - 1)));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSearchCursor((c) => Math.max(0, c - 1));
                } else if (e.key === 'Enter' && commandItems[searchCursor]) {
                  e.preventDefault();
                  setSearchOpen(false);
                  commandItems[searchCursor].run();
                } else if (e.key === 'Escape') {
                  setSearchOpen(false);
                }
              }}
              placeholder="Search clients, loans, savings, assets, or jump to an action..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          {commandItems.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              No matching records or modules found for "{searchQuery}".
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {commandItems.map((item, idx) => (
                <button
                  key={item.key}
                  onMouseEnter={() => setSearchCursor(idx)}
                  onClick={() => {
                    setSearchOpen(false);
                    item.run();
                  }}
                  className={`w-full flex items-center justify-between gap-3 py-2.5 px-2.5 text-left rounded-lg transition-colors ${
                    idx === searchCursor
                      ? 'bg-blue-50 dark:bg-slate-800'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-bold uppercase text-blue-600 dark:text-blue-400">
                        {item.badge}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{item.subtitle}</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
            <span>Use ↑ ↓ to select, Enter to open</span>
            <span>Esc to close</span>
          </div>
        </div>
      </Modal>

      <AccountSecurityModal
        open={securityModal}
        onClose={() => setSecurityModal(false)}
        onToast={showToast}
        usingDefaultPassword={usingDefaultPassword}
        onPasswordUpdated={() => setUsingDefaultPassword(false)}
        onSessionsChanged={(count) => setActiveSessionsCount(count)}
      />
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default App;
