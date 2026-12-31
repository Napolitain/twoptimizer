import { Model, lookup } from './model';
import { shogun, type Shogun } from './shogun';
import { rome, type Rome } from './rome';
import { three, type Three } from './three';
import { attila, type Attila } from './attila';
import { restrictions } from './placements';
import { holdings, type Request, type Catalog, type Pair, type Campaign } from './types';
export type Pack = Shogun | Rome | Three | Attila;
export const references = new Set(['coastal', 'inland', 'grain']);
function numeric(value: number, min: number, max: number, name: string, whole = false) {
    if (
        !Number.isFinite(value) ||
        value < min ||
        value > max ||
        (whole && !Number.isInteger(value))
    )
        throw Error('Check ' + name);
}
function validateOptions(r: Request, d: Pack) {
    if (r.seconds !== null) numeric(r.seconds, 0.001, Infinity, 'time limit');
    if (r.workers !== null) numeric(r.workers, 1, 128, 'threads', true);
    if (r.game === 'shogun2') {
        numeric(r.tax, 0, 100, 'tax');
        numeric(r.town_wealth, 0, Infinity, 'town wealth');
    }
    if (r.game === 'attila') validateAttila(r, d as Attila);
    if (r.game === 'three_kingdoms') {
        const o = r.three_kingdoms;
        numeric(o.population, 0, 10000000, 'population', true);
        numeric(o.corruption_percent, 0, 100, 'corruption', true);
        numeric(o.minimum_order, -1000, 1000, 'minimum order', true);
        numeric(o.order_offset, -1000, 1000, 'order offset', true);
        numeric(o.external_food, -Infinity, Infinity, 'external food', true);
        if (o.city_level !== null) numeric(o.city_level, 1, 10, 'city level', true);
        for (const k of o.external_resources)
            if (!(d as Three).resources.includes(k)) throw Error('Unknown resource · ' + k);
    }
}
function validateAttila(r: Request, d: Attila) {
    numeric(r.fertility, 0, Infinity, 'fertility');
    numeric(r.attila.city_level, 1, 4, 'city level', true);
    numeric(r.attila.building_level, 1, 4, 'building level', true);
    numeric(r.attila.seed, -2147483648, 2147483647, 'seed', true);
    if (r.constraints.minimum_religious_influence !== null)
        numeric(r.constraints.minimum_religious_influence, 0, Infinity, 'influence');
    const sites = new Set(d.sites.filter((s) => holdings(r).includes(s.province)).map((s) => s.id));
    for (const entry of r.attila.region_fertility) {
        numeric(entry.value, 0, Infinity, 'region fertility');
        if (!sites.has(entry.region)) throw Error('Fertility needs a selected region');
    }
    validateCampaign(r, sites, d);
}
function validateCampaign(r: Request, sites: Set<string>, d: Attila) {
    const c = r.attila.campaign;
    const keys = new Set([
        'adjacency',
        'provinces',
        'regions',
        'campaign',
        'conditional_targets',
        'external_effects',
        'base_tariffs',
        'resource_prices',
        'resource_demand',
        'targets',
        'projects',
        'project_budget',
        'faction_traits',
        'technology_effects',
        'religion_traits',
        'building_rules',
    ]);
    for (const key of Object.keys(c))
        if (!keys.has(key)) throw Error('Unknown campaign field · ' + key);
    validateAreas(r, sites, d);
    validateDetails(r, sites, d);
    validateValues(c);
}
function validateAreas(r: Request, sites: Set<string>, d: Attila) {
    const c = r.attila.campaign;
    for (const id of Object.keys(c.provinces ?? {}))
        if (!holdings(r).includes(id)) throw Error('Unselected province · ' + id);
    for (const id of Object.keys(c.regions ?? {}))
        if (!sites.has(id)) throw Error('Unselected region · ' + id);
    for (const rule of c.building_rules ?? [])
        for (const id of rule.buildings) lookup(d.buildings, id);
}
function resolve(r: Request, c: Catalog, ids: Set<string>) {
    if (r.joint && r.game === 'rome2' && [...ids].some((id) => references.has(id)))
        throw Error('Only named provinces can be joined');
    if (!r.joint || ids.size === 1 || r.game === 'shogun2') return null;
    if (r.adjacency === null) return automaticBorders(r, c, ids);
    return checkPairs(r.adjacency, ids);
}
function automaticBorders(r: Request, c: Catalog, ids: Set<string>): Pair[] {
    if (r.game === 'three_kingdoms') {
        if (r.three_kingdoms.corruption_percent > 0)
            throw Error('Supply explicit commandery borders when corruption is nonzero.');
        return [];
    }
    return c.borders.filter(([a, b]) => ids.has(a) && ids.has(b));
}
function checkPairs(edges: Pair[], ids: Set<string>) {
    const seen = new Set<string>();
    for (const [a, b] of edges) {
        const edge = [a, b].sort().join('|');
        if (a === b || !ids.has(a) || !ids.has(b) || seen.has(edge))
            throw Error('Borders must connect distinct selected neighbors once');
        seen.add(edge);
    }
    return edges;
}
function selection(c: Catalog, r: Request) {
    const names = new Map(c.choices.provinces.map(([label, id]) => [id, label]));
    const ids = new Set(holdings(r));
    if (!ids.size || ids.size !== holdings(r).length || [...ids].some((id) => !names.has(id)))
        throw Error('Choose distinct campaign provinces');
    if (ids.size > 1 && !r.joint) throw Error('Separate holdings must be expanded before solving');
    if (c.id !== r.game || !Object.hasOwn(c.packs, r.faction))
        throw Error('Invalid game or faction');
    if (!c.choices.research.some(([, id]) => id === r.research))
        throw Error('Unknown research setting');
    return { names, ids };
}
export function compile(c: Catalog, r: Request, d: Pack) {
    const { names, ids } = selection(c, r);
    validateOptions(r, d);
    const request = { ...r, adjacency: resolve(r, c, ids) };
    const m = new Model(r.algorithm === 'highs');
    switch (r.game) {
        case 'shogun2':
            shogun(m, request, d as Shogun, names);
            break;
        case 'rome2':
            rome(m, request, d as Rome, names, c.regions);
            break;
        case 'three_kingdoms':
            three(m, request, d as Three, names);
            break;
        case 'attila':
            attila(m, request, d as Attila, names);
            break;
    }
    restrictions(m, r, d.buildings);
    return m;
}
export function jobs(r: Request, ids: string[], factions: string[], compare: boolean) {
    const queue: Request[] = [];
    for (const faction of factions) {
        for (const group of r.joint ? [ids] : ids.map((id) => [id])) {
            const province = group[0];
            if (!province) throw Error('Choose at least one province');
            const job = { ...r, faction, province, provinces: group.length > 1 ? group : null };
            queue.push(job);
            if (compare) queue.push(relaxed(job));
        }
    }
    return queue;
}
function relaxed(r: Request): Request {
    const constraints = {
        ...r.constraints,
        required_buildings: [],
        forbidden_buildings: [],
        minimum_religious_influence: null,
    };
    if (r.game === 'rome2')
        return { ...r, constraints, comparison_candidates: r.constraints.required_buildings };
    return { ...r, constraints };
}
export function pairs(input: string): Pair[] | null {
    if (!input.trim()) return null;
    const value: unknown = JSON.parse(input);
    if (
        !Array.isArray(value) ||
        !value.every(
            (p: unknown) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every((id: unknown) => typeof id === 'string'),
        )
    )
        throw Error('Expected pairs of province identifiers');
    return value as Pair[];
}

function validateDetails(r: Request, sites: Set<string>, d: Attila) {
    const c = r.attila.campaign;
    const areas = new Set(holdings(r));
    if (c.adjacency && r.adjacency !== null)
        throw Error('Choose either a directed campaign map or border pairs');
    for (const [id, neighbors] of Object.entries(c.adjacency ?? {})) {
        if (
            !areas.has(id) ||
            !Array.isArray(neighbors) ||
            neighbors.some((k) => k === id || !areas.has(k))
        )
            throw Error('Invalid directed border');
    }
    for (const target of c.targets ?? []) checkTarget(target, sites, areas);
    validateProjects(c, d, sites);
}
function checkTarget(
    t: NonNullable<Campaign['targets']>[number],
    sites: Set<string>,
    areas: Set<string>,
) {
    const targets = lookup(
        { region: sites, province: areas, faction: new Set(['faction']) },
        t.scope,
    );
    if (!targets.has(t.target ?? 'faction')) throw Error('Unknown metric target');
    numeric(t.value, -Infinity, Infinity, 'metric target');
}
function validateProjects(c: Campaign, d: Attila, sites: Set<string>) {
    for (const job of c.projects ?? []) {
        numeric(job.base_cost, 0, Infinity, 'project cost');
        if (!sites.has(job.region)) throw Error('Unselected project region');
    }
    for (const resource of [c.resource_prices, c.resource_demand]) {
        for (const [name, value] of Object.entries(resource ?? {})) {
            if (!d.metrics.includes('resource:' + name)) throw Error('Unknown resource · ' + name);
            numeric(value, 0, Infinity, 'resource');
        }
    }
    numeric(c.project_budget ?? 0, 0, Infinity, 'project budget');
}
function validateValues(c: Campaign) {
    for (const v of Object.values(c.provinces ?? {}))
        validateNumbers(v, [
            'corruption_percent',
            'tax_percent',
            'immigration_order',
            'religious_order',
            'public_order',
            'food',
            'minimum_food',
            'minimum_public_order',
        ]);
    for (const { wealth_percent, ...v } of Object.values(c.regions ?? {})) {
        validateNumbers(v, ['immigration_wealth', 'food', 'sanitation', 'minimum_sanitation']);
        validateNumbers(wealth_percent ?? {}, [
            'all',
            'agriculture',
            'livestock',
            'industry',
            'culture',
            'commerce',
            'maritime',
            'subsistence',
        ]);
    }
    validateCampaignCounts(c);
}
function validateCampaignCounts(c: Campaign) {
    numeric(c.base_tariffs ?? 0, 0, Infinity, 'base tariffs');
    numeric(c.campaign?.active_trade_routes ?? 0, 0, Infinity, 'trade routes', true);
    numeric(c.campaign?.province_capitals_held ?? 0, 0, Infinity, 'province capitals', true);
}
function validateNumbers(values: Record<string, number>, keys: string[]) {
    for (const [k, v] of Object.entries(values)) {
        if (!keys.includes(k)) throw Error('Unknown campaign field · ' + k);
        numeric(v, -Infinity, Infinity, k);
    }
}
