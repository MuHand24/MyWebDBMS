import os
from pathlib import Path

import pytest

# 瀏覽器裝在專案內；必須在 Playwright 啟動前設定。
os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(Path(__file__).resolve().parent.parent / ".playwright")

from server import FakeGoogle, Recorder, Site  # noqa: E402


@pytest.fixture
def google():
    server = FakeGoogle()
    yield server
    server.gis_gate.set()
    server.stop()


@pytest.fixture
def external():
    server = Recorder()
    yield server
    server.stop()


@pytest.fixture
def site(google, external):
    server = Site(google, external.origin)
    yield server
    server.stop()
