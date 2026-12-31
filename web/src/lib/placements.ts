import { Expr, Model, lookup } from './model';
import type { Building, Effect, Request, Site } from './types';
export interface Choice<T extends Building> {
    id: string;
    b: T;
    x: Expr;
}
export function choices<T extends Building>(
    m: Model,
    site: Site,
    buildings: Record<string, T>,
    ids: string[],
) {
    return ids.map((id) => {
        const b = lookup(buildings, id);
        return {
            id,
            b,
            x: m.choose({
                region: site.name,
                site: site.id,
                province: site.province,
                id,
                building: b.name,
            }),
        };
    });
}
export function count<T extends Building>(
    rows: Choice<T>[],
    weight: (b: T, id: string) => number = () => 1,
) {
    const total = new Expr();
    for (const row of rows) total.add(row.x, weight(row.b, row.id));
    return total;
}
export function groups<T extends Building>(
    m: Model,
    rows: Choice<T>[],
    group: (b: T, id: string) => string | null = (b) => b.chain,
    mandatory: string[] = [],
) {
    const buckets = new Map<string, Expr>();
    for (const { x, b, id } of rows) {
        const key = group(b, id);
        if (!key) continue;
        buckets.set(key, (buckets.get(key) ?? new Expr()).add(x));
    }
    for (const [key, value] of buckets) m.constrain(value, mandatory.includes(key) ? 1 : 0, 1);
}
export function restrictions(m: Model, r: Request, buildings: Record<string, Building>) {
    const rules = r.constraints;
    for (const id of [...rules.required_buildings, ...rules.forbidden_buildings]) {
        lookup(buildings, id);
        const required = rules.required_buildings.includes(id);
        if (required && rules.forbidden_buildings.includes(id))
            throw Error('Conflicting building rules');
        const expr = new Expr();
        m.decisions.forEach((b, index) => {
            if (b.id === id) expr.terms.set(index, 1);
        });
        if (required && !expr.terms.size) throw Error('Unavailable required building · ' + id);
        m.constrain(expr, required ? 1 : 0, required ? Infinity : 0);
    }
}

// Expressions indexed by recipient and category. Never mutate the stored sum on a read.
export class Fields {
    data = new Map<string, Map<string, Expr>>();
    put(effect: Effect, x: Expr, multiplier = 1) {
        const bucket = this.data.get(effect.kind) ?? new Map<string, Expr>();
        this.data.set(effect.kind, bucket);
        for (const key of effect.categories.length ? effect.categories : ['']) {
            bucket.set(key, (bucket.get(key) ?? new Expr()).add(x, effect.value * multiplier));
        }
    }
    get(kind: string, category = '') {
        return new Expr().add(this.data.get(kind)?.get(category) ?? 0);
    }
    categories(kind: string) {
        return [...(this.data.get(kind)?.keys() ?? [])];
    }
}
export function adjacent(r: Request, source: string, dest: string) {
    return (
        r.adjacency?.some(
            ([a, b]) => (source === a && dest === b) || (source === b && dest === a),
        ) ?? false
    );
}
