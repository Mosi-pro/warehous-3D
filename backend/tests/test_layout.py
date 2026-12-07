from app.services import layout


def test_route_uses_main_lane():
    r = layout.plan_route((15.8, 13.2), layout.access_point(-8, 4))
    assert r[0] == [15.8, 13.2] and r[-1] == [-8.0, 6.1]
    assert all(p[0] == layout.MAIN_LANE_X for p in r[1:-1])


def test_point_along():
    route = [[0, 0], [10, 0], [10, 10]]
    assert layout.point_along(route, 0) == (0, 0)
    assert layout.point_along(route, 0.5) == (10, 0)
    assert layout.point_along(route, 1) == (10, 10)
    assert layout.route_length(route) == 20
