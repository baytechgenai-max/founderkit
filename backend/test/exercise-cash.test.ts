/**
 * Exercise cash carried into the company's cash and the exit proceeds, and option grants after a round's close
 * (afterRound), in the tool schemas, the store and the assistant's text (2026-12-23).
 */
import { describe, expect, it } from 'vitest';
import { updateFigures, type UpdateWorkspace } from '@founderkit/core';
import { canonicalField, repairWorkspace } from '../src/store';
import { exitLines, summarize } from '../src/summaries';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';
import type { Workspace } from '../src/store';

const ws = (capTable: Workspace['capTable'], runway: Workspace['runway'] = { cash: 0 }): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway,
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

// Founders 8M, pool 1M, Alice 1M options at $0.10 with 400,000 exercised: $40,000 cash to the company.
const granted: Workspace['capTable'] = {
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionPoolAvailable: 1_000_000,
  optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
};

describe('afterRound in the tool schemas and the store', () => {
  const model = modelInput(capTableShape);
  const grant = { holder: 'Alice', shares: 200_000, strikePrice: 0.1, afterRound: true };

  it('accepts afterRound (true or false) for the model and the view, refuses anything else', () => {
    expect(model.safeParse({ optionGrants: [grant] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [{ ...grant, afterRound: false }] }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ optionGrants: [grant] }).success).toBe(true);
    const bad = describeIssue(model.safeParse({ optionGrants: [{ ...grant, afterRound: 'yes' }] }).error!.issues[0]);
    expect(bad).toContain('optionGrants.0.afterRound');
  });

  it('stores afterRound only when true and keeps it through a repair', () => {
    const repaired = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }],
        optionGrants: [
          { holder: 'Alice', shares: 200_000, strikePrice: 0.1, afterRound: true },
          { holder: 'Bob', shares: 100_000, strikePrice: 0.1, afterRound: false },
        ],
      },
    });
    expect(repaired.capTable.optionGrants![0]).toMatchObject({ holder: 'Alice', afterRound: true });
    expect(repaired.capTable.optionGrants![1]).not.toHaveProperty('afterRound');
    expect(canonicalField('capTable', 'optionGrants', [{ holder: 'A', shares: 1, strikePrice: 0.1, afterRound: true }])).toContain('"afterRound":true');
  });
});

describe('the assistant text and the investor update carry the exercise cash', () => {
  it('exitLines: the company proceeds line names the exercise cash and the strike withheld at the exit', () => {
    const lines = exitLines(ws(granted), 10_000_000);
    expect(lines.join('\n')).toContain('Cash the company receives from options by this exit: $100K ($40K from option exercises already paid, $60K withheld from the in-the-money options at this exit)');
    // Without an exercise the same $100K is withheld at the exit and nothing was paid before.
    const none = exitLines(ws({ ...granted, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1 }] }), 10_000_000);
    expect(none.join('\n')).toContain('Cash the company receives from options by this exit: $100K ($0 from option exercises already paid, $100K withheld from the in-the-money options at this exit)');
  });

  it('the runway summary computes runway from cash plus exercise cash and says where the cash came from', () => {
    const runway: Workspace['runway'] = { cash: 1_000_000, monthlyPayroll: 100_000, monthlyOpex: 0, horizonMonths: 36 };
    const withEx = summarize('runway', ws(granted, runway), '2026-12-23', 'fk.json', 'yes');
    expect(withEx).toContain('Runway: 10.4 months, default dead. Cash $1.04M, net burn $100K/month.');
    expect(withEx).toContain('$40K from option exercises');
    const without = summarize('runway', ws({ ...granted, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1 }] }, runway), '2026-12-23', 'fk.json', 'yes');
    expect(without).toContain('Runway: 10.0 months, default dead. Cash $1M, net burn $100K/month.');
    expect(without).not.toContain('from option exercises');
  });

  it('exitLines in a dissolution: exercise cash already paid is part of the amount left to distribute, not proceeds of the exit (QA round 29)', () => {
    const lines = exitLines(ws(granted), 1_000_000, { dissolution: true });
    const text = lines.join('\n');
    expect(text).toContain('Dissolution at $1M through the liquidation waterfall');
    expect(text).toContain('the strike is cash to the company on exercise ($60K at this exit, not part of the payouts)');
    expect(text).toContain(
      "- Option exercises already paid $40K to the company; in a wind-down that cash is part of the company's cash (the amount left to distribute, if not spent), not extra proceeds of the exit.",
    );
    expect(text).not.toContain('Cash the company receives from options by this exit');
    // The sale at the same value still reports the company proceeds: $40,000 paid + $60,000 withheld = $100,000.
    expect(exitLines(ws(granted), 1_000_000).join('\n')).toContain('Cash the company receives from options by this exit: $100K');
  });

  it('the investor update numbers use the same cash', () => {
    const f = updateFigures(
      {
        company: { name: 'Co', currency: 'USD' },
        runway: { cash: 1_000_000, monthlyPayroll: 100_000, monthlyOpex: 0, horizonMonths: 36 },
        metrics: { mrr: 0 } as UpdateWorkspace['metrics'],
        pipeline: { target: null, investors: [] },
        capTable: granted,
      },
      '2026-12',
    );
    expect(f.cash).toBe(1_040_000);
    expect(f.runwayMonths).toBe(10.4);
    expect(f.cashOut).toBe('2027-10');
  });
});
