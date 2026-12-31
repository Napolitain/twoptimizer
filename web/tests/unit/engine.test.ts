/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CpSat } from 'cp-sat-wasm';
import init from 'highs';
import { compile, jobs, pairs, references, type Pack } from '../../src/lib/compile';
import { defaults, type Catalog } from '../../src/lib/types';
import { cp, highs } from '../../src/solver';
import { report, csv } from '../../src/results';
function load(name: string): unknown {
    return JSON.parse(readFileSync('public/data/' + name, 'utf8'));
}
const { games } = load('index.json') as { games: Catalog[] };
function setup(game: string) {
    const c = games.find((item) => item.id === game);
    if (!c) throw Error('Missing fixture');
    const r = defaults(c);
    r.seconds = 8;
    const d = load(String(c.packs[r.faction])) as Pack;
    return { c, r, d };
}
for (const [game, expected] of Object.entries({
    shogun2: 4318.16,
    three_kingdoms: 627.75,
    attila: 24140.375,
    rome2: 9733.8,
})) {
    test(
        game,
        async () => {
            const { c, r, d } = setup(game);
            if (game === 'rome2') r.province = 'rome_main_italia';
            const m = compile(c, r, d);
            const result = await cp(CpSat, m, r, new AbortController().signal, () => undefined);
            const summary = report(c, r, m, result, 0, 0, false, false);
            expect(summary.buildings.length).toBeGreaterThan(0);
            expect(csv([summary])).toContain(summary.faction);
            expect(summary.solver.bound).toBeGreaterThanOrEqual(summary.income ?? 0);
            expect(summary.income).toBeCloseTo(expected, 5);
        },
        20000,
    );
}
test('HiGHS', async () => {
    const { c, r, d } = setup('shogun2');
    r.algorithm = 'highs';
    const m = compile(c, r, d);
    const result = highs(await init(), m, r);
    expect(m.validate(result.values, result.objective)).toBeCloseTo(4318.16);
});

test('joint Owari and Mikawa share food, with no duplicate clamp on wealth', async () => {
    const { c, r, d } = setup('shogun2');
    r.joint = true;
    r.provinces = [r.province, 'jap_mikawa'];
    const m = compile(c, r, d);
    const result = await cp(CpSat, m, r, new AbortController().signal, () => undefined);
    expect(m.validate(result.values, result.objective)).toBeCloseTo(5497.49);
    expect(() => m.validate(result.values, result.objective + 1)).toThrow();
    expect(() => m.validate([], result.objective)).toThrow();
    const bad = result.values.map(() => 0);
    expect(() => m.validate(bad, result.objective)).toThrow();
});
test('building requirements, comparison expansion and incompatible faith', () => {
    const { c, r, d } = setup('shogun2');
    r.constraints.shogun_religion = 'christian';
    r.constraints.nanban_contact = true;
    r.research = 'none';
    r.faction = 'otomo';
    r.tax = 0;
    r.town_wealth = 99.5;
    r.soil = 'barren';
    const first = Array.from(compile(c, r, d).decisions.values())[0]?.id ?? '';
    r.constraints.required_buildings = [first];
    const m = compile(c, r, d);
    expect(m.rows.some((row) => row.lo === 1)).toBe(true);
    const batch = jobs(r, [r.province, 'jap_mikawa'], [r.faction, 'oda'], true);
    expect(batch).toHaveLength(8);
    expect(batch[1]?.constraints).toMatchObject({
        required_buildings: [],
        nanban_contact: true,
        shogun_religion: 'christian',
    });
    r.constraints.forbidden_buildings = [first];
    expect(() => compile(c, r, d)).toThrow(/Conflicting/);
    r.constraints.required_buildings = [];
    expect(compile(c, r, d).rows.some((row) => row.hi === 0)).toBe(true);
    r.constraints.shogun_religion = 'ikko';
    expect(() => compile(c, r, d)).toThrow(/Unavailable/);
});
test('Rome profiles, borders and reserved baseline candidates', () => {
    const { c, r, d } = setup('rome2');
    r.joint = true;
    expect(() => compile(c, r, d)).toThrow(/named/);
    r.provinces = ['rome_main_italia', 'rome_main_aegyptos'];
    r.constraints.required_buildings = ['rome_city_1'];
    const cases = jobs(r, r.provinces, [r.faction], true);
    expect(cases).toHaveLength(2);
    expect(cases[1]?.comparison_candidates).toEqual(['rome_city_1']);
    expect(compile(c, r, d).vars.length).toBeGreaterThan(0);
    r.adjacency = [['rome_main_italia', 'rome_main_aegyptos']];
    r.world_bonuses = false;
    expect(compile(c, r, d).vars.length).toBeGreaterThan(0);
    r.research = 'public';
    expect(() => compile(c, r, d)).toThrow(/incomplete/);
    r.adjacency.push(['rome_main_aegyptos', 'rome_main_italia']);
    expect(() => compile(c, r, d)).toThrow(/Borders/);
    expect(pairs(' ')).toBeNull();
    expect(pairs('[["a","b"]]')).toEqual([['a', 'b']]);
    expect(() => pairs('[["a"]]')).toThrow();
    expect(() => pairs('null')).toThrow();
});
test('Three Kingdoms custom joint snapshot and explicit incomplete borders', () => {
    const { c, r, d } = setup('three_kingdoms');
    r.joint = true;
    r.provinces = [r.province, '3k_main_province_changan'];
    r.research = 'all';
    Object.assign(r.three_kingdoms, {
        city_level: 6,
        corruption_percent: 15,
        capital_commandery: r.province,
        include_leader_effects: false,
    });
    expect(() => compile(c, r, d)).toThrow(/borders/);
    r.adjacency = [[r.province, '3k_main_province_changan']];
    expect(compile(c, r, d).metrics.has('Food')).toBe(true);
    r.three_kingdoms.external_resources = ['unknown'];
    expect(() => compile(c, r, d)).toThrow(/resource/);
    r.three_kingdoms.population = 10000001;
    expect(() => compile(c, r, d)).toThrow(/population/);
});
test('regional Attila projects, resources, state faith, conditional recipients and limits', () => {
    const { c, r, d } = setup('attila');
    const region = 'att_reg_thracia_constantinopolis';
    const key = 'att_bld_all_industry_major_generic_1';
    r.joint = true;
    r.provinces = [r.province, 'att_prov_macedonia'];
    r.attila.region_fertility = [{ region, value: 2.5 }];
    r.attila.military = true;
    r.attila.campaign = {
        regions: {
            [region]: {
                food: 2,
                sanitation: 1,
                wealth_percent: { all: 1, culture: 5 },
                immigration_wealth: 20,
            },
        },
        provinces: { [r.province]: { corruption_percent: 10, public_order: 2, tax_percent: 80 } },
        targets: [
            { metric: 'roads', scope: 'region', target: region, value: 0 },
            { metric: 'research_percent', scope: 'faction', value: 0 },
        ],
        external_effects: [
            {
                effect: 'att_effect_sanitation_buildings',
                scope: 'region_to_region_own',
                amount: 3,
                region,
            },
        ],
        campaign: {
            province_capitals_held: 4,
            active_trade_routes: 3,
            base_tribute: 250,
            at_peace_with_sassanids: true,
        },
        projects: [
            { region, base_cost: 500, sanitation: true, category: 'industry' },
            { region, base_cost: 500, main_settlement: true, conversion: true },
            { region, base_cost: 300, main_settlement: true },
        ],
        base_tariffs: 8,
        resource_prices: { iron: 5, wine: 2 },
        resource_demand: { wine: 10 },
        project_budget: 5000,
        building_rules: [{ buildings: [key], regions: [region], maximum: 1 }],
        conditional_targets: {
            att_effect_food_production_fertility_neighbouring: {
                [r.province]: ['att_prov_macedonia'],
            },
        },
    };
    r.constraints.minimum_religious_influence = 0;
    const m = compile(c, r, d);
    expect(m.metrics.has('Project cost')).toBe(true);
    expect(m.metrics.has('religion:state · ' + r.province)).toBe(true);
    r.attila.campaign.faction_traits = false;
    r.attila.campaign.religion_traits = false;
    r.attila.campaign.technology_effects = false;
    r.attila.technologies = [];
    expect(compile(c, r, d).decisions.size).toBeLessThan(m.decisions.size);
    r.attila.campaign.campaign = { province_capitals_held: 0 };
    r.attila.campaign.faction_traits = true;
    expect(() => compile(c, r, d)).toThrow(/Capital/);
    r.attila.region_fertility = [{ region: 'wrong', value: 5 }];
    expect(() => compile(c, r, d)).toThrow(/selected/);
});
test('selection errors do not silently change a scenario', () => {
    const { c, r, d } = setup('shogun2');
    for (const change of [
        { tax: 101 },
        { workers: 0 },
        { province: 'unknown' },
        { provinces: [] },
        { provinces: [r.province, r.province] },
        { provinces: [r.province, 'jap_mikawa'] },
        { seconds: -1 },
        { faction: 'bad' },
        { research: 'random' },
    ]) {
        expect(() => compile(c, { ...r, ...change }, d)).toThrow();
    }
    r.constraints.required_buildings = ['not-a-building'];
    expect(() => compile(c, r, d)).toThrow();
});
test('compile full reference maps for both backends', () => {
    for (const c of games) {
        const { r, d } = setup(c.id);
        r.provinces = c.choices.provinces.map(([, id]) => id).filter((id) => !references.has(id));
        r.joint = true;
        const direct = compile(c, r, d);
        r.algorithm = 'highs';
        const linear = compile(c, r, d);
        expect(linear.products).toHaveLength(0);
        expect(linear.decisions.size).toEqual(direct.decisions.size);
        expect(linear.decisions.size).toBeGreaterThan(1000);
    }
}, 20000);
