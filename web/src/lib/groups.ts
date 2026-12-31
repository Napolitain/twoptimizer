import { at, Expr, Model } from './model';
import type { Outcome } from './search';

export interface Group {
    model: Model;
    ids: number[];
}

// Keep each province, every product and every definition of an auxiliary
// variable intact. Only rows of building choices may link separate groups.
function components(m: Model) {
    const parents = m.vars.map((_, i) => i);
    function root(i: number) {
        while (at(parents, i) !== i) {
            parents[i] = at(parents, at(parents, i));
            i = at(parents, i);
        }
        return i;
    }
    function join(ids: number[]) {
        const first = root(at(ids, 0));
        for (const id of ids) parents[root(id)] = first;
    }
    const provinces = Map.groupBy(m.decisions, ([, choice]) => choice.province);
    for (const choices of provinces.values()) join(choices.map(([i]) => i));
    for (const { x, y, z } of m.products) join([x, y, z]);
    for (const { expr } of m.rows) {
        const ids = [...expr.terms.keys()];
        if (ids.some((i) => !m.decisions.has(i))) join(ids);
    }
    return Map.groupBy(parents.keys(), root);
}

type Row = Model['rows'][number];

// For L <= local + external <= H, allow the external decisions their
// most optimistic domain extremes. Every joint solution survives this step.
function project(m: Model, row: Row, groups: Group[], local: number[]) {
    const parts = Map.groupBy(row.expr.terms, ([i]) => at(groups, i));
    const total = parts.size > 1 ? m.bounds(row.expr) : undefined;
    for (const [{ model }, terms] of parts) {
        const expr = new Expr();
        for (const [i, k] of terms) expr.terms.set(at(local, i), k);
        let { lo, hi } = row;
        if (total) {
            const own = model.bounds(expr);
            lo -= total.hi - own.hi;
            hi -= total.lo - own.lo;
            if (lo <= own.lo && hi >= own.hi) continue;
        }
        model.rows.push({ expr, lo, hi });
    }
}

export function partition(m: Model): Group[] {
    // Keep constant contradictions and unsupported rows in the joint solver.
    if (m.rows.some(({ expr }) => !expr.terms.size || expr.offset !== 0)) return [];
    const groups: Group[] = [];
    const owners: Group[] = [];
    const local: number[] = [];
    for (const ids of components(m).values()) {
        const model = new Model();
        const group = { ids, model };
        groups.push(group);
        ids.forEach((id, i) => {
            owners[id] = group;
            local[id] = i;
            model.vars.push(at(m.vars, id));
            const k = m.objective.terms.get(id);
            if (k !== undefined) model.objective.terms.set(i, k);
        });
    }
    for (const { x, y, z } of m.products) {
        at(owners, z).model.products.push({ x: at(local, x), y: at(local, y), z: at(local, z) });
    }
    for (const row of m.rows) project(m, row, owners, local);
    return groups;
}

export interface Preparation {
    cuts: Row[];
    seed: Outcome | undefined;
    hint?: number[];
}

function incomeCut({ ids, model }: Group, out: Outcome) {
    if (out.status !== 'FEASIBLE' && out.status !== 'OPTIMAL') return;
    model.validate(out.values, out.objective);
    if (out.bound === null || out.bound < out.objective) return;
    const hi = Math.ceil(out.bound);
    if (!Number.isSafeInteger(hi)) return;
    const expr = new Expr();
    for (const [i, k] of model.objective.terms) expr.terms.set(at(ids, i), k);
    return { expr, lo: -Infinity, hi };
}

// Each upper bound is valid for the original problem, even if the group
// layouts conflict. The objective offset belongs to the whole map only once.
export function assemble(m: Model, groups: Group[], results: Outcome[]): Preparation {
    const values: number[] = [];
    const cuts: Row[] = [];
    let bound = m.objective.offset;
    for (const [i, group] of groups.entries()) {
        const out = at(results, i);
        const cut = incomeCut(group, out);
        if (!cut) continue;
        bound += cut.hi;
        if (!Number.isSafeInteger(bound)) throw Error('Income bound exceeds exact precision');
        cuts.push(cut);
        group.ids.forEach((id, j) => {
            values[id] = at(out.values, j);
        });
    }
    if (!groups.length || cuts.length !== groups.length) return { cuts, seed: undefined };
    const objective = m.objective.value(values);
    try {
        m.validate(values, objective);
    } catch {
        // The relaxed layout violates a cross-province requirement. It can
        // guide the joint search, but must never become a result or proof.
        return { cuts, seed: undefined, hint: values };
    }
    const status = objective === bound ? 'OPTIMAL' : 'FEASIBLE';
    return { cuts, seed: { values, objective, bound, status } };
}
