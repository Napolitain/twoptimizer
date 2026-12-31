import { Expr, Model, at, lookup, sum, times } from './model';
import { adjacent, choices, count, groups, Fields, type Choice } from './placements';
import {
    holdings,
    type Building,
    type Request,
    type Effect,
    type Site,
    type Campaign,
    type Target,
} from './types';
interface Settlement extends Site {
    major: boolean;
    port: boolean;
    resource: string;
    capacity: number;
    options: string[];
}
interface Stage extends Building {
    primary: boolean;
    port: boolean;
    faiths: string[];
    requirements: string[][];
    upkeep: number;
    effects: Effect[];
    raw: Effect[] | null;
}
interface Tech {
    disables: string[];
    effects: Effect[];
}
export interface Attila {
    sites: Settlement[];
    buildings: Record<string, Stage>;
    faiths: Record<string, Effect[]>;
    faithKeys: Record<string, string>;
    church: Record<string, string>;
    technology: Record<string, Tech>;
    fixed: Effect[];
    capitals: boolean;
    traits: [string, number][];
    rules: Record<string, Pick<Effect, 'kind' | 'categories'>>;
    scopes: Record<string, string>;
    metrics: string[];
}
interface Place {
    s: Settlement;
    rows: Choice<Stage>[];
    fields: Fields;
}
interface Source {
    place: Place;
    e: Effect;
    x: Expr;
}
interface Context {
    m: Model;
    r: Request;
    d: Attila;
    c: Campaign;
    places: Place[];
    provinces: Map<string, Fields>;
    metrics: Source[];
    tariffs: Expr;
}
function research(r: Request, d: Attila) {
    const o = r.attila;
    const selected = o.technologies ?? (r.research === 'all' ? Object.keys(d.technology) : []);
    const enabled = o.campaign.technology_effects !== false;
    const disabled = new Set(
        enabled ? selected.flatMap((k) => lookup(d.technology, k).disables) : [],
    );
    const active = new Set(selected.filter((k) => !disabled.has(k)));
    const effects = enabled ? [...active].flatMap((k) => lookup(d.technology, k).effects) : [];
    const available = (b: Stage) =>
        b.requirements.every((options) =>
            o.technologies === null && r.research === 'all'
                ? !options.length || options.some((k) => !disabled.has(k))
                : options.some((k) => active.has(k)),
        );
    return { available, effects };
}
function valid(r: Request, b: Stage, id: string) {
    if (b.primary && b.level < r.attila.city_level) return false;
    if (b.level < r.attila.building_level) return false;
    if (id.includes('military') && !r.attila.military) return false;
    return !b.faiths.length || b.faiths.includes(r.religion);
}
function place(m: Model, r: Request, d: Attila, s: Settlement, tech: ReturnType<typeof research>) {
    const ids = s.options.filter((id) => {
        const b = lookup(d.buildings, id);
        return valid(r, b, id) && tech.available(b);
    });
    const rows = choices(m, s, d.buildings, ids);
    groups(m, rows);
    m.constrain(count(rows), 0, s.capacity);
    m.constrain(
        count(rows, (b) => Number(b.primary)),
        1,
        1,
    );
    if (s.port)
        m.constrain(
            count(rows, (b) => Number(b.port)),
            1,
            1,
        );
    const church = d.church[r.religion];
    const resource = s.resource.includes('religion') && church ? church : s.resource;
    const mandatory = resource === 'spice' || resource === church;
    const special = rows.filter(
        ({ id }) =>
            id.includes(resource) && (id.includes('resource') || resource.includes('religion')),
    );
    m.constrain(count(special), Number(mandatory), 1);
    return { s, rows, fields: new Fields() };
}
function conditional(ctx: Context, e: Effect, id: string) {
    return ctx.c.conditional_targets?.[e.id ?? '']?.[id] ?? [];
}
function neighbor(ctx: Context, id: string, to: string) {
    const map = ctx.c.adjacency;
    if (map) return map[id]?.includes(to) ?? false;
    return adjacent(ctx.r, id, to);
}
function recipients(ctx: Context, { place, e }: Source) {
    const id = place.s.province;
    if (e.kind === 'conditional_fertility_food' || e.scope === 'conditional') {
        const targets = conditional(ctx, e, id);
        return ctx.places.filter((p) => targets.includes(p.s.province));
    }
    switch (e.scope) {
        case 'building':
        case 'region':
            return [place];
        case 'province':
            return ctx.places.filter((p) => p.s.province === id);
        case 'adjacent':
            return ctx.places.filter((p) => neighbor(ctx, id, p.s.province));
        case 'faction':
            return ctx.places;
        default:
            return [];
    }
}
function distribute(ctx: Context, source: Source) {
    const { x, e } = source;
    if (e.kind === 'metric') {
        ctx.metrics.push(source);
        return;
    }
    if (e.kind === 'tariff_percent' && e.scope === 'faction') ctx.tariffs.add(x, e.value);
    if (e.kind === 'wealth_percent' && e.scope === 'building') return;
    const provinces = new Set<string>();
    for (const p of recipients(ctx, source)) {
        p.fields.put(e, x);
        if (!provinces.has(p.s.province)) {
            ctx.provinces.get(p.s.province)?.put(e, x);
            provinces.add(p.s.province);
        }
    }
}
function stages(c: Campaign, b: Stage) {
    return c.faction_traits === false && b.raw ? b.raw : b.effects;
}
function fixed(ctx: Context, tech: Effect[]) {
    const { d, r, c } = ctx;
    const effects =
        c.religion_traits === false ? [...tech] : [...tech, ...lookup(d.faiths, r.religion)];
    if (c.faction_traits !== false) {
        const capitals = c.campaign?.province_capitals_held ?? ctx.provinces.size;
        if (capitals < ctx.provinces.size) throw Error('Capital count below selected holding');
        for (const e of d.fixed)
            effects.push(d.capitals && e.kind === 'sanitation' ? { ...e, value: capitals } : e);
    }
    return effects;
}
function setup(ctx: Context, tech: Effect[]) {
    const { d, c, places } = ctx;
    const first = at(places, 0);
    for (const e of fixed(ctx, tech)) distribute(ctx, { place: first, e, x: new Expr(1) });
    for (const record of c.external_effects ?? []) {
        const place = region(ctx, record.region);
        const e = {
            ...lookup(d.rules, record.effect),
            id: record.effect,
            value: record.amount,
            scope: lookup(d.scopes, record.scope),
        };
        distribute(ctx, { place, e, x: new Expr(1) });
    }
    for (const p of places)
        for (const { x, b } of p.rows)
            for (const e of stages(c, b)) distribute(ctx, { place: p, e, x });
}
function region(ctx: Context, id: string) {
    const p = ctx.places.find((item) => item.s.id === id);
    if (!p) throw Error('Unselected region · ' + id);
    return p;
}
function trait(ctx: Context, key: string) {
    return ctx.c.faction_traits !== false && ctx.d.traits.some((t) => t[0] === key);
}
function bonus(ctx: Context, key: string) {
    return trait(ctx, key) ? ctx.d.traits.reduce((n, t) => n + (t[0] === key ? t[1] : 0), 0) : 0;
}
function wealth(ctx: Context, p: Place, fertility: Expr) {
    const { m, c } = ctx;
    const f = p.fields;
    const input = c.regions?.[p.s.id] ?? {};
    const result = times(
        m.positive(f.get('immigration_wealth_percent').add(100)),
        (input.immigration_wealth ?? 0) / 100,
    );
    const categories = new Set([...f.categories('wealth'), ...f.categories('fertility_wealth')]);
    for (const category of categories) {
        const base = f
            .get('wealth', category)
            .add(m.product(f.get('fertility_wealth', category), fertility));
        const external = (input.wealth_percent?.all ?? 0) + (input.wealth_percent?.[category] ?? 0);
        const rate = f.get('wealth_percent', category).add(100 + external);
        result.add(m.product(base, rate), 0.01);
        result.add(selfBonus(c, p, category, fertility, m));
    }
    return result;
}
function selfBonus(c: Campaign, p: Place, category: string, fertility: Expr, m: Model) {
    const result = new Expr();
    for (const { b, x } of p.rows) {
        const effects = stages(c, b).filter((e) => e.categories.includes(category));
        const rate = effects
            .filter((e) => e.kind === 'wealth_percent' && e.scope === 'building')
            .reduce((n, e) => n + e.value, 0);
        if (!rate) continue;
        for (const e of effects) {
            if (e.kind === 'wealth') result.add(x, (e.value * rate) / 100);
            if (e.kind === 'fertility_wealth')
                result.add(m.product(x, fertility), (e.value * rate) / 100);
        }
    }
    return result;
}
function local(ctx: Context, p: Place) {
    const { r, c, m } = ctx;
    const f = p.fields;
    const input = c.regions?.[p.s.id] ?? {};

    const base =
        r.attila.region_fertility.find((item) => item.region === p.s.id)?.value ?? r.fertility;
    const fertility = f.get('fertility').add(base);
    const food = f
        .get('food')
        .add(input.food ?? 0)
        .add(f.get('food_consumption'), -1);
    food.add(
        m.product(f.get('fertility_food').add(f.get('conditional_fertility_food')), fertility),
    );
    if (trait(ctx, 'poor_fertility_food') && c.campaign?.poor_fertility_regions?.includes(p.s.id))
        food.add(15);
    sanitation(ctx, p);
    return { food, income: net(ctx, p, fertility) };
}
function sanitation(ctx: Context, p: Place) {
    const { m, c } = ctx;
    const f = p.fields;
    const input = c.regions?.[p.s.id] ?? {};
    const sanitation = f
        .get('sanitation')
        .add(input.sanitation ?? 0)
        .add(f.get('squalor'), -1);
    m.measure(p.s.name + ' · Sanitation', sanitation, input.minimum_sanitation ?? 1);
}
function net(ctx: Context, p: Place, fertility: Expr) {
    const { m, c } = ctx;
    const f = p.fields;
    const province = c.provinces?.[p.s.province];
    const tax = m.positive(f.get('tax_percent').add(province?.tax_percent ?? 100));
    const corruption = times(
        m.positive(f.get('corruption_percent').add(100)),
        province?.corruption_percent ?? 0,
    );
    const retention = m.positive(new Expr(10000).add(corruption, -1));
    const income = times(m.product(m.product(wealth(ctx, p, fertility), tax), retention), 1e-6);
    income.add(
        count(p.rows, (b) => b.upkeep),
        -1,
    );
    return income;
}
function province(ctx: Context, id: string, f: Fields, name: string) {
    const { c, m } = ctx;
    const input = c.provinces?.[id] ?? {};
    const food = new Expr(input.food ?? 0),
        income = new Expr();
    if (trait(ctx, 'trade_food'))
        food.add(Math.min(150, 30 * (c.campaign?.active_trade_routes ?? 0)));
    const order = publicOrder(m, f, input);
    for (const p of ctx.places.filter((p) => p.s.province === id)) {
        const result = local(ctx, p);
        food.add(result.food);
        income.add(result.income);
    }
    m.measure(name + ' · Food', food, input.minimum_food ?? 0);
    m.measure(name + ' · Order', order, input.minimum_public_order ?? 0);
    m.measure(name + ' · Income', income);
    return { food, income };
}
function publicOrder(m: Model, f: Fields, input: Record<string, number>) {
    const order = f.get('public_order').add(input.public_order ?? 0);
    for (const key of ['religious_order', 'immigration_order']) {
        order.add(m.positive(f.get(key + '_percent').add(100)), (input[key] ?? 0) / 100);
    }
    return order;
}
function metric(ctx: Context, t: Target) {
    const key = t.metric;
    if (!ctx.d.metrics.includes(key)) throw Error('Unsupported metric · ' + key);
    const faith = lookup(ctx.d.faithKeys, ctx.r.religion);
    const state = 'religion:' + ({ eastern: 'church_east', tengris: 'tengri' }[faith] ?? faith);
    const keys = new Set([key]);
    if (key === state || key === 'religion:state') {
        keys.add(state);
        keys.add('religion:state');
    }
    const result = new Expr();
    for (const source of ctx.metrics) {
        if (!source.e.categories.some((k) => keys.has(k))) continue;
        const hits = recipients(ctx, source).filter(
            (p) =>
                t.scope === 'faction' ||
                (t.scope === 'region' ? p.s.id : p.s.province) === t.target,
        );
        result.add(source.x, source.e.value * multiplier(key, hits));
    }
    return key.startsWith('agent_enable:') ? cap(ctx.m, ctx.m.positive(result), 1) : result;
}
function multiplier(metric: string, hits: Place[]) {
    if (metric.startsWith('research_') || metric.startsWith('agent_cap:'))
        return Number(hits.length > 0);
    if (metric.startsWith('religion:') || metric.startsWith('resource:') || metric === 'roads')
        return hits.length;
    return new Set(hits.map((p) => p.s.province)).size;
}
function cap(m: Model, x: Expr, n: number) {
    return new Expr(n).add(m.positive(new Expr(n).add(x, -1)), -1);
}
function extras(ctx: Context) {
    const { c, m } = ctx;
    const trade = times(sum(ctx.tariffs, 100), (c.base_tariffs ?? 0) / 100);
    for (const [key, price] of Object.entries(c.resource_prices ?? {})) {
        const amount = m.positive(
            metric(ctx, { scope: 'faction', metric: 'resource:' + key, value: 0 }),
        );
        const demand = c.resource_demand?.[key];
        trade.add(demand === undefined ? amount : cap(m, amount, demand), price);
    }
    return nonTax(ctx, trade);
}
function nonTax(ctx: Context, trade: Expr) {
    const c = ctx.c;
    const income = times(trade, 1 + bonus(ctx, 'trade_income_percent') / 100);
    income.add((c.campaign?.base_tribute ?? 0) * (1 + bonus(ctx, 'tribute_percent') / 100));
    if (trait(ctx, 'peace_subsidy') && c.campaign?.at_peace_with_sassanids) income.add(500);
    return income;
}
function projects(ctx: Context) {
    const total = new Expr();
    for (const job of ctx.c.projects ?? []) {
        const change = projectModifiers(ctx, job);
        total.add(ctx.m.positive(change.add(100)), job.base_cost / 100);
    }
    ctx.m.measure('Project cost', total);
    if (ctx.c.project_budget !== undefined) ctx.m.constrain(total, -Infinity, ctx.c.project_budget);
}
function limits(ctx: Context) {
    const { m, c, r } = ctx;
    const targets = [...(c.targets ?? [])];
    const minimum = r.constraints.minimum_religious_influence;
    if (minimum !== null)
        for (const id of holdings(r))
            targets.push({
                metric: 'religion:state',
                target: id,
                scope: 'province',
                value: minimum,
            });
    for (const t of targets)
        m.measure(t.metric + ' · ' + (t.target ?? t.scope), metric(ctx, t), t.value);
    buildingLimits(m, c);
}
function buildingLimits(m: Model, c: Campaign) {
    for (const rule of c.building_rules ?? []) {
        const expr = new Expr();
        for (const [i, b] of m.decisions) {
            if (!rule.buildings.includes(b.id)) continue;
            if (rule.regions && !rule.regions.includes(b.site)) m.constrain(mono(i), 0, 0);
            expr.terms.set(i, 1);
        }
        m.constrain(expr, rule.minimum, rule.maximum);
    }
}
function mono(i: number) {
    const x = new Expr();
    x.terms.set(i, 1);
    return x;
}
export function attila(m: Model, r: Request, d: Attila, names: Map<string, string>) {
    const tech = research(r, d);
    const provinces = new Map(holdings(r).map((k) => [k, new Fields()]));
    const places = d.sites
        .filter((s) => provinces.has(s.province))
        .map((s) => place(m, r, d, s, tech));
    const ctx: Context = {
        r,
        d,
        m,
        c: r.attila.campaign,
        places,
        provinces,
        metrics: [],
        tariffs: new Expr(),
    };
    setup(ctx, tech.effects);
    projects(ctx);
    limits(ctx);
    const income = extras(ctx),
        food = new Expr();
    for (const [id, f] of provinces) {
        const result = province(ctx, id, f, names.get(id) ?? id);
        income.add(result.income);
        food.add(result.food);
    }
    m.measure('Food', food);
    m.maximize(income);
}

function projectModifiers(ctx: Context, job: NonNullable<Campaign['projects']>[number]) {
    const f = region(ctx, job.region).fields;
    const change = f.get(job.conversion ? 'conversion_cost_percent' : 'construction_percent');
    if (job.main_settlement)
        change.add(bonus(ctx, job.conversion ? 'main_conversion' : 'main_construction'));
    if (!job.conversion) {
        if (job.sanitation) change.add(f.get('sanitation_cost_percent'));
        const kind = job.main_settlement ? 'main' : job.category;
        if (kind) change.add(f.get('project_cost_percent', kind));
        if (kind === 'agriculture' || kind === 'industry')
            change.add(f.get('project_cost_percent', 'industry_agriculture'));
    }
    return change;
}
