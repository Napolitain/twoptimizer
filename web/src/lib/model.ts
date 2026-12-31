// Sparse affine sums. The public units are the game's units. Solver rows use integers.
export class Expr {
    terms = new Map<number, number>();
    offset: number;
    constructor(offset = 0) {
        this.offset = offset;
    }
    add(other: Amount, factor = 1) {
        if (typeof other === 'number') {
            this.offset += other * factor;
            return this;
        }
        this.offset += other.offset * factor;
        for (const [key, value] of other.terms) {
            const next = (this.terms.get(key) ?? 0) + value * factor;
            if (next === 0) this.terms.delete(key);
            else this.terms.set(key, next);
        }
        return this;
    }
    value(values: number[]) {
        let result = this.offset;
        for (const [key, value] of this.terms) result += value * at(values, key);
        return result;
    }
}
export type Amount = Expr | number;
export function at<T>(array: T[], i: number): T {
    const item = array[i];
    if (item === undefined) throw Error('Missing variable or site');
    return item;
}
export function lookup<T>(dict: Record<string, T>, key: string): T {
    const value = dict[key];
    if (!Object.hasOwn(dict, key) || value === undefined)
        throw Error('Unavailable selection · ' + key);
    return value;
}
export function sum(...args: Amount[]) {
    const expr = new Expr();
    for (const a of args) expr.add(a);
    return expr;
}
export function times(a: Amount, n: number) {
    return new Expr().add(a, n);
}
function integer(x: number) {
    const rounded = Math.round(x);
    if (!Number.isSafeInteger(rounded) || Math.abs(rounded - x) > 1e-5)
        throw Error('Value exceeds exact integer precision');
    return rounded;
}
function gcd(a: number, b: number): number {
    return b === 0 ? Math.abs(a) : gcd(b, a % b);
}
function normalize(expr: Expr) {
    const values = [...expr.terms.values(), expr.offset];
    let factor = 1;
    while (
        factor < 1e8 &&
        values.some(
            (v) =>
                Math.abs(v * factor - Math.round(v * factor)) > 1e-7 ||
                (v !== 0 && Math.round(v * factor) === 0),
        )
    )
        factor *= 10;
    if (values.some((v) => v !== 0 && Math.round(v * factor) === 0))
        throw Error('Coefficient below supported precision');
    const divisor = values.reduce((d, v) => gcd(d, integer(v * factor)), 0) || 1;
    const unit = divisor / factor;
    const result = new Expr(integer(expr.offset / unit));
    for (const [i, n] of expr.terms) result.terms.set(i, integer(n / unit));
    return { expr: result, unit };
}
export interface Domain {
    lo: number;
    hi: number;
}
interface Row extends Domain {
    expr: Expr;
}
export interface Selection {
    region: string;
    building: string;
    id: string;
    province: string;
    site: string;
}
export class Model {
    vars: Domain[] = [];
    rows: Row[] = [];
    products: { x: number; y: number; z: number }[] = [];
    decisions = new Map<number, Selection>();
    metrics = new Map<string, Expr>();
    objective = new Expr();
    unit = 1;
    linear: boolean;
    constructor(linear = false) {
        this.linear = linear;
    }
    variable(lo = 0, hi = 1) {
        const expr = new Expr();
        expr.terms.set(this.vars.length, 1);
        this.vars.push({ lo: integer(lo), hi: integer(hi) });
        return expr;
    }
    choose(selection: Selection) {
        this.decisions.set(this.vars.length, selection);
        return this.variable();
    }
    constrain(value: Expr, lo = -Infinity, hi = Infinity) {
        const { expr, unit } = normalize(value);
        lo = Math.ceil(lo / unit - expr.offset - 1e-7);
        hi = Math.floor(hi / unit - expr.offset + 1e-7);
        expr.offset = 0;
        if (!expr.terms.size && lo <= 0 && hi >= 0) return;
        if (lo > hi) this.rows.push({ expr: new Expr(), lo: 1, hi: 1 });
        else this.rows.push({ expr, lo, hi });
    }
    measure(name: string, expr: Expr, minimum?: number) {
        this.metrics.set(name, expr);
        if (minimum !== undefined) this.constrain(expr, minimum);
    }
    maximize(value: Expr) {
        const { expr, unit } = normalize(value);
        this.objective = expr;
        this.unit = unit;
    }
    bounds(expr: Expr) {
        let lo = expr.offset,
            hi = lo;
        for (const [i, n] of expr.terms) {
            const d = at(this.vars, i);
            lo += n * (n < 0 ? d.hi : d.lo);
            hi += n * (n < 0 ? d.lo : d.hi);
        }
        return { lo: integer(lo), hi: integer(hi) };
    }
    private bind(expr: Expr) {
        const key = expr.terms.keys().next().value;
        if (key !== undefined && !expr.offset && expr.terms.size === 1 && expr.terms.get(key) === 1)
            return key;
        const { lo, hi } = this.bounds(expr);
        const id = this.vars.length;
        this.constrain(sum(expr).add(this.variable(lo, hi), -1), 0, 0);
        return id;
    }
    private binary(bit: Expr, x: Expr) {
        const { lo, hi } = this.bounds(x);
        const z = this.variable(Math.min(0, lo), Math.max(0, hi));
        this.constrain(sum(z).add(bit, -lo), 0);
        this.constrain(sum(z).add(bit, -hi), -Infinity, 0);
        this.constrain(sum(z).add(x, -1).add(bit, -hi), -hi);
        this.constrain(sum(z).add(x, -1).add(bit, -lo), -Infinity, -lo);
        return z;
    }
    private expand(a: Expr, b: Expr) {
        const { lo, hi } = this.bounds(a);
        if (lo === 0 && hi === 1) return this.binary(a, b);
        const digits = new Expr(lo),
            result = times(b, lo);
        for (let place = 1; place <= hi - lo; place *= 2) {
            const bit = this.variable();
            digits.add(bit, place);
            result.add(this.binary(bit, b), place);
        }
        this.constrain(digits.add(a, -1), 0, 0);
        return result;
    }
    product(a: Expr, b: Expr): Expr {
        if (!a.terms.size) return times(b, a.offset);
        if (!b.terms.size) return times(a, b.offset);
        const x = normalize(a),
            y = normalize(b);
        const left = this.bounds(x.expr),
            right = this.bounds(y.expr);
        const scale = x.unit * y.unit;
        if (this.linear) {
            const smaller = left.hi - left.lo <= right.hi - right.lo;
            return times(
                smaller ? this.expand(x.expr, y.expr) : this.expand(y.expr, x.expr),
                scale,
            );
        }
        const extrema = [
            left.lo * right.lo,
            left.lo * right.hi,
            left.hi * right.lo,
            left.hi * right.hi,
        ];
        const i = this.bind(x.expr),
            j = this.bind(y.expr);
        this.products.push({ x: i, y: j, z: this.vars.length });
        return times(this.variable(Math.min(...extrema), Math.max(...extrema)), scale);
    }
    positive(value: Expr) {
        const { expr, unit } = normalize(value);
        const { lo, hi } = this.bounds(expr);
        if (lo >= 0) return value;
        if (hi <= 0) return new Expr();
        const bit = this.variable();
        const z = this.binary(bit, expr);
        this.constrain(z, 0);
        this.constrain(sum(z).add(expr, -1), 0);
        return times(z, unit);
    }
    validate(values: number[], objective: number) {
        if (values.length !== this.vars.length) throw Error('Incomplete solution');
        this.vars.forEach(({ lo, hi }, i) => {
            check(at(values, i), lo, hi);
        });
        for (const { expr, lo, hi } of this.rows) check(exact(expr, values), lo, hi);
        for (const { x, y, z } of this.products) {
            const value = at(values, z);
            check(at(values, x) * at(values, y), value, value);
        }
        const result = exact(this.objective, values);
        check(result, objective, objective);
        return result * this.unit;
    }
}
function exact(expr: Expr, values: number[]) {
    let result = BigInt(expr.offset);
    for (const [i, n] of expr.terms) result += BigInt(at(values, i)) * BigInt(n);
    return Number(result);
}
function check(v: number, min: number, max: number) {
    if (!Number.isSafeInteger(v) || v < min || v > max)
        throw Error('Solver assignment failed validation');
}
