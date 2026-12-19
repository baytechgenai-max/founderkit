/** Read-only snapshot links (`share.ts`): what goes in, what comes back, and what is refused. */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import { decodeSnapshot, encodeSnapshot, MAX_SNAPSHOT_CHARS, snapshotOf } from '../src/index';

const ws = sample as unknown as Parameters<typeof snapshotOf>[0] & { pipeline: unknown };

describe('snapshot links', () => {
  it('round-trips the runway, cap table and metrics exactly', () => {
    const back = decodeSnapshot(encodeSnapshot(snapshotOf(ws)));
    expect(back.runway).toEqual(ws.runway);
    expect(back.capTable).toEqual(ws.capTable);
    expect(back.metrics).toEqual(ws.metrics);
    expect(back.company.name).toBe((ws.company as { name: string }).name);
  });

  it('never carries the investor pipeline', () => {
    const text = encodeSnapshot(snapshotOf(ws));
    const json = Buffer.from(text.slice(2), 'base64url').toString('utf8');
    expect(json).not.toContain('pipeline');
    const investor = (sample as unknown as { pipeline: { investors: Array<{ name: string }> } }).pipeline.investors[0]!.name;
    expect(json).not.toContain(investor);
  });

  it('never carries the term sheets being compared, even from a hand-made link (2026-12-20)', () => {
    const withOffers = { ...ws, capTable: { ...(ws.capTable as object), offers: [{ name: 'Secret Ventures', preMoney: 9e6, investment: 2e6 }] } };
    const text = encodeSnapshot(snapshotOf(withOffers));
    expect(Buffer.from(text.slice(2), 'base64url').toString('utf8')).not.toContain('Secret Ventures');
    // The workspace itself keeps them.
    expect((withOffers.capTable as { offers: unknown[] }).offers).toHaveLength(1);
    const forged = `1.${Buffer.from(JSON.stringify({ v: 1, company: { name: 'X', currency: 'USD' }, capTable: { holders: [], offers: [{ name: 'Secret Ventures' }] } })).toString('base64url')}`;
    expect(decodeSnapshot(forged).capTable).toEqual({ holders: [] });
  });

  it('is URL-safe and short for a seed-stage company (the sample is under 3,000 characters)', () => {
    const text = encodeSnapshot(snapshotOf(ws));
    expect(text).toMatch(/^1\.[A-Za-z0-9_-]+$/);
    expect(text.length).toBeLessThan(3000);
  });

  it('keeps names in any script, accents and emoji', () => {
    const named = { ...ws, company: { name: 'Café Ünïcode 株式会社 🚀', currency: 'EUR' } };
    expect(decodeSnapshot(encodeSnapshot(snapshotOf(named))).company).toEqual({ name: 'Café Ünïcode 株式会社 🚀', currency: 'EUR' });
  });

  it('says plainly when a link was cut off or is not a snapshot', () => {
    const text = encodeSnapshot(snapshotOf(ws));
    expect(() => decodeSnapshot(text.slice(0, text.length - 7))).toThrow(/damaged|cut off/);
    expect(() => decodeSnapshot('hello')).toThrow(/does not hold a FounderKit snapshot/);
    expect(() => decodeSnapshot('2.' + text.slice(2))).toThrow(/newer version/);
  });

  it('refuses a workspace too large for a link instead of making one that breaks', () => {
    const holders = Array.from({ length: 1000 }, (_, i) => ({ id: `h${i}`, name: `Holder number ${i} with a long name`, kind: 'employee', shares: 1000 + i }));
    const big = { ...ws, capTable: { ...(ws.capTable as object), holders } };
    expect(() => encodeSnapshot(snapshotOf(big))).toThrow(/too large for a link/);
    expect(MAX_SNAPSHOT_CHARS).toBe(60_000);
  });
});
