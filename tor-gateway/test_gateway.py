import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('gateway', Path(__file__).with_name('gateway.py'))
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)


class RotationTest(unittest.TestCase):
    def test_changed_ip_and_persistent_cooldown(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(gateway, 'STATE', Path(directory)), \
                patch.object(gateway, 'exit_ip', side_effect=['192.0.2.1', '192.0.2.2']), \
                patch.object(gateway, 'control') as control, patch.object(gateway.time, 'sleep'):
            status, result = gateway.rotate()
            self.assertEqual(status, 200)
            self.assertTrue(result['changed'])
            control.assert_called_once_with('SIGNAL NEWNYM')
            # A second request must not create another circuit, including after restart.
            self.assertEqual(gateway.rotate()[0], 429)
            self.assertEqual(control.call_count, 1)

    def test_same_ip_is_not_reported_as_success(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(gateway, 'STATE', Path(directory)), \
                patch.object(gateway, 'exit_ip', return_value='192.0.2.1'), \
                patch.object(gateway, 'control'), patch.object(gateway.time, 'sleep'):
            status, result = gateway.rotate()
            self.assertEqual(status, 409)
            self.assertFalse(result['changed'])

    def test_unverified_route_does_not_rotate(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(gateway, 'STATE', Path(directory)), \
                patch.object(gateway, 'exit_ip', side_effect=RuntimeError('unavailable')), \
                patch.object(gateway, 'control') as control:
            with self.assertRaises(RuntimeError):
                gateway.rotate()
            control.assert_not_called()


if __name__ == '__main__':
    unittest.main()
