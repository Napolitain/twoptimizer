"""Attila placement, religion and modifier tables for the static browser build."""

from copy import copy

from games.tw.attila.building_rules import building_key
from games.tw.attila.catalogue import CULTURE_SLUGS
from games.tw.attila.economy import Economy
from games.tw.attila.effects import METRICS, RULES, entries, reach
from games.tw.attila.enums import AttilaFactions, AttilaReligion, RegionPort, RegionType
from games.tw.attila.model import Construction, load_attila
from games.tw.attila.modifiers import RELIGION_KEYS, modifier_profile, technology_profile
from games.tw.attila.special_slots import PATRIARCHAL_RESOURCES
from games.tw.attila.traits import rules
from games.tw.immutable import thaw

FAITHS = [r for r in AttilaReligion if r.value in RELIGION_KEYS or r.value in {"any", "islam"}]


def effects(rows):
    return [
        dict(id=k, kind=r.kind, categories=r.categories, scope=s.value, value=v)
        for k, r, s, v in rows
        if r.kind != "unmodeled"
    ]


def faiths(parser, key):
    if "religion" not in key:
        return []
    probe = copy(parser)
    allowed = []
    for religion in FAITHS:
        probe.religion = religion
        if probe.building_is_of_religion(key):
            allowed.append(religion.name)
    return allowed


def building_record(b, e, parser, culture):
    key = building_key(b)
    game_filter = parser.context.current().filter
    level = next(int(t) for t in reversed(key.split("_")) if t.isdigit())
    return dict(
        name=b.print_name.removeprefix(b.region.print_name + " "),
        level=level,
        chain=key.rsplit("_", 1)[0],
        primary=game_filter.building_is_majorcity(key) or game_filter.building_is_minorcity(key),
        port=game_filter.building_is_port(key),
        faiths=faiths(parser, key),
        requirements=thaw(b.metadata["requirements_by_culture"][culture]),
        raw=effects(entries(b)) if "_farm_" in key else None,
        upkeep=b.metadata["metadata"]["upkeep"],
        effects=effects(e.effects(b)),
    )


def religion_records(game):
    probe = copy(game)
    result = {}
    for faith in FAITHS:
        probe.religion = faith
        _, rows = modifier_profile(probe, {"facts": []})
        result[faith.name] = effects(rows)
    return result


def technologies(game):
    profile = technology_profile(game)
    result = {}
    for name in profile["active"] + profile["disabled_legacy"]:
        tech = technology_profile(game, {name})
        _, rows = modifier_profile(game, tech, {"religion_traits": False})
        result[name] = dict(disables=tech["disabled_legacy"], effects=effects(rows))
    return result


def attila(faction):
    parser = load_attila(AttilaFactions(faction), AttilaReligion.ANY)
    problem = Construction(context=parser.context.for_model(fertility=5))
    culture = CULTURE_SLUGS[parser.faction_to_culture[faction].subculture]
    for p in parser.provinces.values():
        problem.add_province(p)
    sites = []
    templates = {}
    by_id = {}
    for province in problem.provinces:
        for r in province.regions:
            shape = (
                r.region_type,
                r.has_port,
                r.has_ressource,
                r.name == "att_reg_arabia_felix_zafar",
            )
            if shape not in templates:
                r.add_buildings()
                r.filter_building_level(1)
                r._exclude_missing_income_metadata()
                by_id.update({building_key(b): b for b in r.buildings})
                templates[shape] = list(map(building_key, r.buildings))
            sites.append(
                dict(
                    id=r.name,
                    name=r.print_name,
                    province=province.name,
                    capacity=r.get_n_buildings(),
                    major=r.region_type == RegionType.REGION_MAJOR,
                    port=r.has_port == RegionPort.REGION_PORT,
                    resource=r.has_ressource.value,
                    options=templates[shape],
                )
            )
    e = Economy(
        problem.provinces, technology_profile=problem.technology_profile, context=problem.context
    )
    traits = [rule["rule"] for rule in e.traits["traits"] if rule["rule"]]
    return dict(
        sites=sites,
        buildings={key: building_record(b, e, parser, culture) for key, b in by_id.items()},
        faiths=religion_records(parser.context.current()),
        church={faith.name: r.value for faith, r in PATRIARCHAL_RESOURCES.items()},
        traits=thaw(traits),
        capitals=bool(rules(e.traits, "capital_sanitation")),
        fixed=effects(
            row for s in e.sources if s.name.startswith("@external_trait") for row in e.effects(s)
        ),
        technology=technologies(parser.context.current()),
        metrics=sorted(METRICS),
        faithKeys={r.name: r.value for r in FAITHS},
        rules={k: dict(kind=v.kind, categories=v.categories) for k, v in RULES.items()},
        scopes={
            s: reach(s).value
            for s in (
                "faction_to_faction_own",
                "faction_to_region_own",
                "building_to_region_own",
                "region_to_region_own",
                "building_to_building_own",
                "building_to_province_own",
                "province_to_province_own",
                "region_to_province_own",
                "province_to_region_own",
                "building_to_region_own_adjacent",
                "building_to_region_own_adjacent_food",
            )
        },
    )
