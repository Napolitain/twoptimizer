"""Replay byte-identical native CP-SAT searches through a browser. Run from the repo root."""

import argparse
import hashlib
import json
import os
import platform
import subprocess
import sys
import tempfile
from pathlib import Path
from time import perf_counter, sleep
from unittest.mock import patch

import ortools
from ortools.sat import cp_model_pb2
from ortools.sat.python import cp_model

from games.optimization.native_model import feasible, objective_value
from tools.native_product_benchmark import GAMES, worker_request
from twoptimizer.models import RunConfig
from twoptimizer.service import solve_case


class Captured(Exception):
    """Stop the short-budget reference request just before its direct search."""


def capture(game, scope, workers):
    request = worker_request(
        {"game": game, "scope": scope, "workers": workers, "seed": 0, "seconds": 6}
    )
    with patch.object(cp_model.CpSolver, "solve", autospec=True, side_effect=Captured) as search:
        started = perf_counter()
        try:
            solve_case(RunConfig.from_dict(request))
        except Captured:
            solver, model, *_ = search.call_args.args
            return model, solver.parameters.linearization_level, perf_counter() - started
    raise RuntimeError("No direct CP-SAT model constructed")


class First(cp_model.CpSolverSolutionCallback):
    def __init__(self):
        super().__init__()
        self.started = perf_counter()
        self.seconds = None

    def on_solution_callback(self):
        if self.seconds is None:
            self.seconds = perf_counter() - self.started


def checked(model, status, solution, objective, bound, wall, first, search):
    if status in ("OPTIMAL", "FEASIBLE"):
        values = dict(enumerate(solution))
        if not feasible(model, values) or objective_value(model, values) != objective:
            raise ValueError("Invalid assignment or objective")
        if bound < objective or (status == "OPTIMAL" and objective != bound):
            raise ValueError("Invalid bound")
    elif status in ("UNKNOWN", "INFEASIBLE"):
        objective = bound = None
    else:
        raise ValueError(f"Invalid model status: {status}")
    return dict(
        status=status, objective=objective, bound=bound, wall=wall, first=first, search=search
    )


def native(model, level, args, seed):
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = args.workers
    solver.parameters.linearization_level = level
    solver.parameters.random_seed = seed
    solver.parameters.max_time_in_seconds = args.seconds
    first = First()
    status = solver.solve(model, first)
    elapsed = perf_counter() - first.started
    return checked(
        model,
        solver.status_name(status),
        solver.response_proto.solution,
        solver.objective_value,
        solver.best_objective_bound,
        elapsed,
        first.seconds,
        solver.wall_time,
    )


def tree_kib(pid):
    """Sample summed resident memory including child processes on macOS and Linux."""
    if sys.platform == "win32":
        return None
    lines = subprocess.check_output(["ps", "-axo", "pid=,ppid=,rss="], text=True)
    children = {}
    memory = {}
    for line in lines.splitlines():
        child, parent, rss = map(int, line.split())
        memory[child] = rss
        children.setdefault(parent, []).append(child)
    family = [pid]
    for child in family:
        family.extend(children.get(child, []))
    return sum(memory.get(child, 0) for child in family)


def replay(command, timeout):
    with (
        tempfile.TemporaryFile() as output,
        subprocess.Popen(command, cwd="web", stdout=output) as proc,
    ):
        deadline = perf_counter() + timeout
        peak = None
        try:
            while proc.poll() is None:
                if perf_counter() >= deadline:
                    raise TimeoutError("Browser replay timed out")
                current = tree_kib(proc.pid)
                if current is not None:
                    peak = max(peak or 0, current)
                sleep(0.25)
            if proc.returncode:
                raise RuntimeError("Browser replay failed")
        finally:
            if proc.poll() is None:
                proc.kill()
        output.seek(0)
        return json.load(output), peak


def browser(model, path, level, args):
    command = [
        "node",
        "tools/replay.ts",
        str(path),
        args.browser,
        str(args.seconds),
        str(args.workers),
        str(level),
        str(args.repeat),
    ]
    result, peak = replay(command, 90 + (args.repeat + 1) * args.seconds)
    rows = []
    for sample in result["results"]:
        response = cp_model_pb2.CpSolverResponse.FromString(bytes(sample["bytes"]))
        rows.append(
            checked(
                model,
                cp_model_pb2.CpSolverStatus.Name(response.status),
                response.solution,
                response.objective_value,
                response.best_objective_bound,
                sample["wall"],
                sample["first"],
                response.wall_time,
            )
        )
    return result["version"], rows, peak


def compare(game, scope, args):
    model, level, compile_time = capture(game, scope, args.workers)
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder).resolve() / "model.bin"
        if not model.export_to_file(str(path)):
            raise OSError("Could not export CP-SAT problem")
        samples = [native(model, level, args, i) for i in range(args.repeat + 1)]
        resident = tree_kib(os.getpid())
        version, web, peak = browser(model, path, level, args)
        optima = {s["objective"] for s in samples + web if s["status"] == "OPTIMAL"}
        if len(optima) > 1:
            raise ValueError("Conflicting optima")
        return dict(
            game=game,
            scope=scope,
            compile=compile_time,
            level=level,
            model=hashlib.sha256(path.read_bytes()).hexdigest(),
            bytes=path.stat().st_size,
            version=version,
            native=samples,
            web=web,
            browser_tree_peak_kib=peak,
            native_after_kib=resident,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--game", action="append", choices=GAMES)
    parser.add_argument("--scope", action="append", choices=("single", "pair", "eight", "all"))
    parser.add_argument("--browser", choices=("chromium", "firefox", "webkit"), default="chromium")
    parser.add_argument("--seconds", type=float, default=5)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--repeat", type=int, default=3)
    args = parser.parse_args()
    if min(args.seconds, args.workers, args.repeat) <= 0:
        parser.error("Use positive limits")
    for game in args.game or GAMES:
        for scope in args.scope or ("single", "pair", "eight", "all"):
            row = compare(game, scope, args)
            print(
                json.dumps(
                    dict(
                        **row,
                        host=platform.platform(),
                        ortools=ortools.__version__,
                        settings=vars(args),
                    ),
                    allow_nan=False,
                ),
                flush=True,
            )


if __name__ == "__main__":
    main()
