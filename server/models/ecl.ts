import { store, todayIso } from '../store.js';
import { roundCents } from '../money.js';
import { outstandingBalance } from './loans.js';

export interface ECLScenario {
  name: string;
  weight_pct: number;
  pd_multiplier: number;
}

export interface IFRS9ECLPolicy {
  stage_2_days_past_due: number;
  stage_3_days_past_due: number;
  stage_1_pd_12m: number | null;
  stage_2_pd_lifetime: number | null;
  lgd: number | null;
  scenarios: ECLScenario[];
}

const POLICY_KEY = 'ifrs9_ecl_policy';

export const DEFAULT_ECL_POLICY: IFRS9ECLPolicy = {
  stage_2_days_past_due: 30,
  stage_3_days_past_due: 90,
  stage_1_pd_12m: null,
  stage_2_pd_lifetime: null,
  lgd: null,
  scenarios: [
    { name: 'Base', weight_pct: 100, pd_multiplier: 1 },
    { name: 'Upside', weight_pct: 0, pd_multiplier: 0.8 },
    { name: 'Downside', weight_pct: 0, pd_multiplier: 1.2 },
  ],
};

export function getECLPolicy(): IFRS9ECLPolicy {
  const saved = store.accounting_settings[POLICY_KEY];
  if (!saved) return structuredClone(DEFAULT_ECL_POLICY);
  try {
    const policy = JSON.parse(saved) as Partial<IFRS9ECLPolicy>;
    return {
      ...DEFAULT_ECL_POLICY,
      ...policy,
      scenarios: Array.isArray(policy.scenarios) ? policy.scenarios : structuredClone(DEFAULT_ECL_POLICY.scenarios),
    };
  } catch {
    return structuredClone(DEFAULT_ECL_POLICY);
  }
}

export function saveECLPolicy(input: Partial<IFRS9ECLPolicy>): IFRS9ECLPolicy {
  const current = getECLPolicy();
  const policy: IFRS9ECLPolicy = {
    stage_2_days_past_due: Number(input.stage_2_days_past_due ?? current.stage_2_days_past_due),
    stage_3_days_past_due: Number(input.stage_3_days_past_due ?? current.stage_3_days_past_due),
    stage_1_pd_12m: input.stage_1_pd_12m === null || input.stage_1_pd_12m === undefined || input.stage_1_pd_12m === '' as any
      ? null : Number(input.stage_1_pd_12m),
    stage_2_pd_lifetime: input.stage_2_pd_lifetime === null || input.stage_2_pd_lifetime === undefined || input.stage_2_pd_lifetime === '' as any
      ? null : Number(input.stage_2_pd_lifetime),
    lgd: input.lgd === null || input.lgd === undefined || input.lgd === '' as any ? null : Number(input.lgd),
    scenarios: Array.isArray(input.scenarios) ? input.scenarios.map((scenario) => ({
      name: String(scenario.name || 'Scenario').trim().slice(0, 40),
      weight_pct: Number(scenario.weight_pct),
      pd_multiplier: Number(scenario.pd_multiplier),
    })) : current.scenarios,
  };
  if (!Number.isInteger(policy.stage_2_days_past_due) || policy.stage_2_days_past_due < 1 || policy.stage_2_days_past_due > 365) {
    throw new Error('Stage 2 days past due must be between 1 and 365.');
  }
  if (!Number.isInteger(policy.stage_3_days_past_due) || policy.stage_3_days_past_due <= policy.stage_2_days_past_due || policy.stage_3_days_past_due > 730) {
    throw new Error('Stage 3 days past due must be greater than the Stage 2 threshold and no more than 730.');
  }
  for (const [label, value] of [['Stage 1 12-month PD', policy.stage_1_pd_12m], ['Stage 2 lifetime PD', policy.stage_2_pd_lifetime], ['LGD', policy.lgd]] as const) {
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100)) throw new Error(`${label} must be between 0% and 100%.`);
  }
  if (policy.scenarios.length < 1 || policy.scenarios.length > 10) throw new Error('Configure between 1 and 10 forecast scenarios.');
  if (policy.scenarios.some((scenario) => !scenario.name || !Number.isFinite(scenario.weight_pct) || scenario.weight_pct < 0 || scenario.weight_pct > 100 || !Number.isFinite(scenario.pd_multiplier) || scenario.pd_multiplier < 0 || scenario.pd_multiplier > 10)) {
    throw new Error('Each scenario needs a name, a 0–100% weight, and a PD multiplier from 0 to 10.');
  }
  const totalWeight = policy.scenarios.reduce((total, scenario) => total + scenario.weight_pct, 0);
  if (Math.abs(totalWeight - 100) > 0.01) throw new Error('Forecast scenario weights must total 100%.');
  store.accounting_settings[POLICY_KEY] = JSON.stringify(policy);
  return policy;
}

function daysBetween(dateFrom: string, dateTo: string) {
  return Math.max(0, Math.floor((Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86400000));
}

export function ifrs9ECL(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const policy = getECLPolicy();
  const configured = policy.stage_1_pd_12m !== null && policy.stage_2_pd_lifetime !== null && policy.lgd !== null;
  const scenarioWeight = policy.scenarios.reduce((sum, scenario) => sum + scenario.weight_pct, 0);
  const scenarioWeightedPD = (pd: number) => policy.scenarios.reduce(
    (sum, scenario) => sum + Math.min(1, pd * scenario.pd_multiplier / 100) * (scenario.weight_pct / scenarioWeight), 0
  );
  const loans = store.loans.filter((loan) => loan.status === 'Active' && Boolean(loan.disbursement_date));
  const rows = loans.map((loan) => {
    const schedule = store.repayment_schedule.filter((row) => row.loan_id === loan.id);
    const pastDue = schedule.filter((row) => row.due_date < asOf && row.status !== 'Paid' &&
      (row.principal_due - row.principal_paid + row.interest_due - row.interest_paid + row.penalty_charged - row.penalty_paid) > 0);
    const daysPastDue = pastDue.reduce((max, row) => Math.max(max, daysBetween(row.due_date, asOf)), 0);
    const stage = daysPastDue >= policy.stage_3_days_past_due ? 3 : daysPastDue >= policy.stage_2_days_past_due ? 2 : 1;
    const exposure = outstandingBalance(loan.id).principal;
    const pdPct = stage === 1 ? policy.stage_1_pd_12m : stage === 2 ? policy.stage_2_pd_lifetime : 100;
    const weightedPd = configured && scenarioWeight > 0 && pdPct !== null ? scenarioWeightedPD(pdPct) : null;
    const ecl = weightedPd === null || policy.lgd === null ? null : roundCents(exposure * weightedPd * (policy.lgd / 100));
    const client = store.clients.find((row) => row.id === loan.client_id);
    return {
      loan_id: loan.id,
      loan_no: loan.loan_no,
      client: client ? `${client.first_name} ${client.last_name}` : '',
      location: client?.location || '',
      stage,
      days_past_due: daysPastDue,
      exposure,
      pd_pct: pdPct,
      weighted_pd_pct: weightedPd === null ? null : weightedPd * 100,
      lgd_pct: policy.lgd,
      ecl,
    };
  }).filter((row) => row.exposure > 0)
    .sort((a, b) => b.days_past_due - a.days_past_due || a.loan_no.localeCompare(b.loan_no));

  return {
    as_of: asOf,
    policy,
    configured,
    rows,
    total_exposure: roundCents(rows.reduce((sum, row) => sum + row.exposure, 0)),
    total_ecl: configured ? roundCents(rows.reduce((sum, row) => sum + (row.ecl || 0), 0)) : null,
    stage_totals: [1, 2, 3].map((stage) => {
      const stageRows = rows.filter((row) => row.stage === stage);
      return {
        stage,
        loan_count: stageRows.length,
        exposure: roundCents(stageRows.reduce((sum, row) => sum + row.exposure, 0)),
        ecl: configured ? roundCents(stageRows.reduce((sum, row) => sum + (row.ecl || 0), 0)) : null,
      };
    }),
    calculation_note: 'Draft estimate: EAD × probability-weighted PD × LGD. Stage allocation uses days-past-due backstops. Discounting and a comparative significant-increase-in-credit-risk assessment are not included.',
  };
}
