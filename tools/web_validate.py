"""Re-evaluate browser exports using the original game engines without searching."""

import argparse
import json
from collections import defaultdict
from fractions import Fraction
from math import isclose
from pathlib import Path

from games.tw.attila.building_rules import building_key
from games.tw.rome2.holdings import HoldingEconomy, HoldingScenario
from games.tw.rome2.model import Economy as Rome
from games.tw.shogun2.model import Economy as Shogun
from games.tw.three_kingdoms.model import Economy as Three
from twoptimizer.adapters import rome2, shogun2, three_kingdoms
from twoptimizer.attila_session import AttilaSession
from twoptimizer.models import RunConfig


def attila_income(config, layout):
    snapshot = AttilaSession().prepare(config).snapshot
    economy = snapshot.economy
    if economy is None:
        raise ValueError("Missing compiled economy")
    keys = {(b.region.name, building_key(b)): b.get_name() for b in economy.buildings}
    selected = {keys[(site, k)] for site, ids in layout.items() for k in ids}
    products = {var.name(): key for key, var in economy.products.items()}
    values = [
        economy.evaluate({products.get(name, (name,)): Fraction(1)}, selected)
        for name in snapshot.model.names
    ]
    if not snapshot.model.feasible(values):
        raise ValueError("Layout violates native Attila constraints")
    return economy.evaluate_layout(selected)["objective"]


def evaluate(row):
    config = RunConfig.from_dict(row["request"])
    layout = defaultdict(list)
    for b in row["buildings"]:
        if b["id"] in layout[b["site"]]:
            raise ValueError("Duplicate placement")
        layout[b["site"]].append(b["id"])
    if config.game == "shogun2":
        return Shogun(shogun2.prepare_scenario(config)).evaluate(layout)["domestic_tax_income"]
    if config.game == "rome2":
        scenario = rome2.prepare_scenario(config)
        engine = (
            HoldingEconomy(scenario) if isinstance(scenario, HoldingScenario) else Rome(scenario)
        )
        party = next(int(k[6:]) for k, v in row["metrics"].items() if k.startswith("Party ") and v)
        return engine.evaluate(layout, party)["domestic_net_income"]
    if config.game == "three_kingdoms":
        return Three(three_kingdoms.prepare_scenario(config)).evaluate(layout)["domestic_income"]
    if config.game == "attila":
        return attila_income(config, layout)
    raise ValueError("Unknown game")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", type=Path, nargs="+")
    for path in parser.parse_args().files:
        for row in json.loads(path.read_bytes()):
            if row["solver"]["status"] not in {"OPTIMAL", "FEASIBLE"}:
                raise ValueError("Expected feasible export")
            value = evaluate(row)
            if not isclose(value, row["income"], rel_tol=0, abs_tol=1e-6):
                raise ValueError(f"{path}: Python {value} differs from browser {row['income']}")
            print(path, value)


if __name__ == "__main__":
    main()
