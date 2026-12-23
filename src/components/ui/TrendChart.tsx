import React from 'react';
import { fmtMoney, getActiveCurrency } from '../../lib/api';

export interface TrendPoint {
  label: string;
  ym: string;
  disbursed: number;
  collected: number;
  disbursed_budget: number;
  collected_budget: number;
}

export function TrendChart({
  data,
  currencySymbol,
}: {
  data: TrendPoint[];
  currencySymbol?: string;
}) {
  const symbol = currencySymbol ?? getActiveCurrency().symbol;
  if (!data || data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        No trend data available yet.
      </div>
    );
  }

  const maxVal = Math.max(
    10000,
    ...data.flatMap((d) => [d.disbursed, d.collected, d.disbursed_budget, d.collected_budget])
  );
  const w = 680;
  const h = 220;
  const padL = 72;
  const padR = 16;
  const padT = 18;
  const padB = 32;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const groupW = plotW / data.length;
  const barW = Math.min(22, groupW * 0.28);

  const yPos = (val: number) => padT + plotH - (val / maxVal) * plotH;

  const disbBudgetPts = data
    .map((d, i) => `${padL + i * groupW + groupW * 0.5},${yPos(d.disbursed_budget)}`)
    .join(' ');
  const collBudgetPts = data
    .map((d, i) => `${padL + i * groupW + groupW * 0.5},${yPos(d.collected_budget)}`)
    .join(' ');

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          6-Month Disbursements vs Collections (with Budget Targets)
        </span>
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 dark:bg-blue-500 inline-block" /> Disbursed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-500 inline-block" /> Collected
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-amber-500 inline-block" /> Disb. Budget
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-cyan-500 inline-block" /> Coll. Budget
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 overflow-visible">
        {ticks.map((t) => {
          const val = maxVal * t;
          const y = yPos(val);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-500 dark:fill-slate-400"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {fmtMoney(val, symbol).replace(/\.00$/, '')}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const cx = padL + i * groupW + groupW / 2;
          const x1 = cx - barW - 2;
          const x2 = cx + 2;
          const y1 = yPos(d.disbursed);
          const y2 = yPos(d.collected);
          return (
            <g key={d.ym}>
              <rect
                x={x1}
                y={y1}
                width={barW}
                height={Math.max(1, padT + plotH - y1)}
                className="fill-blue-600 dark:fill-blue-500"
                rx="2"
              >
                <title>{`${d.label} Disbursed: ${fmtMoney(d.disbursed, symbol)}`}</title>
              </rect>
              <rect
                x={x2}
                y={y2}
                width={barW}
                height={Math.max(1, padT + plotH - y2)}
                className="fill-emerald-600 dark:fill-emerald-500"
                rx="2"
              >
                <title>{`${d.label} Collected: ${fmtMoney(d.collected, symbol)}`}</title>
              </rect>
              <text
                x={cx}
                y={h - 10}
                textAnchor="middle"
                className="fill-slate-600 dark:fill-slate-400"
                fontSize="11"
              >
                {d.label}
              </text>
            </g>
          );
        })}

        {data.some((d) => d.disbursed_budget > 0) && (
          <polyline
            fill="none"
            stroke="#F59E0B"
            strokeWidth="2"
            strokeDasharray="4 3"
            points={disbBudgetPts}
          />
        )}
        {data.some((d) => d.collected_budget > 0) && (
          <polyline
            fill="none"
            stroke="#06B6D4"
            strokeWidth="2"
            points={collBudgetPts}
          />
        )}
      </svg>
    </div>
  );
}
