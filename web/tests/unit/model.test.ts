import { expect, test } from 'vitest';
import fc from 'fast-check';
import init from 'highs';
import { Model, Expr, at, lookup } from '../../src/lib/model';
import { highs } from '../../src/solver';
import type { Request } from '../../src/lib/types';
test('linear products and positive part agree with direct arithmetic on signed inputs', async () => {
    const api = await init();
    fc.assert(
        fc.property(fc.integer({ min: -8, max: 8 }), fc.integer({ min: -5, max: 7 }), (a, b) => {
            const m = new Model(true);
            const x = m.variable(-8, 8),
                y = m.variable(-5, 7);
            m.constrain(x, a, a);
            m.constrain(y, b, b);
            m.maximize(m.product(x, y).add(m.positive(x), -0.25).add(0.5));
            const solved = highs(api, m, { seconds: null } as Request);
            expect(m.validate(solved.values, solved.objective)).toBe(
                a * b - Math.max(0, a) / 4 + 0.5,
            );
        }),
        { numRuns: 25 },
    );
});
test('exact product check rejects a forged auxiliary even when all other rows hold', () => {
    const m = new Model();
    const z = m.product(m.variable(), m.variable());
    m.maximize(z);
    expect(m.validate([1, 1, 1], 1)).toBe(1);
    expect(() => m.validate([1, 1, 0], 0)).toThrow();
    expect(() => m.validate([1, 1.1, 1], 1)).toThrow();
    expect(() => m.variable(0, Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => at([], 0)).toThrow();
    expect(() => lookup({}, 'toString')).toThrow();
    expect(m.positive(new Expr(-1)).offset).toBe(0);
});
