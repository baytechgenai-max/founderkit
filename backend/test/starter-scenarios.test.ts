/**
 * The starter_scenarios tool's schema, list text and load note (2026-12-28, round 47): a read-only tool that
 * lists the named starter scenarios and loads one as an unsaved what-if draft in its view. The numbers are the
 * hand-checked ones of code/test/starter-scenarios.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { starterScenario, starterScenarios, type StarterScenario } from '@founderkit/core';
import { starterScenarioNote, starterScenarioView, starterScenariosReport } from '../src/summaries';
import { describeIssue, starterScenariosSchema } from '../src/tools/schemas';

describe('starter_scenarios fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(starterScenariosSchema.safeParse(args).error!.issues[0]);
  const ok = (args: Record<string, unknown>) => starterScenariosSchema.safeParse(args).success;

  it('accepts an empty object (list the scenarios) and an id, including surrounding spaces', () => {
    expect(ok({})).toBe(true);
    for (const id of ['seed-round', 'safe-conversion', 'two-round-path', 'hire-two-engineers', 'bridge-raise', 'saas-scorecard', ' SEED-ROUND ']) expect(ok({ id }), id).toBe(true);
    expect(ok({ id: 'x'.repeat(60) })).toBe(true);
  });

  it('refuses an empty, blank, overlong or non-string id, naming the field', () => {
    expect(bad({ id: '' })).toBe('id: id must not be empty');
    expect(bad({ id: '   ' })).toBe('id: id must not be blank');
    expect(bad({ id: 'x'.repeat(61) })).toBe('id: id must be at most 60 characters');
    expect(bad({ id: 42 })).toBe('id: Invalid input: expected string, received number');
    expect(ok({ id: 42 })).toBe(false);
  });

  it('has no save field: save and other unknown fields are refused naming the valid fields', () => {
    expect(bad({ save: true })).toBe('Unknown field save. Valid fields: id.');
    expect(bad({ view: 'captable' })).toBe('Unknown field view. Valid fields: id.');
    expect(bad({ id: 'seed-round', save: true })).toBe('Unknown field save. Valid fields: id.');
  });

  it('keeps the description in the JSON schema the model sees and requires nothing', () => {
    const std = starterScenariosSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required ?? []).toEqual([]);
    expect(Object.keys(json.properties)).toEqual(['id']);
    expect(json.properties.id.type).toBe('string');
    expect(json.properties.id.maxLength).toBe(60);
    expect(json.properties.id.description).toContain('Omit to list the scenarios by name');
    expect(json.properties.id.description).toContain('seed-round');
  });
});

describe('the starter scenario list and load note', () => {
  it('lists the six scenarios by id and name, with the view each opens, the question and what to try', () => {
    const report = starterScenariosReport();
    expect(report.scenarios).toHaveLength(6);
    expect(report.scenarios.map((s) => s.id)).toEqual(['seed-round', 'safe-conversion', 'two-round-path', 'hire-two-engineers', 'bridge-raise', 'saas-scorecard']);
    const text = report.lines.join('\n');
    expect(report.lines[0]).toBe(
      'Starter scenarios: 6 ready-made what-ifs. Call starter_scenarios with one id to load it into the view as an unsaved what-if (nothing is saved; keep or discard it there).',
    );
    expect(report.lines[1]).toBe('');
    expect(text).toContain('- seed-round — Seed round at $24M pre (cap table view)');
    expect(text).toContain('- safe-conversion — SAFE converting in a seed (cap table view)');
    expect(text).toContain('- two-round-path — Seed now, Series A later (cap table view)');
    expect(text).toContain('- hire-two-engineers — Hiring two engineers (runway view)');
    expect(text).toContain('- bridge-raise — Bridge round extends runway (runway view)');
    expect(text).toContain('- saas-scorecard — SaaS metrics scorecard (metrics view)');
    expect(text).toContain('  Question: What happens to our ownership if we raise $6M at $24M pre?');
    expect(text).toContain('  Try: Change the pre-money or the amount in the Round section, then look at what the founders keep.');
    expect(text).toContain('  Question: How much runway does hiring two engineers cost us?');
    // The question line names the scenario ids it can load with (except ids are shown once per scenario).
    for (const s of report.scenarios) {
      expect(Object.keys(s).sort()).toEqual(['id', 'name', 'question', 'section', 'summary', 'tryThis']);
      expect(text).toContain(`- ${s.id} — ${s.name} (`);
      expect(text).toContain(`  ${s.summary}`);
    }
  });

  it('maps each section to the view the scenario opens', () => {
    expect(starterScenarioView('capTable')).toBe('captable');
    expect(starterScenarioView('runway')).toBe('runway');
    expect(starterScenarioView('metrics')).toBe('metrics');
    for (const s of starterScenarios()) expect(['captable', 'runway', 'metrics']).toContain(starterScenarioView(s.section));
  });

  it('writes the load note: the scenario name and id, its question, what to try, and that nothing is saved', () => {
    const sc = starterScenario('seed-round') as StarterScenario;
    const note = starterScenarioNote(sc);
    const lines = note.split('\n');
    expect(lines[0]).toBe('Starter scenario: Seed round at $24M pre (seed-round). A $6M seed at a $24M pre-money with a 10% option pool top-up, one converting post-money SAFE and two founders.');
    expect(lines[1]).toBe('Question: What happens to our ownership if we raise $6M at $24M pre? Try: Change the pre-money or the amount in the Round section, then look at what the founders keep.');
    expect(lines[2]).toBe('This is an example company (USD) shown as an unsaved what-if in the cap table view; your saved workspace is unchanged. Keep it in the view to save this section, or discard it.');
    expect(starterScenarioNote(starterScenario('hire-two-engineers') as StarterScenario)).toContain('in the runway view');
    expect(starterScenarioNote(starterScenario('saas-scorecard') as StarterScenario)).toContain('in the metrics view');
  });
});
