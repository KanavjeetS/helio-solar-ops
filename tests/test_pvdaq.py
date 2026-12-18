from unittest import TestCase
from tools.pvdaq import quarter_hours, convert


def payload(n, site="4902", power="2.5"):
    header = "measured_on,system_id,ac_power_inv_14538,irradiance_poa_o_2204\n"
    return (header + "".join(f"2017-06-01 12:{i:02d}:00,{site},{power},600\n" for i in range(n))).encode()


class PVDAQTests(TestCase):
    def test_average_complete_quarters_and_power_scale(self):
        count, grid = quarter_hours(1, payload(16))
        self.assertEqual(count, 16)
        self.assertEqual(len(grid), 96)
        self.assertEqual(grid[48], [2.5, .6])
        self.assertIsNone(grid[49])

    def test_unknowns_do_not_become_zero(self):
        for raw in [payload(14), payload(15, power=""), payload(15, power="nan"), payload(15, power="-1")]:
            self.assertIsNone(quarter_hours(1, raw)[1][48])
        self.assertEqual(quarter_hours(1, payload(15, power="0"))[1][48][0], 0.0)

    def test_duplicate_scope_day_and_digest(self):
        raw = payload(2)
        for day, value in [(2, raw), (1, payload(15, site="4901")), (1, raw + raw.splitlines(True)[1])]:
            with self.assertRaises(ValueError):
                quarter_hours(day, value)
        with self.assertRaises(ValueError):
            convert([raw] * 30)
