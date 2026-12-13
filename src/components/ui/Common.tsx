import React, { useMemo, useRef, useState } from 'react';
import { Download, Printer, Search, X, ChevronUp, ChevronDown, Check, Upload } from 'lucide-react';
import { downloadCsv, evalMathInput, printPdfReport } from '../../lib/api';

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const styles =
    toast.type === 'error'
      ? 'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/90 dark:border-rose-800 dark:text-rose-100'
      : toast.type === 'success'
      ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/90 dark:border-emerald-800 dark:text-emerald-100'
      : 'bg-sky-50 border-sky-300 text-sky-900 dark:bg-sky-950/90 dark:border-sky-800 dark:text-sky-100';
  return (
    <div
      role="status"
      className={`fixed bottom-4 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-lg border shadow-lg max-w-md no-print ${styles}`}
    >
      <span className="text-sm font-medium">{toast.message}</span>
      <button onClick={onDismiss} className="opacity-70 hover:opacity-100 shrink-0">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  widthClass = 'max-w-2xl',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/65 backdrop-blur-[1px] p-4">
      <div
        className={`modal-max-height w-full min-w-0 ${widthClass} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col min-h-0 max-h-[90vh]`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 no-print">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1 text-slate-800 dark:text-slate-100">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel} widthClass="max-w-md">
      <p className="text-sm text-slate-600 dark:text-slate-300 mb-5 whitespace-pre-line">{message}</p>
      <div className="flex justify-end gap-2">
        <button
          onClick={onCancel}
          className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
        >
          Cancel
        </button>
        <button
          onClick={onConfirm}
          className={`px-4 py-2 text-sm font-semibold rounded-lg text-white whitespace-nowrap shrink-0 ${
            danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let dot = 'bg-slate-400';
  let text = 'text-slate-600 dark:text-slate-300';
  if (
    ['active', 'approved', 'paid', 'completed', 'balanced', 'recovered', 'reconciled', 'held'].includes(s)
  ) {
    dot = 'bg-emerald-500';
    text = 'text-emerald-700 dark:text-emerald-400';
  } else if (['pending', 'partiallypaid', 'processed', 'draft', 'frozen', 'unreconciled'].includes(s)) {
    dot = 'bg-amber-500';
    text = 'text-amber-700 dark:text-amber-400';
  } else if (
    [
      'declined',
      'rejected',
      'overdue',
      'writtenoff',
      'written off',
      'unpaid',
      'inactive',
      'terminated',
      'repossessed',
      'disposed',
    ].includes(s)
  ) {
    dot = 'bg-rose-500';
    text = 'text-rose-700 dark:text-rose-400';
  } else if (['closed', 'rolledover', 'posted', 'released', 'repaid', 'fullydepreciated'].includes(s)) {
    dot = 'bg-sky-500';
    text = 'text-sky-700 dark:text-sky-400';
  }
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${text}`}>
      <span className={`w-1.5 h-1.5 rounded-sm shrink-0 ${dot}`} />
      {status}
    </span>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 py-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800/70 animate-pulse"
        />
      ))}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl py-10 px-6 text-center">
      {Icon && (
        <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto mb-3">
          <Icon className="w-5 h-5" />
        </div>
      )}
      <div className="text-sm font-semibold text-slate-900 dark:text-white">{title}</div>
      {description && (
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">{description}</p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function MoneyInput({
  value,
  onChange,
  placeholder = '0.00',
  disabled = false,
  className = '',
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const evaluate = () => {
    if (!value) return;
    const res = evalMathInput(value);
    if (res !== null) {
      onChange(res.toFixed(2));
    }
  };
  return (
    <input
      type="text"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onBlur={evaluate}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          evaluate();
        }
      }}
      placeholder={placeholder}
      title="Supports quick math like 1250+375-40"
      className={`w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500 dark:focus:border-blue-500 disabled:opacity-50 ${className}`}
    />
  );
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Search or select...',
}: {
  options: Array<{ value: string | number; label: string; sub?: string }>;
  value: string | number | null | undefined;
  onChange: (val: string) => void;
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const selected = options.find((o) => String(o.value) === String(value));
  const filtered = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return options.slice(0, 60);
    const terms = q.split(/\s+/).filter(Boolean);
    return options
      .filter((o) => {
        const hay = normalizeSearchText(`${o.label} ${o.sub || ''}`);
        return terms.every((term) => hay.includes(term));
      })
      .slice(0, 60);
  }, [options, query]);

  return (
    <div className="relative">
      <div className="flex items-center bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg focus-within:border-blue-500 dark:focus-within:border-blue-500">
        <Search className="w-3.5 h-3.5 text-slate-400 ml-2.5 shrink-0" />
        <input
          type="text"
          value={open ? query : selected ? selected.label : query}
          placeholder={selected ? selected.label : placeholder}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          className="w-full px-2.5 py-2 text-sm bg-transparent text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none"
        />
        {selected && !open && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="mr-2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {open && (
        <div className="absolute left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white dark:bg-slate-900 border border-blue-500 rounded-lg shadow-xl z-50">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">No matches</div>
          ) : (
            filtered.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(String(opt.value));
                    setQuery('');
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between hover:bg-blue-50 dark:hover:bg-slate-800 ${
                  String(opt.value) === String(value)
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-800 dark:text-slate-100'
                }`}
              >
                <div>
                  <div className="font-medium">{opt.label}</div>
                  {opt.sub && <div className="text-xs text-slate-500 dark:text-slate-400">{opt.sub}</div>}
                </div>
                {String(opt.value) === String(value) && (
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export interface ColumnDef<T> {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  sortValue?: (row: T) => string | number;
  csvValue?: (row: T) => string | number | null | undefined;
  render?: (row: T) => React.ReactNode;
  className?: string;
}

function exportTitle(name?: string): string {
  return (name || 'Data Export')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function CsvImportMenu({
  templateName,
  templateHeaders,
  onImport,
  label = 'Bulk CSV',
}: {
  templateName: string;
  templateHeaders: string[];
  onImport: (event: React.ChangeEvent<HTMLInputElement>) => void;
  label?: string;
}) {
  const closeMenu = (element: HTMLElement) => element.closest('details')?.removeAttribute('open');
  return (
    <details className="relative">
      <summary className="flex list-none cursor-pointer items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-[#14263D] dark:text-[#CBD5E1] dark:hover:bg-[#1E3A5F]">
        <Upload className="h-3.5 w-3.5" /> {label} <ChevronDown className="h-3.5 w-3.5" />
      </summary>
      <div className="absolute right-0 z-30 mt-1 min-w-48 overflow-hidden rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-[#1E3552] dark:bg-[#0E1C2E]">
        <button type="button" onClick={(event) => {
          void downloadCsv(templateName, templateHeaders, [], { template: true });
          closeMenu(event.currentTarget);
        }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-[#CBD5E1] dark:hover:bg-[#14263D]">
          <Download className="h-3.5 w-3.5" /> Download template
        </button>
        <label className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-[#CBD5E1] dark:hover:bg-[#14263D]">
          <Upload className="h-3.5 w-3.5" /> Choose CSV file
          <input type="file" accept=".csv" onChange={(event) => {
            onImport(event);
            closeMenu(event.currentTarget);
          }} className="hidden" />
        </label>
      </div>
    </details>
  );
}

function exportNodeText(value: React.ReactNode): string {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(exportNodeText).join('');
  if (React.isValidElement(value)) return exportNodeText((value.props as { children?: React.ReactNode }).children);
  return '';
}

function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  searchPlaceholder,
  searchFilter,
  exportName,
  exportDetails,
  enablePrint = false,
  totalsRow,
  selectable = false,
  selectedKeys,
  onToggleSelect,
  onToggleAll,
  emptyText = 'No records found.',
  actionsHeader,
  renderActions,
  onRowClick,
}: {
  columns: ColumnDef<T>[];
  rows: T[];
  rowKey: (row: T, idx: number) => string | number;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  exportName?: string;
  exportDetails?: Array<[string, unknown]>;
  enablePrint?: boolean;
  totalsRow?: Record<string, React.ReactNode>;
  selectable?: boolean;
  selectedKeys?: Set<string | number>;
  onToggleSelect?: (key: string | number) => void;
  onToggleAll?: (keys: Array<string | number>) => void;
  emptyText?: string;
  actionsHeader?: string;
  renderActions?: (row: T) => React.ReactNode;
  onRowClick?: (row: T) => void;
}) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const tableRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = normalizeSearchText(search).trim();
    if (!q) return rows;
    if (searchFilter) return rows.filter((r) => searchFilter(r, q));
    const terms = q.split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      const recordValues = Object.values(row as Record<string, unknown>).filter(
        (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value)
      );
      const columnValues = columns.flatMap((column) => {
        const rawValue = (row as any)[column.key];
        const csvValue = column.csvValue?.(row);
        const renderedValue = column.render ? exportNodeText(column.render(row)) : '';
        return [rawValue, csvValue, renderedValue];
      });
      const hay = normalizeSearchText([...recordValues, ...columnValues].join(' '));
      return terms.every((term) => hay.includes(term));
    });
  }, [rows, search, searchFilter, columns]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return filtered;
    return [...filtered].sort((a, b) => {
      const va = col.sortValue ? col.sortValue(a) : (a as any)[col.key];
      const vb = col.sortValue ? col.sortValue(b) : (b as any)[col.key];
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortAsc ? va - vb : vb - va;
      }
      const sa = String(va ?? '');
      const sb = String(vb ?? '');
      return sortAsc ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
  }, [filtered, sortKey, sortAsc, columns]);

  const allKeys = sorted.map((r, i) => rowKey(r, i));
  const allChecked =
    selectable && allKeys.length > 0 && allKeys.every((k) => selectedKeys?.has(k));

  const handleExport = () => {
    const headers = columns.map((c) => c.label);
    const renderedRows = Array.from(tableRef.current?.querySelectorAll('tbody tr') || [])
      .filter((row) => !row.querySelector('td[colspan]'));
    const data = sorted.map((r, rowIndex) => {
      const visibleCells = Array.from(renderedRows[rowIndex]?.querySelectorAll('td:not(.no-print)') || []);
      return columns.map((c, colIndex) => c.csvValue
        ? c.csvValue(r)
        : visibleCells[colIndex]?.textContent?.trim() ?? (r as any)[c.key]);
    });
    if (totalsRow) data.push(columns.map((c) => exportNodeText(totalsRow[c.key])));
    const filename = (exportName || 'data_export').replace(/[^a-z0-9._-]+/gi, '_');
    void downloadCsv(`${filename}.csv`, headers, data, { details: exportDetails });
  };

  const handlePdfExport = async () => {
    const table = tableRef.current?.querySelector('table');
    const headers = Array.from(table?.querySelectorAll('thead th:not(.no-print)') || [])
      .map((cell) => cell.textContent?.trim() || '')
      .filter(Boolean);
    const bodyRows = Array.from(table?.querySelectorAll('tbody tr') || []).map((row) =>
      Array.from(row.querySelectorAll('td:not(.no-print)')).map((cell) => cell.textContent?.trim() || '')
    );
    const footerRows = Array.from(table?.querySelectorAll('tfoot tr') || []).map((row) =>
      Array.from(row.querySelectorAll('td:not(.no-print)')).map((cell) => cell.textContent?.trim() || '')
    );
    const title = exportTitle(exportName);
    await printPdfReport(title, headers, [...bodyRows, ...footerRows], { details: exportDetails });
  };

  return (
    <div ref={tableRef} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 no-print">
          {searchPlaceholder ? (
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{sorted.length} records</div>
          )}
          <div className="flex items-center gap-2">
            {searchPlaceholder && (
              <span className="text-xs text-slate-500 dark:text-slate-400 mr-1 tabular-nums">{sorted.length} rows</span>
            )}
            <button
              type="button"
              onClick={handleExport}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button
              type="button"
              onClick={handlePdfExport}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" /> PDF
            </button>
          </div>
        </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left border-collapse tabular-nums">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-xs uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
              {selectable && (
                <th className="px-3 py-2.5 w-8 no-print">
                  <input
                    type="checkbox"
                    checked={Boolean(allChecked)}
                    onChange={() => onToggleAll?.(allKeys)}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                </th>
              )}
              {columns.map((c) => (
                <th
                  key={c.key}
                  onClick={() => {
                    if (sortKey === c.key) setSortAsc(!sortAsc);
                    else {
                      setSortKey(c.key);
                      setSortAsc(true);
                    }
                  }}
                  className={`px-3 py-2.5 font-semibold cursor-pointer select-none whitespace-nowrap hover:text-slate-900 dark:hover:text-white ${
                    c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    {c.label}
                    {sortKey === c.key &&
                      (sortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                  </span>
                </th>
              ))}
              {renderActions && (
                <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap no-print">
                  {actionsHeader || 'Actions'}
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {sorted.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + (selectable ? 1 : 0) + (renderActions ? 1 : 0)}
                  className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                >
                  {emptyText}
                </td>
              </tr>
            ) : (
              sorted.map((row, idx) => {
                const k = rowKey(row, idx);
                return (
                  <tr
                    key={k}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={`${
                      idx % 2 === 1 ? 'bg-slate-50/70 dark:bg-slate-900/40' : 'bg-white dark:bg-slate-950/30'
                    } hover:bg-blue-50/60 dark:hover:bg-slate-800/70 transition-colors ${onRowClick ? 'cursor-pointer' : ''}`}
                  >
                    {selectable && (
                      <td className="px-3 py-2 no-print" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={Boolean(selectedKeys?.has(k))}
                          onChange={() => onToggleSelect?.(k)}
                          className="rounded border-slate-300 dark:border-slate-600"
                        />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        className={`px-3 py-2 whitespace-nowrap text-slate-800 dark:text-slate-100 ${
                          c.align === 'right'
                            ? 'text-right font-mono text-xs tabular-nums'
                            : c.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                        } ${c.className || ''}`}
                      >
                        {c.render ? c.render(row) : String((row as any)[c.key] ?? '')}
                      </td>
                    ))}
                    {renderActions && (
                      <td
                        className="px-3 py-2 text-right whitespace-nowrap no-print"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {renderActions(row)}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
          {totalsRow && (
            <tfoot>
              <tr className="bg-slate-100 dark:bg-slate-900 border-t-2 border-blue-500 font-bold text-slate-900 dark:text-white">
                {selectable && <td className="px-3 py-2 no-print" />}
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`px-3 py-2.5 whitespace-nowrap ${
                      c.align === 'right' ? 'text-right font-mono text-xs tabular-nums' : 'text-left'
                    }`}
                  >
                    {totalsRow[c.key] ?? ''}
                  </td>
                ))}
                {renderActions && <td className="no-print" />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

export function TabBar({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string; badge?: number }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800 mb-5 no-print">
      {tabs.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            className={`px-3.5 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              isActive
                ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {t.label}
            {t.badge !== undefined && t.badge > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold tabular-nums">
                {t.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const inputCls =
  'w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-500';

export const labelCls = 'block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1';
