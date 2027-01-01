"""Exercise the browser map generator without downloading campaign files."""

import numpy as np
import pytest

from tools.web_map import generate, outlines


def test_separated_island_and_lake_have_independent_contours_and_an_inland_marker():
    cells = np.zeros((40, 60), dtype=int)
    cells[5:35, 4:32] = 1
    cells[15:25, 14:24] = 0
    cells[5:14, 45:54] = 1
    cells[25:35, 45:54] = 2
    shapes = outlines(cells)
    assert set(shapes) == {1, 2}
    assert shapes[1]["path"].count("Z") == 3
    assert shapes[2]["path"].count("Z") == 1
    assert shapes[1]["x"] < shapes[2]["x"]
    assert shapes[1]["y"] > shapes[2]["y"]


def test_land_too_small_to_draw_is_reported():
    with pytest.raises(ValueError, match="vanished"):
        outlines(np.array([[0, 1, 0]]))


@pytest.mark.parametrize("game", ["attila", "rome2"])
def test_only_the_catalogs_pinned_campaign_can_be_traced(game):
    with pytest.raises(ValueError, match="pinned"):
        generate(game, b"wrong revision")
