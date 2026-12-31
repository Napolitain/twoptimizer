import { expect, test } from 'vitest';
import {
    classify,
    combine,
    defaultPolicy,
    formatGap,
    gapPercent,
    limits,
    satisfies,
    stopLabel,
    stopMode,
    stopReason,
    type Outcome,
} from '../../src/lib/search';

const partial: Outcome = { status: 'FEASIBLE', objective: 100, bound: 160, values: [1] };
const exact: Outcome = { ...partial, status: 'OPTIMAL', bound: 100 };

test('one search is unlimited and automatic batch limits yield to explicit choices', () => {
    const policy = defaultPolicy();
    expect(stopMode(policy, 1)).toBe('manual');
    expect(limits(policy, 'manual')).toEqual({ seconds: null, targetGap: null });
    expect(stopMode(policy, 62)).toBe('seconds');
    expect(limits(policy, 'seconds')).toEqual({ seconds: 20, targetGap: null });
    expect(stopLabel(policy, 'seconds')).toContain('20 s');
    expect(stopLabel(policy, 'manual')).toContain('stopped');
    policy.mode = 'minutes';
    policy.minutes = 1.5;
    expect(stopMode(policy, 62)).toBe('minutes');
    expect(limits(policy, 'minutes')).toEqual({ seconds: 90, targetGap: null });
    expect(stopLabel(policy, 'minutes')).toContain('1.5 min');
    policy.mode = 'gap';
    policy.gap = 2.5;
    expect(limits(policy, 'gap')).toEqual({ seconds: null, targetGap: 2.5 });
    expect(stopLabel(policy, 'gap')).toContain('2.5%');
    policy.gap = 0;
    expect(limits(policy, 'gap').targetGap).toBe(0);
    policy.mode = 'manual';
    expect(stopMode(policy, 8)).toBe('manual');
});

test('reject invalid inputs before submitting a search', () => {
    const policy = defaultPolicy();
    policy.seconds = undefined;
    expect(stopLabel(policy, 'seconds')).toContain('Enter');
    for (const value of [undefined, -5, NaN, Infinity]) {
        expect(() => limits({ ...policy, gap: value }, 'gap')).toThrow();
        expect(() => limits({ ...policy, seconds: value }, 'seconds')).toThrow();
    }
    expect(() => limits({ ...policy, minutes: Number.MAX_VALUE }, 'minutes')).toThrow();
    expect(() => limits({ ...policy, seconds: 0 }, 'seconds')).toThrow();
});

test('meeting a relative gap never confers a proof on a later stricter search', () => {
    const out = classify({ ...partial, status: 'OPTIMAL' }, 60);
    expect(out).toEqual(partial);
    expect(satisfies(out, 60)).toBe(true);
    expect(satisfies(out, 59.9)).toBe(false);
    expect(satisfies(out, null)).toBe(false);
    expect(satisfies(exact, null)).toBe(true);
    expect(classify(exact, 60)).toEqual(exact);
    expect(() => classify({ ...exact, bound: 99 }, 60)).toThrow(/upper bound/);
    expect(classify({ ...exact, bound: null }, 5).status).toBe('FEASIBLE');
    expect(satisfies({ ...partial, bound: null }, 1000)).toBe(false);
    expect(gapPercent(-100, -90)).toBe(10);
    expect(gapPercent(0, 0)).toBe(0);
    expect(gapPercent(0, 1)).toBeGreaterThan(100);
    expect(formatGap(0.000001)).toBe('<0.01%');
    expect(formatGap(0)).toBe('0%');
    expect(formatGap(null)).toBe('—');
    expect(satisfies({ ...partial, bound: 100 }, 0)).toBe(false);
    expect(stopReason(out, null, 60, false)).toBe('gap_target');
    expect(stopReason(out, null, null, false)).toBe('unfinished');
    expect(stopReason(out, 20, null, false)).toBe('time_limit');
    expect(stopReason(out, 20, null, true)).toBe('manual_stop');
    expect(stopReason(exact, 20, null, true)).toBe('optimal');
    expect(stopReason({ ...out, status: 'INFEASIBLE' }, null, null, false)).toBe('infeasible');
});

test('retain the strongest feasible layout and bound across compatible searches', () => {
    const improved = { ...partial, objective: 120, bound: 175, values: [2] };
    const merged = combine(partial, improved);
    expect(merged).toEqual({ ...improved, bound: 160 });
    expect(combine(improved, partial)).toEqual(merged);
    expect(combine(merged, { ...partial, status: 'UNKNOWN' })).toEqual(merged);
    expect(() => combine(merged, { ...partial, status: 'INFEASIBLE' })).toThrow();
    expect(combine(partial, { ...improved, bound: null })).toEqual(merged);
});
