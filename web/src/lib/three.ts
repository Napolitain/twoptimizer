import { Expr, Model, at, lookup, times } from './model';
import { adjacent, choices, count, groups, Fields, type Choice } from './placements';
import { holdings, type Building, type Request, type Effect, type Site } from './types';
interface County extends Site {
    primary: string[];
    port: string[];
    other: string[];
}
interface Stage extends Building {
    effects: Effect[];
    city: boolean;
    capital: boolean;
    unique: boolean;
    minimum: number;
    researched: boolean;
    upkeep: number;
    provides: string[];
    needs: { operator: string; resources: string[] };
}
interface Band {
    minimum: number;
    maximum: number;
    public_order: number;
    peasantry_percent: number;
}
export interface Three {
    sites: County[];
    buildings: Record<string, Stage>;
    fixed: Effect[];
    reforms: Effect[];
    leader: Effect[];
    slots: Record<string, number>;
    unit: number;
    bands: Band[];
    resources: string[];
}
function available(r: Request, s: County, b: Stage) {
    if (![...s.primary, ...s.other, ...s.port].includes(b.chain)) return false;
    const options = r.three_kingdoms;
    if (b.city && options.city_level !== null) return b.level === options.city_level;
    if (b.city && !b.level) return false;
    if (b.capital && options.capital_commandery !== s.province) return false;
    return !b.researched || r.research === 'all';
}
function resources(m: Model, all: Choice<Stage>[], external: string[]) {
    const supplied = new Map<string, Expr>();
    for (const { x, b } of all) {
        for (const id of b.provides) supplied.set(id, (supplied.get(id) ?? new Expr()).add(x));
    }
    for (const { x, b } of all) {
        const ids = b.needs.resources;
        if (!ids.length) continue;
        const sources = ids.map((k) =>
            new Expr(Number(external.includes(k))).add(supplied.get(k) ?? 0),
        );
        if (b.needs.operator === 'OR')
            m.constrain(sources.reduce((a, v) => a.add(v)).add(x, -1), 0);
        else for (const source of sources) m.constrain(source.add(x, -1), 0);
    }
}
interface Place {
    site: County;
    rows: Choice<Stage>[];
    fields: Fields;
}
function placement(m: Model, places: Place[], d: Three) {
    const cities = places.flatMap((p) => p.rows.filter((row) => row.b.city));
    m.constrain(count(cities), 1, 1);
    const slots = count(cities, (b) => lookup(d.slots, String(b.level)));
    for (const { site, rows } of places) {
        groups(m, rows);
        m.constrain(
            count(rows, (b) => Number(site.primary.includes(b.chain))),
            1,
            1,
        );
        const ports = rows.filter(({ b }) => site.port.includes(b.chain));
        if (ports.length) m.constrain(count(ports), 1, 1);
        m.constrain(
            count(rows, (b) => Number(!site.primary.includes(b.chain))).add(slots, -1),
            -Infinity,
            0,
        );
        for (const { x, b } of rows) {
            if (!b.city && b.minimum)
                m.constrain(count(cities, (c) => Number(c.level >= b.minimum)).add(x, -1), 0);
        }
    }
}
const economic = new Set([
    'order',
    'corruption_percent',
    'wealth',
    'wealth_percent',
    'food',
    'food_percent',
]);
function reaches(e: Effect, from: County, to: County, r: Request) {
    if (e.scope === 'faction') return true;
    if (e.scope === 'adjacent_provinces') return adjacent(r, from.province, to.province);
    if (e.scope === 'province') return from.province === to.province;
    if (e.scope !== 'region') return false;
    return ['order', 'corruption_percent'].includes(e.kind)
        ? from.province === to.province
        : from.id === to.id;
}
function distribute(r: Request, places: Place[], s: County, e: Effect, x: Expr) {
    if (!economic.has(e.kind)) return;
    for (const p of places) if (reaches(e, s, p.site, r)) p.fields.put(e, x);
}
function local(m: Model, f: Fields, kind: string, band: Band) {
    const total = new Expr();
    for (const category of f.categories(kind)) {
        const bonus = kind === 'wealth' && category === 'peasantry' ? band.peasantry_percent : 0;
        const rate = f.get(kind + '_percent', category).add(100 + bonus);
        m.constrain(rate, 0);
        total.add(m.product(f.get(kind, category), rate), 0.01);
    }
    return total;
}
function commandery(m: Model, r: Request, places: Place[], band: Band, name: string, d: Three) {
    const o = r.three_kingdoms;
    const fields = at(places, 0).fields;
    m.measure(
        name + ' · Order',
        fields.get('order').add(band.public_order + o.order_offset),
        o.minimum_order,
    );
    const corruption = times(
        m.positive(fields.get('corruption_percent').add(100)),
        o.corruption_percent,
    );
    const retention = m.positive(new Expr(10000).add(corruption, -1));
    const capacity = new Expr(),
        food = new Expr(),
        wealth = new Expr(),
        upkeep = new Expr();
    for (const p of places) {
        capacity.add(
            count(p.rows, (b) =>
                b.effects.reduce((n, e) => n + (e.kind === 'population_capacity' ? e.value : 0), 0),
            ),
            d.unit,
        );
        upkeep.add(count(p.rows, (b) => b.upkeep));
        wealth.add(local(m, p.fields, 'wealth', band));
        food.add(local(m, p.fields, 'food', band));
    }
    m.measure(name + ' · Capacity', capacity, o.population);
    const income = times(m.product(wealth, retention), 0.0001).add(upkeep, -1);
    m.measure(name + ' · Income', income);
    return { food, income };
}
export function three(m: Model, r: Request, d: Three, names: Map<string, string>) {
    const o = r.three_kingdoms;
    const amount = Math.floor(o.population / d.unit);
    const band = d.bands.find((b) => b.minimum <= amount && b.maximum >= amount);
    if (!band) throw Error('Population outside the historical reference');
    const sites = d.sites.filter((s) => holdings(r).includes(s.province));
    const places = sites.map((site) => ({
        site,
        fields: new Fields(),
        rows: choices(
            m,
            site,
            d.buildings,
            Object.keys(d.buildings).filter((k) => available(r, site, lookup(d.buildings, k))),
        ),
    }));
    for (const { site, rows } of places)
        for (const { x, b } of rows) for (const e of b.effects) distribute(r, places, site, e, x);
    const fixed = [
        ...d.fixed,
        ...(o.include_leader_effects ? d.leader : []),
        ...(r.research === 'all' ? d.reforms : []),
    ];
    for (const e of fixed) distribute(r, places, at(sites, 0), e, new Expr(1));
    const all = places.flatMap((p) => p.rows);
    groups(m, all, (b, id) => (b.unique ? id : null));
    resources(m, all, o.external_resources);
    const food = new Expr(o.external_food),
        income = new Expr();
    for (const id of holdings(r)) {
        const localPlaces = places.filter((p) => p.site.province === id);
        placement(m, localPlaces, d);
        const result = commandery(m, r, localPlaces, band, names.get(id) ?? id, d);
        food.add(result.food);
        income.add(result.income);
    }
    m.measure('Food', food, 0);
    m.maximize(income);
}
