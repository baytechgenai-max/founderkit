/**
 * Financials import: accounting exports (QuickBooks Online and Xero Profit and Loss and Balance Sheet, a
 * month-by-row CSV) to runway and MRR. Every expected figure is worked out by hand from the synthetic
 * fixtures in fixtures/financials (no real company's data); the sums are written out next to them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeFinancialsPlan, financialsPlan, parseAmount, readFinancials, readFinancialsCsv, readMonth, simulateRunway } from '../src/index';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'financials');
const fixture = (name: string) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') });
const blank = { runway: { cash: 0 }, metrics: { mrr: 0 } };

describe('parseAmount (money as accounting tools and spreadsheets write it)', () => {
  const v = (raw: string, decimal: '.' | ',' | null = null, delimiter: ',' | ';' | '\t' = ',') => {
    const r = parseAmount(raw, decimal, delimiter);
    return r && 'value' in r ? r.value : r;
  };
  it('reads thousands separators, currency signs and codes', () => {
    expect(v('"$1,234.56"'.slice(1, -1))).toBe(1234.56);
    expect(v('$45,000.00')).toBe(45000);
    expect(v('USD 1,234,567.89')).toBe(1234567.89);
    expect(v('1 234 567.50')).toBe(1234567.5);
    expect(v("1'234.50")).toBe(1234.5);
    expect(v('€ 12.50')).toBe(12.5);
    expect(v('1.234.567')).toBe(1234567);
  });
  it('reads negatives in parentheses, with a leading or trailing minus, before or after the sign', () => {
    expect(v('(1,234.56)')).toBe(-1234.56);
    expect(v('($1,234.56)')).toBe(-1234.56);
    expect(v('-$30,480.50')).toBe(-30480.5);
    expect(v('$-30,480.50')).toBe(-30480.5);
    expect(v('1,234.56-')).toBe(-1234.56);
    expect(v('\u22121,234.56')).toBe(-1234.56);
  });
  it('reads a decimal comma (German, French, Swiss formats)', () => {
    expect(v('1.234,56')).toBe(1234.56);
    expect(v('1 203 580,10')).toBe(1203580.1);
    expect(v('1\u00a0203\u202f580,10')).toBe(1203580.1);
    expect(v('12,5')).toBe(12.5);
    expect(v('98.070,40 €')).toBe(98070.4);
    // Told the decimal mark, "1.234" is a thousands group under a decimal comma and a decimal under a point.
    expect(v('1.234', ',')).toBe(1234);
    expect(v('1.234', ',', ';')).toBe(1234);
    expect(v('1.234', '.')).toBe(1.234);
  });
  it('refuses what reads two ways or is not an amount, instead of guessing', () => {
    expect(parseAmount('1.234', null)).toHaveProperty('error');
    expect(String((parseAmount('1.234', null) as { error: string }).error)).toMatch(/1\.234 or 1234/);
    expect(parseAmount('1,234', null, ';')).toHaveProperty('error');
    // In a comma file a comma group is thousands, as in the cap table import.
    expect(v('1,234')).toBe(1234);
    expect(parseAmount('12,34', '.')).toHaveProperty('error');
    expect(parseAmount('1,2,3', null)).toHaveProperty('error');
    expect(parseAmount('n/a', null)).toHaveProperty('error');
    expect(parseAmount('12%', null)).toHaveProperty('error');
    expect(parseAmount('', null)).toBeNull();
    expect(parseAmount('-', null)).toBeNull();
  });
});

describe('readMonth', () => {
  it('reads the month headings QuickBooks, Xero and spreadsheets use', () => {
    expect(readMonth('Dec 2026')).toBe('2026-12');
    expect(readMonth('December 2026')).toBe('2026-12');
    expect(readMonth('Dec-26')).toBe('2026-12');
    expect(readMonth('31 Dec 2026')).toBe('2026-12');
    expect(readMonth('Dec 31, 2026')).toBe('2026-12');
    expect(readMonth('2026-12')).toBe('2026-12');
    expect(readMonth('12/2026')).toBe('2026-12');
    expect(readMonth('12/31/2026')).toBe('2026-12');
    expect(readMonth('31/12/2026')).toBe('2026-12');
    expect(readMonth('1/2/2026')).toEqual({ ambiguous: '1/2/2026' });
    expect(readMonth('Total')).toBeNull();
    expect(readMonth('Q4 2026')).toBeNull();
  });
});

describe('QuickBooks Online exports', () => {
  it('reads a Profit and Loss by month: hand-computed totals, the Total column left out', () => {
    const f = readFinancialsCsv(fixture('qbo-profit-and-loss-by-month.csv').text, 'pl.csv');
    expect(f.errors).toEqual([]);
    expect(f.kind).toBe('profit-and-loss');
    expect(f.source).toBe('QuickBooks Online');
    expect(f.months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    // Dec: income 41,250 + 3,750; cost of goods 6,300 + 1,350; expenses 4,000 + 58,500 + 3,200 + 1,850.50 + 400.
    expect(f.months[2]).toEqual({ month: '2026-12', revenue: 45000, costOfSales: 7650, operatingExpenses: 67950.5, otherIncome: 120, netIncome: -30480.5, nonCash: 400 });
    expect(f.months[0]).toMatchObject({ revenue: 38000, costOfSales: 6940, operatingExpenses: 62320, netIncome: -31180 });
    expect(f.notImported.join('\n')).toMatch(/"Total" column/);
    expect(f.notImported.join('\n')).toMatch(/other income 120\.00/);
  });

  it('a Profit and Loss with its Balance Sheet sets cash, revenue and costs; burn and runway match the hand computation', () => {
    const imp = readFinancials([fixture('qbo-profit-and-loss-by-month.csv'), fixture('qbo-balance-sheet-by-month.csv')], { currentMonth: '2027-01' });
    expect(imp.errors).toEqual([]);
    expect(imp.ok).toBe(true);
    expect(imp.month).toBe('2026-12');
    // Checking 512,340.75 + savings 150,000.00.
    expect(imp.picked?.cash).toBe(662340.75);
    expect(imp.warnings.join('\n')).toMatch(/400\.00 of depreciation/);
    const plan = financialsPlan(imp, { runway: { cash: 100000, monthlyRevenue: 9000, monthlyPayroll: 40000, monthlyOpex: 5000, grossMarginPct: 80 }, metrics: { mrr: 9000 } });
    expect(plan.runway).toEqual({
      cash: 662340.75,
      monthlyRevenue: 45000,
      // (45,000 - 7,650) / 45,000 = 83%.
      grossMarginPct: 83,
      monthlyOpex: 67950.5,
      monthlyPayroll: 0,
    });
    expect(plan.metrics).toEqual({});
    const r = simulateRunway({ cash: 100000, ...plan.runway, startMonth: '2027-01' });
    // Burn = 67,950.50 + 7,650 - 45,000 = 30,600.50: costs minus revenue.
    expect(r.currentNetBurn).toBe(30600.5);
    // 662,340.75 / 30,600.50: 21 months (642,610.50), then 19,730.25 / 30,600.50 = 0.6448.
    expect(r.runwayMonths).toBe(21.64);
    expect(r.cashOutMonth).toBe(22);
    const lines = describeFinancialsPlan(imp, plan, 'USD');
    expect(lines[0]).toMatch(/QuickBooks Online Profit and Loss and QuickBooks Online Balance Sheet: 3 months \(Oct 2026 to Dec 2026\); using Dec 2026/);
    expect(lines).toContain('Fully loaded monthly payroll: $40K -> $0 (salaries are part of the imported costs; kept, they would be counted twice)');
  });

  it('a one-month report takes its month from the title', () => {
    const imp = readFinancials([fixture('qbo-profit-and-loss-one-month.csv')]);
    expect(imp.errors).toEqual([]);
    expect(imp.month).toBe('2026-12');
    expect(imp.picked).toMatchObject({ revenue: 45000, costOfSales: 7650, operatingExpenses: 67950.5, netIncome: -30480.5 });
    expect(imp.notImported.join('\n')).toMatch(/Cash: a Profit and Loss has no bank balance, so cash is not changed/);
    expect(financialsPlan(imp, blank).runway).not.toHaveProperty('cash');
  });

  it('keeps a gross margin from cost of sales to two decimals; the burn is still costs - revenue (round 10)', () => {
    // A stranger's import showed "90.06060606060606" in the gross margin field: (33,000 - 3,280) / 33,000.
    const text = [
      'Profit and Loss',
      'Synthetic Co',
      '"December 1-31, 2026"',
      '',
      ',Total',
      'Income',
      'Subscription revenue,"33,000.00"',
      'Total Income,"$33,000.00"',
      'Cost of Goods Sold',
      'Hosting,"3,280.00"',
      'Total Cost of Goods Sold,"$3,280.00"',
      'Gross Profit,"$29,720.00"',
      'Expenses',
      'Total Payroll Expenses,"$36,000.00"',
      'Rent,"4,000.00"',
      'Total Expenses,"$40,000.00"',
      'Net Operating Income,"-$10,280.00"',
      'Net Income,"-$10,280.00"',
    ].join('\n');
    const imp = readFinancials([{ name: 'pl.csv', text }]);
    expect(imp.errors).toEqual([]);
    const plan = financialsPlan(imp, blank);
    expect(plan.runway.grossMarginPct).toBe(90.06);
    // 90.06% of 33,000 is 29,719.80 of gross profit: the implied cost of sales is 3,280.20, so the other costs
    // are 43,280 - 3,280.20 = 39,999.80.
    expect(plan.runway.monthlyOpex).toBe(39999.8);
    const lines = describeFinancialsPlan(imp, plan, 'USD').join('\n');
    expect(lines).toMatch(/Gross margin: 100% -> 90\.06% \(from cost of sales/);
    expect(lines).not.toMatch(/90\.0606/);
    // Burn = 39,999.80 - 29,719.80 = 10,280.00: the report's net loss. 300,000: 29 months (298,120), then 1,880 / 10,280 = 0.18.
    const r = simulateRunway({ cash: 300_000, ...plan.runway });
    expect(r.currentNetBurn).toBe(10280);
    expect(r.runwayMonths).toBe(29.18);
  });

  it('refuses a report that is one total over a year, with the reason and the fix', () => {
    const imp = readFinancials([fixture('qbo-profit-and-loss-year-total.csv')]);
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toMatch(/covers more than one month.*one column per month.*Display columns by: Months/);
    expect(financialsPlan(imp, blank).changes).toEqual([]);
  });

  it('refuses a Profit and Loss whose totals do not add up to its net income (an unknown section)', () => {
    const text = fixture('qbo-profit-and-loss-one-month.csv').text.replace('Total Other Income,$120.00', 'Total Something Else,$120.00');
    const imp = readFinancials([{ name: 'pl.csv', text }]);
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toMatch(/come to -30,600\.50, not the report's net income of -30,480\.50/);
  });
});

describe('Xero exports', () => {
  it('reads a Profit and Loss with the newest month first and a Balance Sheet dated by month end', () => {
    const imp = readFinancials([fixture('xero-profit-and-loss.csv'), fixture('xero-balance-sheet.csv')]);
    expect(imp.errors).toEqual([]);
    expect(imp.files.map((f) => [f.source, f.kind])).toEqual([
      ['Xero', 'profit-and-loss'],
      ['Xero', 'balance-sheet'],
    ]);
    expect(imp.months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(imp.month).toBe('2026-12');
    // Business current 184,220.60 + savings 40,000.
    expect(imp.picked).toMatchObject({ cash: 224220.6, revenue: 28400, costOfSales: 3120, operatingExpenses: 34515.4, netIncome: -9235.4 });
    const plan = financialsPlan(imp, blank);
    // (28,400 - 3,120) / 28,400 = 89.0140845...%, kept as 89.01% (round 10: the field showed every digit).
    expect(plan.runway.grossMarginPct).toBe(89.01);
    // 89.01% implies cost of sales of 28,400 x 10.99% = 3,121.16, not 3,120: the 1.16 comes off the other costs,
    // 37,635.40 - 3,121.16 = 34,514.24, so the burn below is still the report's net loss.
    expect(plan.runway.monthlyOpex).toBe(34514.24);
    expect(plan.changes.find((c) => c.field === 'monthlyOpex')?.why).toMatch(/rounded margin \(3,121\.16, not 3,120\.00\)/);
    expect(describeFinancialsPlan(imp, plan, 'USD').join('\n')).toMatch(/Gross margin: 100% -> 89\.01%/);
    const r = simulateRunway({ cash: 0, ...plan.runway });
    // 34,515.40 + 3,120 - 28,400 = 9,235.40, the report's net loss.
    expect(r.currentNetBurn).toBe(9235.4);
    // 224,220.60 / 9,235.40 = 24.278...: 24 months (221,649.60), then 2,571.00 / 9,235.40.
    expect(r.runwayMonths).toBe(24.28);
  });

  it('a month the Balance Sheet does not have leaves cash unchanged, and says so', () => {
    const imp = readFinancials([fixture('xero-profit-and-loss.csv'), fixture('xero-balance-sheet.csv')], { month: '2026-10' });
    expect(imp.ok).toBe(true);
    expect(imp.picked?.cash).toBeUndefined();
    expect(imp.notImported.join('\n')).toMatch(/Cash: none for Oct 2026 \(the latest is Dec 2026\)/);
  });
});

describe('month-by-row CSV', () => {
  it('reads cash, revenue, costs and MRR; MRR goes to the metrics, and the costs make the burn', () => {
    const imp = readFinancials([fixture('monthly.csv')], { currentMonth: '2027-01' });
    expect(imp.errors).toEqual([]);
    expect(imp.picked).toEqual({ month: '2026-12', cash: 366880.25, revenue: 21400, costs: 44270.75, mrr: 20600 });
    const plan = financialsPlan(imp, { runway: { cash: 1, grossMarginPct: 75 }, metrics: { mrr: 18000 } });
    expect(plan.runway).toEqual({ cash: 366880.25, monthlyRevenue: 21400, grossMarginPct: 100, monthlyOpex: 44270.75, monthlyPayroll: 0 });
    expect(plan.metrics).toEqual({ mrr: 20600 });
    expect(plan.changes.find((c) => c.field === 'grossMarginPct')).toMatchObject({ from: 75, to: 100 });
    // 44,270.75 - 21,400 = 22,870.75.
    expect(simulateRunway({ cash: 0, ...plan.runway }).currentNetBurn).toBe(22870.75);
  });

  it('reads a semicolon file with decimal commas (Excel in Germany, France)', () => {
    const imp = readFinancials([fixture('monthly-decimal-comma.csv')]);
    expect(imp.errors).toEqual([]);
    expect(imp.picked).toEqual({ month: '2026-12', cash: 1203580.1, revenue: 51250, costs: 98070.4 });
  });

  it('refuses an amount that reads two ways when nothing in the file shows the decimal mark, and reads it when told', () => {
    const text = 'Month;Cash;Revenue\n2026-12;1.234;500\n';
    const imp = readFinancials([{ name: 'm.csv', text }]);
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toMatch(/line 2, cash for Dec 2026: "1\.234" could mean 1\.234 or 1234/);
    expect(readFinancials([{ name: 'm.csv', text }], { decimal: ',' }).picked?.cash).toBe(1234);
    expect(readFinancials([{ name: 'm.csv', text }], { decimal: '.' }).picked?.cash).toBe(1.23); // amounts are kept to the cent
  });

  it('refuses a file that mixes a decimal point and a decimal comma', () => {
    const imp = readFinancials([{ name: 'm.csv', text: 'Month;Cash\n2026-11;1.234,50\n2026-12;1,234.50\n' }]);
    expect(imp.errors[0]).toMatch(/decimal point.*decimal comma/);
  });

  it('lists columns it does not import, with the reason, and never reads net burn as costs', () => {
    const imp = readFinancials([{ name: 'm.csv', text: 'Month,Cash,Net burn,Headcount\n2026-12,"500,000","40,000",12\n' }]);
    expect(imp.ok).toBe(true);
    expect(imp.picked).toEqual({ month: '2026-12', cash: 500000 });
    expect(imp.notImported.join('\n')).toMatch(/"Net burn": net burn is costs minus revenue/);
    expect(imp.notImported.join('\n')).toMatch(/"Headcount": not a column FounderKit imports/);
  });

  it('negative cash in parentheses (an overdraft) is kept; negative costs are refused', () => {
    expect(readFinancials([{ name: 'm.csv', text: 'Month,Cash\nDec 2026,"(1,250.00)"\n' }]).picked?.cash).toBe(-1250);
    const imp = readFinancials([{ name: 'm.csv', text: 'Month,Revenue,Costs\n2026-12,100,(50)\n' }]);
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toMatch(/Costs for Dec 2026 are negative/);
  });

  it('refuses a duplicated month, an unreadable month and a file it does not recognise', () => {
    expect(readFinancials([{ name: 'm.csv', text: 'Month,Cash\n2026-12,1\nDec 2026,2\n' }]).errors[0]).toMatch(/Dec 2026 is also on line 2/);
    expect(readFinancials([{ name: 'm.csv', text: 'Month,Cash\n1/2/2026,1\n' }]).errors[0]).toMatch(/reads as two different months/);
    expect(readFinancials([{ name: 'm.csv', text: 'Name,Shares\nAda,100\n' }]).errors[0]).toMatch(/no header row FounderKit recognises/);
  });

  it('two files that disagree about the same month are refused', () => {
    const imp = readFinancials([
      { name: 'a.csv', text: 'Month,Cash\n2026-12,100\n' },
      { name: 'b.csv', text: 'Month,Cash\n2026-12,200\n' },
    ]);
    expect(imp.errors[0]).toMatch(/b\.csv and a\.csv give different cash for Dec 2026/);
  });

  it('flags the month in progress and a figure already in the workspace is not listed as a change', () => {
    const imp = readFinancials([fixture('monthly.csv')], { currentMonth: '2026-12' });
    expect(imp.warnings.join('\n')).toMatch(/Dec 2026 is this month and may not be finished/);
    const plan = financialsPlan(imp, { runway: { cash: 366880.25, monthlyRevenue: 21400, monthlyOpex: 44270.75 }, metrics: { mrr: 20600 } });
    expect(plan.changes).toEqual([]);
  });
});
