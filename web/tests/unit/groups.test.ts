import { expect, test } from 'vitest';
import fc from 'fast-check';
import { CpSat } from 'cp-sat-wasm';
import { at, Expr, Model, sum, times } from '../../src/lib/model';
import { assemble, partition, type Group } from '../../src/lib/groups';
import { classify, satisfies, type Outcome } from '../../src/lib/search';
import { decode, proto } from '../../src/solver';

function choose(m: Model, province: string) {
    return m.choose({ province, id: 'farm', building: 'Farm', site: province, region: province });
}

function outcome({ ids, model }: Group, full: number[], slack = 0): Outcome {
    const values = ids.map((i) => at(full, i));
    const objective = model.objective.value(values);
    return {
        status: slack ? 'FEASIBLE' : 'OPTIMAL',
        objective,
        values,
        bound: objective + slack,
    };
}

test('all joint solutions survive projection of signed building requirements', () => {
    const n = fc.integer({ min: -10, max: 10 });
    fc.assert(
        fc.property(n, n, n, n, n, (a, b, c, start, end) => {
            const m = new Model();
            const x = choose(m, 'A'),
                y = choose(m, 'B'),
                z = choose(m, 'A');
            const lo = Math.min(start, end),
                hi = Math.max(start, end);
            m.constrain(new Expr(1).add(x, a).add(y, b).add(z, c), lo, hi);
            m.maximize(new Expr(-0.25).add(x, 0.5).add(y, 1.75).add(z, -0.5));
            const groups = partition(m);
            for (let mask = 0; mask < 8; mask++) {
                const values = [mask & 1, (mask >> 1) & 1, (mask >> 2) & 1];
                const lhs = 1 + a * at(values, 0) + b * at(values, 1) + c * at(values, 2);
                if (lhs < lo || lhs > hi) continue;
                const local = groups.map((group) => outcome(group, values, 20.25));
                const { seed } = assemble(m, groups, local);
                const income = m.objective.value(values);
                expect(seed).toEqual({
                    status: 'FEASIBLE',
                    values,
                    objective: income,
                    bound: income + 42,
                });
                expect(m.validate(values, income)).toBe(income * 0.25);
            }
        }),
    );
});

test('outside extremes retain necessary local limits on both sides', () => {
    const m = new Model();
    const x = choose(m, 'A'),
        y = choose(m, 'B');
    m.constrain(times(x, 3).add(y, -1), 3, 3);
    const groups = partition(m);
    expect(groups).toHaveLength(2);
    const left = at(groups, 0).model,
        right = at(groups, 1).model;
    expect(() => left.validate([0], 0)).toThrow();
    expect(left.validate([1], 0)).toBe(0);
    expect(() => right.validate([1], 0)).toThrow();
    expect(right.validate([0], 0)).toBe(0);
});

test('product factors and their defining rows stay together, with a single objective offset', () => {
    const m = new Model();
    const x = choose(m, 'A'),
        y = choose(m, 'B'),
        z = choose(m, 'C');
    const product = m.product(sum(x, 1), z);
    m.maximize(sum(0.25, product, times(y, 2)));
    const groups = partition(m);
    expect(groups.map((g) => g.ids)).toEqual([[0, 2, 3, 4], [1]]);
    const values = [1, 1, 1, 2, 2];
    const exact = groups.map((g) => outcome(g, values));
    const { seed } = assemble(m, groups, exact);
    expect(seed).toEqual({ values, status: 'OPTIMAL', bound: 17, objective: 17 });
    expect(m.validate(values, 17)).toBe(4.25);
    expect(() =>
        assemble(
            m,
            groups,
            groups.map((g) => outcome(g, [1, 1, 1, 2, 1])),
        ),
    ).toThrow();
});

test('conflicting local optima supply bounds but no layout for the joint problem', async () => {
    const m = new Model();
    const x = choose(m, 'A'),
        y = choose(m, 'B');
    m.constrain(sum(x, y), 0, 1);
    m.maximize(sum(times(x, 2), times(y, 3), -1));
    const groups = partition(m);
    const solved: Outcome[] = [];
    for (const { model } of groups) {
        const bytes = await CpSat.createModel(proto(model));
        solved.push(decode((await CpSat.solveProto(bytes, { numWorkers: 1 })).response));
    }
    const { seed, cuts, hint } = assemble(m, groups, solved);
    expect(seed).toBeUndefined();
    expect(hint).toEqual([1, 1]);
    expect(cuts.map((row) => row.hi)).toEqual([2, 3]);
    const bytes = await CpSat.createModel(proto(m, hint, cuts));
    const result = decode((await CpSat.solveProto(bytes, { numWorkers: 1 })).response);
    expect(result.status).toBe('OPTIMAL');
    expect(m.validate(result.values, result.objective)).toBe(2);
});

test('a local gap target cannot certify a whole map with negative fixed income', () => {
    const m = new Model();
    const x = choose(m, 'A'),
        y = choose(m, 'B');
    m.maximize(new Expr(-199).add(x, 100).add(y, 101));
    const groups = partition(m);
    const local = groups.map((group) =>
        classify({ ...outcome(group, [1, 1], 1), status: 'OPTIMAL' }, 1),
    );
    expect(local.every((out) => satisfies(out, 1))).toBe(true);
    const { seed } = assemble(m, groups, local);
    if (!seed) throw Error('Expected a valid combined layout');
    expect(seed).toMatchObject({ status: 'FEASIBLE', objective: 2, bound: 4 });
    expect(satisfies(seed, 1)).toBe(false);
});

test('incomplete searches, unsafe bounds and constant contradictions cannot yield a proof', () => {
    const m = new Model();
    m.maximize(choose(m, 'A'));
    const groups = partition(m);
    const good = outcome(at(groups, 0), [1]);
    for (const change of [
        { status: 'UNKNOWN' },
        { bound: 0 },
        { bound: null },
        { bound: Infinity },
    ]) {
        expect(assemble(m, groups, [{ ...good, ...change }])).toEqual({
            seed: undefined,
            cuts: [],
        });
    }
    m.constrain(new Expr(), 1);
    expect(partition(m)).toEqual([]);
    expect(assemble(m, [], []).seed).toBeUndefined();
});
