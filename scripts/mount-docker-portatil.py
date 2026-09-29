#!/usr/bin/env python3
"""Mount the Mac-only Docker storage image; never format disks or start containers."""
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys


def volume_info(path):
    result = subprocess.run(
        ['/usr/sbin/diskutil', 'info', '-plist', str(path)],
        capture_output=True, timeout=20, check=True,
    )
    return plistlib.loads(result.stdout)


def main():
    config = json.loads(Path(__file__).with_name('config.json').read_text())
    image = Path(config['image'])
    mount = Path(config['mountPoint'])
    if not os.path.ismount(config['externalMount']) or not image.is_dir():
        return 0  # The portable drive is not connected yet; StartOnMount will retry.
    if not os.path.ismount(mount):
        subprocess.run(
            ['/usr/bin/hdiutil', 'attach', str(image), '-noautoopen'],
            capture_output=True, timeout=60, check=True,
        )
    info = volume_info(mount)
    if info.get('FilesystemType') != 'apfs' or info.get('VolumeUUID') != config['volumeUUID']:
        raise RuntimeError('unexpected_storage_volume')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception:
        print('docker_portatil_mount_failed', file=sys.stderr)
        sys.exit(1)
