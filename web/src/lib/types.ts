export type Pair = [string, string];
export type Game = 'shogun2' | 'attila' | 'rome2' | 'three_kingdoms';
export interface Region {
    province: string;
    name: string;
    x?: number;
    y?: number;
    polygon?: [number, number][];
}
export interface Catalog {
    id: Game;
    label: string;
    notes: string;
    defaults: Request;
    choices: { factions: Pair[]; provinces: Pair[]; research: Pair[] };
    regions: Record<string, Region>;
    borders: Pair[];
    packs: Record<string, string>;
}
export interface Rules {
    required_buildings: string[];
    forbidden_buildings: string[];
    minimum_religious_influence: number | null;
    shogun_religion: string | null;
    nanban_contact: boolean;
}
export interface ThreeOptions {
    city_level: number | null;
    population: number;
    corruption_percent: number;
    order_offset: number;
    minimum_order: number;
    external_food: number;
    capital_commandery: string | null;
    external_resources: string[];
    include_leader_effects: boolean;
}
export interface Request {
    game: Game;
    faction: string;
    province: string;
    algorithm: 'cp-sat' | 'highs';
    seconds: number | null;
    workers: number | null;
    research: string;
    fertility: number;
    religion: string;
    soil: string;
    town_wealth: number;
    tax: number;
    world_bonuses: boolean;
    provinces: string[] | null;
    joint: boolean;
    adjacency: Pair[] | null;
    comparison_candidates?: string[];
    constraints: Rules;
    three_kingdoms: ThreeOptions;
    attila: {
        city_level: number;
        building_level: number;
        military: boolean;
        campaign: Campaign;
        region_fertility: { region: string; value: number }[];
        technologies: string[] | null;
        seed: number;
    };
}
export interface Target {
    metric: string;
    scope: string;
    target?: string;
    value: number;
}
export interface Campaign {
    adjacency?: Record<string, string[]>;
    provinces?: Record<string, Record<string, number>>;
    regions?: Record<
        string,
        {
            food?: number;
            sanitation?: number;
            minimum_sanitation?: number;
            immigration_wealth?: number;
            wealth_percent?: Record<string, number>;
        }
    >;
    building_rules?: {
        buildings: string[];
        minimum?: number;
        maximum?: number;
        regions?: string[];
    }[];
    faction_traits?: boolean;
    technology_effects?: boolean;
    religion_traits?: boolean;
    targets?: Target[];
    conditional_targets?: Record<string, Record<string, string[]>>;
    projects?: {
        region: string;
        base_cost: number;
        sanitation?: boolean;
        conversion?: boolean;
        main_settlement?: boolean;
        category?: string;
    }[];
    project_budget?: number;
    campaign?: {
        province_capitals_held?: number;
        active_trade_routes?: number;
        base_tribute?: number;
        at_peace_with_sassanids?: boolean;
        poor_fertility_regions?: string[];
    };
    base_tariffs?: number;
    resource_prices?: Record<string, number>;
    resource_demand?: Record<string, number>;
    external_effects?: { region: string; effect: string; scope: string; amount: number }[];
}
export interface Building {
    name: string;
    chain: string;
    level: number;
}
export interface Effect {
    kind: string;
    value: number;
    categories: string[];
    scope: string;
    id?: string;
    perSite?: boolean;
}
export interface Site {
    id: string;
    name: string;
    province: string;
}
export function defaults(catalog: Catalog): Request {
    return {
        ...catalog.defaults,
        ...(catalog.id === 'three_kingdoms'
            ? {
                  three_kingdoms: {
                      ...catalog.defaults.three_kingdoms,
                      external_resources: [...catalog.defaults.three_kingdoms.external_resources],
                  },
              }
            : {}),
        constraints: emptyRules(),
        attila: {
            city_level: 4,
            building_level: 1,
            military: false,
            campaign: {},
            region_fertility: [],
            technologies: null,
            seed: 0,
        },
    };
}
export function emptyRules(): Rules {
    return {
        required_buildings: [],
        forbidden_buildings: [],
        minimum_religious_influence: null,
        shogun_religion: null,
        nanban_contact: false,
    };
}
export function holdings(request: Request) {
    return request.provinces ?? [request.province];
}
