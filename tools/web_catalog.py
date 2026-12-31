"""Generate read-only browser data from the same catalogs as both terminal interfaces."""

import hashlib
import json
import shutil
from dataclasses import asdict, replace
from itertools import product
from pathlib import Path

from games.tw.immutable import thaw
from twoptimizer.catalog import ROOT, read
from twoptimizer.registry import choices, game_plugin
from twoptimizer.requests import default_config

WEB = Path("web")
OUT = WEB / "public" / "data"


def write(name, data):
    raw = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    file = name + "-" + hashlib.sha256(raw).hexdigest()[:16] + ".json"
    (OUT / file).write_bytes(raw)
    return file


def shogun():
    from games.tw.shogun2.model import DEDICATED, TOWN, Economy
    from games.tw.shogun2.scenario import Province, Scenario

    provinces = tuple(Province(key) for _, key in choices("shogun2").provinces)
    economy = Economy(Scenario("oda", provinces))
    names = read("multigame/data/shogun2.json")["buildings"]
    buildings = {
        key: dict(
            name=names[key]["name"],
            chain=b.family,
            level=b.level,
            unique=b.unique,
            farm=b.value("wealth", "farms"),
            wealth=b.value("wealth", "commerce") + b.value("wealth", "mines"),
            order=b.value("order") + b.value("religious_order"),
            food=b.value("food"),
            tax=b.value("tax_percent"),
        )
        for key, b in economy.catalog.buildings.items()
        if b.family in TOWN | DEDICATED
    }
    variants = {}
    for clan, arts, nanban in product(("oda", "otomo", "ikko_ikki"), (True, False), (True, False)):
        for religion in ("ikko",) if clan == "ikko_ikki" else ("buddhist", "christian"):
            scenario = Scenario(clan, provinces, arts, religion, nanban)
            selected = Economy(scenario, economy.catalog, economy.rules)
            variants[f"{clan}-{religion}-{int(arts)}-{int(nanban)}"] = {
                k: list(bs) for k, bs in selected.candidates.items()
            }
    rules = economy.rules
    return dict(
        buildings=buildings,
        variants=variants,
        dedicated=sorted(DEDICATED),
        arts=economy.arts,
        soil={k: v["farm_multiplier"] for k, v in rules["provinces"].items()},
        faith=dict(rules["clan_religion"]),
        farm=dict(rules["clan_farm_percent"]),
    )


def three(faction):
    from games.tw.three_kingdoms.catalog import load_catalog, selected_effects

    data = load_catalog()
    f = data.factions[faction]
    reforms = {
        k: r
        for k, r in data.reforms.items()
        if r.subculture in {"", f.subculture} and r.faction in {"", faction}
    }

    def effects(rows):
        return [
            dict(kind=e.metric, value=e.value, scope=e.scope, categories=[e.category]) for e in rows
        ]

    buildings = {}
    for k, b in data.buildings.items():
        if b.chain not in f.chains:
            continue
        buildings[k] = dict(
            name=b.name,
            level=b.level,
            city=b.kind == "city",
            chain=b.superchain,
            minimum=b.minimum_city_level,
            unique=b.faction_unique,
            capital=b.only_in_capital,
            researched=bool(set(b.required_technologies) & reforms.keys()),
            upkeep=b.upkeep,
            needs=asdict(b.required_resources),
            provides=b.provided_resources,
            effects=effects(selected_effects(b, f)),
        )
    return dict(
        buildings=buildings,
        leader=effects(f.leader_effects),
        fixed=effects(f.faction_effects),
        reforms=effects(e for r in reforms.values() for e in r.effects),
        sites=[
            dict(
                id=k,
                name=r.battle_name,
                province=r.commandery,
                primary=r.primary_superchains,
                port=r.port_superchains,
                other=r.secondary_superchains,
            )
            for k, r in data.regions.items()
        ],
        slots={k: s.slots for k, s in data.rules.city_levels.items()},
        resources=sorted(data.resources),
        unit=data.rules.population_unit,
        bands=[asdict(b) for b in data.rules.population_bands],
    )


def rome_effect(e, scope="province"):
    return dict(kind=e.kind, value=e.value, categories=e.targets, scope=scope)


def rome_buildings(faction, sites):
    from games.tw.rome2.catalog import load_data
    from games.tw.rome2.effects import raw_effect
    from games.tw.rome2.holding_scopes import ADJACENT_SCOPES, GLOBAL_SCOPES, REGION_SCOPES
    from games.tw.rome2.placement import branch, placement

    buildings = {}
    roles = [{} for _ in sites]
    for k, b in load_data()["buildings"].items():
        occurrences = [o for o in b["occurrences"] if faction in o["factions"]]
        if not occurrences or b["level"] > 4:
            continue
        for site, options in zip(sites, roles, strict=True):
            for occurrence in occurrences:
                if role := placement(b, occurrence, site):
                    options[k] = role
                    break
        effects = []
        for row in b["effects"]:
            if e := raw_effect(row["id"], row["value"]):
                scope = row["scope"]
                zone = (
                    "faction"
                    if scope in GLOBAL_SCOPES
                    else "adjacent"
                    if scope in ADJACENT_SCOPES
                    else "province"
                )
                effects.append(dict(**rome_effect(e, zone), perSite=scope in REGION_SCOPES))
        buildings[k] = dict(name=b["name"], chain=branch(b), level=b["level"], effects=effects)
    return buildings, roles


def rome(faction):
    from games.tw.rome2.effects import TARGETS
    from games.tw.rome2.model import Economy
    from twoptimizer.adapters.rome2 import prepare_scenario

    config = replace(default_config("rome2"), faction=faction)
    pairs = [
        (p, site)
        for _, p in choices("rome2").provinces
        for site in prepare_scenario(replace(config, province=p)).sites
    ]
    buildings, roles = rome_buildings(faction, [s for _, s in pairs])
    sites = [
        dict(id=s.id, province=p, major=s.major, port=s.port, capacity=s.capacity, roles=options)
        for (p, s), options in zip(pairs, roles, strict=True)
    ]
    profiles = {}
    for _, research in choices("rome2").research:
        try:
            e = Economy(prepare_scenario(replace(config, research=research)))
        except ValueError as exc:
            profiles[research] = str(exc)
            continue
        profiles[research] = dict(
            fixed=[rome_effect(t) for t in e.fixed],
            parties={str(k): [rome_effect(t) for t in v] for k, v in e.party_effects.items()},
        )
    world = read("rome2/data/world.json")["regions"]
    bonuses = [
        dict(
            province=world[b["region"]]["province"],
            kind=b["kind"],
            value=b["value"],
            scope=b["scope"],
            categories=TARGETS[b["target"]] if b.get("target") else (),
        )
        for b in read("rome2/data/world_modifiers.json")["modifiers"]
    ]
    return dict(sites=sites, buildings=buildings, profiles=profiles, bonuses=bonuses)


def generate(game, export):
    info = choices(game)
    campaign = read(f"{game}/data/campaign_map.json")
    regions = thaw(campaign["regions"])
    for k, r in regions.items():
        r.setdefault("province", k)
    packs = {}
    if game == "shogun2":
        pack = write(game, shogun())
        packs = {k: pack for _, k in info.factions}
    else:
        for _, k in info.factions:
            packs[k] = write(k, export(k))
    return dict(
        id=game,
        label=game_plugin(game).label,
        notes=game_plugin(game).notes,
        choices=asdict(info),
        defaults=default_config(game).to_dict(),
        regions=regions,
        borders=thaw(campaign["province_borders"]),
        packs=packs,
    )


def assets():
    modules = WEB / "node_modules"
    public = WEB / "public" / "solver"
    cp = modules / "cp-sat-wasm"
    for folder in ("browser", "wasm"):
        shutil.copytree(cp / "build" / "javascript" / folder, public / folder, dirs_exist_ok=True)
    for name in ("highs.mjs", "highs.wasm"):
        shutil.copyfile(modules / "highs" / "build" / name, public / name)
    for package in ("highs", "cp-sat-wasm"):
        shutil.copyfile(modules / package / "LICENSE", public / f"{package}.LICENSE")


def main():
    from tools.web_attila import attila

    OUT.mkdir(parents=True, exist_ok=True)
    assets()
    fingerprint = hashlib.sha256()
    for folder in (ROOT, Path("twoptimizer"), Path("tools")):
        for path in sorted(folder.rglob("*")):
            if path.is_file() and path.suffix in {".py", ".json", ".tsv"}:
                fingerprint.update(path.read_bytes())
    version = fingerprint.hexdigest()
    index = OUT / "index.json"
    if index.exists() and json.loads(index.read_bytes())["version"] == version:
        return
    games = [
        generate(game, export)
        for game, export in (
            ("shogun2", None),
            ("rome2", rome),
            ("three_kingdoms", three),
            ("attila", attila),
        )
    ]
    index.write_text(json.dumps(dict(version=version, games=games), separators=(",", ":")))
    keep = {pack for game in games for pack in game["packs"].values()}
    for file in OUT.glob("*-*.json"):
        if file.name not in keep:
            file.unlink()


if __name__ == "__main__":
    main()
