import { Expr, Model, lookup, sum, times } from './model';
import { choices, count, groups } from './placements';
import { holdings, type Building, type Request } from './types';
interface Stage extends Building {
    unique: string | null;
    farm: number;
    wealth: number;
    food: number;
    order: number;
    tax: number;
}
export interface Shogun {
    buildings: Record<string, Stage>;
    variants: Record<string, Record<string, string[]>>;
    dedicated: string[];
    arts: { order: number; food: number; farm_percent: number; tax_percent: number };
    soil: Record<string, number>;
    faith: Record<string, string>;
    farm: Record<string, number>;
}
function roster(r: Request, d: Shogun) {
    const clan = ['otomo', 'ikko_ikki'].includes(r.faction) ? r.faction : 'oda';
    const religion = r.constraints.shogun_religion ?? lookup(d.faith, r.faction);
    const key = [
        clan,
        religion,
        Number(r.research === 'all'),
        Number(r.constraints.nanban_contact),
    ].join('-');
    return lookup(d.variants, key);
}
export function shogun(m: Model, r: Request, d: Shogun, names: Map<string, string>) {
    const allowed = roster(r, d);
    const arts =
        r.research === 'all' ? d.arts : { food: 0, order: 0, farm_percent: 0, tax_percent: 0 };
    const farm = 1 + (arts.farm_percent + (d.farm[r.faction] ?? 0)) / 100;
    const food = new Expr(arts.food),
        income = new Expr();
    const all = [];
    for (const id of holdings(r)) {
        const name = names.get(id) ?? id;
        const rows = choices(m, { id, name, province: id }, d.buildings, lookup(allowed, id));
        all.push(...rows);
        const soil = lookup({ native: lookup(d.soil, id), barren: 1, very_fertile: 3 }, r.soil);
        groups(m, rows, (b) => b.chain, d.dedicated);
        const slots = count(rows, (b) =>
            b.chain === 'castle' ? b.level : -Number(!d.dedicated.includes(b.chain)),
        );
        m.constrain(slots, 0);
        m.measure(name + ' · Order', count(rows, (b) => b.order).add(arts.order - 4), 0);
        food.add(count(rows, (b) => b.food));
        const wealth = count(rows, (b) => b.farm * soil * farm + b.wealth).add(r.town_wealth);
        const tax = count(rows, (b) => b.tax).add(r.tax + arts.tax_percent);
        const local = times(m.product(wealth, tax), 0.01);
        m.measure(name + ' · Income', local);
        income.add(local);
    }
    groups(m, all, (b) => b.unique);
    m.measure('Food', sum(food), 0);
    m.maximize(income);
}
