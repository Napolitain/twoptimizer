import { Expr, Model, lookup, times } from './model';
import { adjacent, choices, count, groups, Fields } from './placements';
import { holdings, type Building, type Request, type Effect, type Site } from './types';
interface Settlement extends Site {
    port: boolean;
    major: boolean;
    capacity: number;
    roles: Record<string, string>;
}
interface Structure extends Building {
    effects: Effect[];
}
interface Profile {
    fixed: Effect[];
    parties: Record<string, Effect[]>;
}
export interface Rome {
    sites: Settlement[];
    buildings: Record<string, Structure>;
    profiles: Record<string, Profile | string>;
    bonuses: (Effect & { province: string })[];
}
const economic = new Set([
    'wealth',
    'wealth_percent',
    'tax_percent',
    'order',
    'food',
    'income_flat',
]);
function placement(m: Model, r: Request, d: Rome, site: Settlement) {
    const retained = [...r.constraints.required_buildings, ...(r.comparison_candidates ?? [])];
    const ids = Object.keys(site.roles).filter(
        (id) =>
            retained.includes(id) ||
            lookup(d.buildings, id).effects.some((e) => economic.has(e.kind)),
    );
    const primary = ids.filter((id) => site.roles[id] === 'primary');
    const level = Math.max(...primary.map((id) => lookup(d.buildings, id).level));
    const available = ids.filter(
        (id) =>
            site.roles[id] !== 'primary' ||
            lookup(d.buildings, id).level === level ||
            retained.includes(id),
    );
    const rows = choices(m, site, d.buildings, available);
    const port = Number(site.port);
    m.constrain(
        count(rows, (_, id) => Number(site.roles[id] === 'primary')),
        1,
        1,
    );
    m.constrain(
        count(rows, (_, id) => Number(site.roles[id] === 'port')),
        port,
        port,
    );
    const ordinary = rows.filter((row) => site.roles[row.id] === 'ordinary');
    m.constrain(count(ordinary), 0, site.capacity);
    groups(m, ordinary);
    return rows;
}
interface Territory {
    fields: Fields;
    size: number;
    id: string;
}
function applies(r: Request, e: Effect, source: string, dest: string) {
    if (e.kind === 'income_flat') return source === dest;
    if (e.scope === 'adjacent') return adjacent(r, source, dest);
    return source === dest || e.scope === 'faction';
}
function distribute(territories: Territory[], r: Request, site: Settlement, x: Expr, e: Effect) {
    for (const t of territories) {
        if (!applies(r, e, site.province, t.id)) continue;
        t.fields.put(e, x, e.perSite && e.kind === 'food' ? t.size : 1);
        if (!site.major && e.kind === 'wealth') t.fields.put({ ...e, kind: 'minor' }, x);
    }
}
function fixed(m: Model, r: Request, d: Rome, territories: Territory[]) {
    const profile = lookup(d.profiles, r.research);
    if (typeof profile === 'string') throw Error(profile);
    const parties = new Expr();
    for (const [id, effects] of Object.entries(profile.parties)) {
        const x = m.variable();
        m.measure('Party ' + id, x);
        parties.add(x);
        for (const t of territories) for (const e of effects) t.fields.put(e, x);
    }
    m.constrain(parties, 1, 1);
    const bonuses = d.bonuses.filter((b) => r.world_bonuses && holdings(r).includes(b.province));
    for (const t of territories) {
        for (const e of profile.fixed) t.fields.put(e, new Expr(1));
        for (const e of bonuses)
            if (e.scope !== 'province' || e.province === t.id) t.fields.put(e, new Expr(1));
    }
}
function localIncome(m: Model, f: Fields) {
    const wealth = new Expr();
    for (const k of f.categories('wealth')) {
        wealth.add(m.product(f.get('wealth', k), f.get('wealth_percent', k).add(100)));
        wealth.add(m.product(f.get('minor', k), f.get('minor_wealth_percent')));
    }
    const tax = f
        .get('tax_percent')
        .add(100)
        .add(m.positive(f.get('corruption_percent')), -1);
    return times(m.product(wealth, tax), 1 / 10000).add(f.get('income_flat'));
}
export function rome(
    m: Model,
    r: Request,
    d: Rome,
    names: Map<string, string>,
    regions: Record<string, { name: string }>,
) {
    const sites = d.sites.filter((s) => holdings(r).includes(s.province));
    const territories = holdings(r).map((id) => ({
        id,
        fields: new Fields(),
        size: sites.filter((s) => s.province === id).length,
    }));
    fixed(m, r, d, territories);
    for (const s of sites) {
        const site = { ...s, name: regions[s.id]?.name ?? s.id };
        for (const { b, x } of placement(m, r, d, site)) {
            for (const e of b.effects) distribute(territories, r, site, x, e);
        }
    }
    const food = new Expr(),
        income = new Expr();
    for (const { id, fields: f, size } of territories) {
        const name = names.get(id) ?? id;
        const local = localIncome(m, f);
        m.measure(name + ' · Order', f.get('order').add(f.get('own_culture_order')), 0);
        m.measure(name + ' · Income', local);
        income.add(local);
        food.add(f.get('food'))
            .add(f.get('food_per_provinces'))
            .add(f.get('food_per_regions'), size);
    }
    m.measure('Food', food, 0);
    m.maximize(income);
}
