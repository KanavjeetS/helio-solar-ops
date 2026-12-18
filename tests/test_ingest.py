import io
import unittest
import zipfile
from tools.ingest import episodes, hourly, rows, transform, sha


class DataTests(unittest.TestCase):
    def test_qualifying_hour(self):
        points = [(100, 500, .11, 3, 9, 11)]*4
        event, = episodes(points, 70)
        self.assertEqual([event[k] for k in ('kwh', 'end', 'start', 'actual')], [400, 4, 0, 100])

    def test_suppressed_run(self):
        for value in [(None, 800, .23), (0, None, .5), (0, 700, .09), (10, 199, .39),
                      (350, 500, 1), (35, 650, None)]:
            edge = [(0, 500, .9, 2, 3, 15)]*3
            self.assertEqual([], episodes(edge+[(*value, 5, 6, 12)]+edge, 70))

    def test_zeros_are_not_gaps(self):
        points = [(0, None, .1)]*96
        self.assertEqual(hourly(points, 0)[0], 0)
        points[20] = (None, None, .1)
        self.assertIsNone(hourly(points, 0)[0])

    def test_corrupt_csv_is_rejected(self):
        for timestamp, plant, value in [('00:03', 3, '0'), ('00:00', 3, '-1'), ('00:00', 3, 'nan'),
                                        ('00:00', 2, '1'), ('00:00', 3, 'inf')]:
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w') as z:
                z.writestr('test.csv', f'DATE_TIME,SOURCE_KEY,PLANT_ID,AC_POWER\n2020-01-01 {timestamp},a,{plant},{value}')
            with zipfile.ZipFile(buf) as z, self.assertRaises(ValueError):
                list(rows(z, 'test.csv', '3', 'AC_POWER', '%Y-%m-%d %H:%M'))

    @staticmethod
    def sample(duplicate=False, replacement=False, value=200):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            for index, pid in [(1, 4135001), (2, 4136001)]:
                stem = f'Plant_{index}_'
                columns = 'DATE_TIME,SOURCE_KEY,PLANT_ID,'
                stamp = '2020-01-01 10:00:00'
                z.writestr(stem+'Weather_Sensor_Data.csv', f'{columns}IRRADIATION\n{stamp},sensor,{pid},.5\n')
                if index == 1:
                    stamp = '01-01-2020 10:00'
                keys = list(range(22))
                if replacement:
                    keys[0] = 91
                if duplicate:
                    keys.append(5)
                z.writestr(stem+'Generation_Data.csv', columns+'AC_POWER\n'+
                           ''.join(f'{stamp},{pid}_{k},{pid},{value}\n' for k in keys))
        return buf.getvalue()

    def test_duplicates_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Duplicate inverter'):
            transform(self.sample(duplicate=True))

    def test_identity_and_history_drift(self):
        source = self.sample()
        doc = transform(source)
        self.assertEqual(doc['source'], sha(source))
        self.assertEqual(doc, transform(source, doc))
        with self.assertRaisesRegex(ValueError, 'identity drift'):
            transform(self.sample(replacement=True), doc)
        with self.assertRaisesRegex(ValueError, 'Historical revision'):
            transform(self.sample(value=450), doc)


if __name__ == '__main__':
    unittest.main()
