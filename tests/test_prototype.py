import re
import time
import urllib.request
from pathlib import Path

import pytest
from playwright.sync_api import expect

from server import FAKE_ROOT_ID, FAKE_TOKEN, Site

LOGIN = "使用 Google 登入"


def open_app(page, site):
    page.goto(site.url)
    return page


def login(page, folder_id=FAKE_ROOT_ID):
    page.get_by_label("筆記根資料夾 ID").fill(folder_id)
    page.get_by_role("button", name=LOGIN).click()


def open_sample(page):
    page.get_by_role("button", name="開啟範例筆記").click()
    return page.frame_locator("#reader iframe")


def check_note_pages(page):
    """開啟假筆記，確認本機 CSS、JS 與兩頁跳轉，再返回清單。"""
    note = open_sample(page)
    heading = note.get_by_role("heading", level=1)
    expect(heading).to_have_text("範例筆記：第一頁")
    expect(heading).to_have_css("color", "rgb(11, 94, 130)")
    expect(note.locator("[data-check=local-css]")).to_have_text("正常")
    expect(note.locator("[data-check=local-js]")).to_have_text("正常")
    expect(page.locator("#reader-title")).to_have_text("範例筆記：第一頁")

    note.get_by_role("link", name="前往第二頁").click()
    expect(heading).to_have_text("範例筆記：第二頁")
    expect(heading).to_have_css("color", "rgb(11, 94, 130)")
    expect(page.locator("#reader-title")).to_have_text("範例筆記：第二頁")
    note.get_by_role("link", name="回到第一頁").click()
    expect(heading).to_have_text("範例筆記：第一頁")

    page.get_by_role("button", name="返回").click()
    expect(page.locator("#reader iframe")).to_have_count(0)
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_visible()


def test_login_waits_for_gis_then_lists_first_level(page, site, google):
    google.gis_gate.clear()
    page.goto(site.url, wait_until="domcontentloaded")
    button = page.get_by_role("button", name=LOGIN)
    expect(button).to_be_disabled()
    google.gis_gate.set()
    expect(button).to_be_enabled()

    login(page)

    # 假服務只接受點擊事件內同步發出的登入要求；每頁 2 筆以涵蓋分頁。
    expect(page.locator("#drive-list li")).to_have_text(
        [re.compile("程式筆記"), re.compile("旅行 清單.html"), re.compile("<b>不是粗體</b>")]
    )
    assert google.requests == [("/drive/v3/files", f"Bearer {FAKE_TOKEN}")] * 2


def test_folder_id_is_remembered_on_the_device(page, site):
    open_app(page, site)
    login(page)
    expect(page.locator("#drive-list li")).to_have_count(3)
    page.reload()
    expect(page.get_by_label("筆記根資料夾 ID")).to_have_value(FAKE_ROOT_ID)


@pytest.mark.parametrize(
    "error, message",
    [("popup_closed", "登入視窗已關閉"), ("popup_failed_to_open", "登入視窗被瀏覽器擋下")],
)
def test_popup_problems_are_explained(page, site, google, error, message):
    google.popup_error = error
    open_app(page, site)
    login(page)
    expect(page.locator("#auth-status")).to_contain_text(message)


def test_expired_token_asks_to_sign_in_again(page, site, google):
    google.drive_status = 401
    open_app(page, site)
    login(page)
    expect(page.locator("#auth-status")).to_contain_text("授權已失效")
    google.drive_status = None
    page.get_by_role("button", name=LOGIN).click()
    expect(page.locator("#drive-list li")).to_have_count(3)


def test_missing_client_id_is_explained(page, google, external):
    site = Site(google, external.origin, client_id="")
    try:
        open_app(page, site)
        expect(page.locator("#auth-status")).to_contain_text("尚未設定 Client ID")
        expect(page.get_by_role("button", name=LOGIN)).to_be_disabled()
        check_note_pages(page)
    finally:
        site.stop()


def test_sample_note_under_sub_path(page, site):
    open_app(page, site)
    open_sample(page)
    expect(page.locator("#reader iframe")).to_have_attribute("src", site.url + "viewer/sample/")
    page.get_by_role("button", name="返回").click()
    check_note_pages(page)


def test_missing_note_file_shows_404_without_network(page, site):
    open_app(page, site)
    open_sample(page).get_by_role("heading", level=1).wait_for()
    result = page.evaluate(
        """async () => {
            const response = await fetch('viewer/sample/no-such-file.html');
            return [response.status, await response.text(),
                    response.headers.get('content-security-policy')];
        }"""
    )
    assert result[0] == 404
    assert "找不到這個頁面或檔案" in result[1]
    assert "default-src 'none'" in result[2]


def test_note_csp_allows_local_and_blocks_external(page, site, external):
    open_app(page, site)
    note = open_sample(page)
    for check in ("local-css", "local-js", "eval", "wasm"):
        expect(note.locator(f"[data-check={check}]")).to_have_text("正常")
    for check in ("script", "image", "fetch", "form", "object"):
        expect(note.locator(f"[data-check={check}]")).to_have_text("已封鎖")

    root = site.url + "viewer/sample/"
    for name in ("", "page2.html", "style.css", "script.js"):
        csp = page.evaluate(
            "async url => (await fetch(url)).headers.get('content-security-policy')", root + name
        )
        directives = {d.split()[0]: sorted(d.split()[1:]) for d in csp.split(";")}
        own = [root, "data:", "blob:"]
        expected = {
            "default-src": ["'none'"],
            "script-src": own + ["'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'"],
            "style-src": own + ["'unsafe-inline'"],
            "img-src": own,
            "font-src": own,
            "media-src": own,
            "connect-src": own,
            "worker-src": own,
            "frame-src": own,
            "manifest-src": [root],
            "base-uri": [root],
            "object-src": ["'none'"],
            "form-action": ["'none'"],
        }
        assert directives == {key: sorted(value) for key, value in expected.items()}

    # 紀錄器本身收得到請求，但筆記的請求一個也沒抵達。
    urllib.request.urlopen(external.origin + "/control").close()
    assert external.paths == ["/control"]


def test_installable_on_home_screen(page, site):
    open_app(page, site)
    info = page.evaluate(
        """async () => {
            const link = document.querySelector('link[rel=manifest]');
            const manifest = await (await fetch(link.href)).json();
            const size = src => new Promise((resolve, reject) => {
                const image = new Image();
                image.onload = () => resolve(`${image.naturalWidth}x${image.naturalHeight}`);
                image.onerror = reject;
                image.src = src;
            });
            const meta = name => document.querySelector(`meta[name="${name}"]`)?.content;
            return {
                display: manifest.display,
                start: new URL(manifest.start_url, link.href).href,
                scope: new URL(manifest.scope, link.href).href,
                icons: await Promise.all(manifest.icons.map(
                    async i => [i.sizes, await size(new URL(i.src, link.href).href)])),
                apple: await size(document.querySelector('link[rel=apple-touch-icon]').href),
                capable: meta('apple-mobile-web-app-capable'),
                viewport: meta('viewport'),
            };
        }"""
    )
    assert info["display"] == "standalone"
    assert info["start"] == site.url and info["scope"] == site.url
    assert ["192x192", "192x192"] in info["icons"] and ["512x512", "512x512"] in info["icons"]
    assert info["apple"] == "180x180"
    assert info["capable"] == "yes"
    assert "viewport-fit=cover" in info["viewport"]


def test_google_addresses_cannot_be_changed_by_url_or_input(page, site, google, external):
    evil = external.origin
    page.goto(
        f"{site.url}?gisScriptUrl={evil}/gis.js&driveApiBase={evil}&clientId=x"
        f"#driveApiBase={evil}"
    )
    login(page, f"{evil}/drive/v3")
    expect(page.locator("#drive-status")).to_contain_text("資料夾 ID 格式不正確")
    assert google.requests == []
    login(page)
    expect(page.locator("#drive-list li")).to_have_count(3)
    assert external.paths == []


def test_unmodified_site_points_at_google(browser, google):
    site = Site()  # 不改寫任何回應
    context = browser.new_context(service_workers="block")
    try:
        requested = []

        def abort(route):
            requested.append(route.request.url)
            route.abort()

        context.route(re.compile("^https://"), abort)
        page = context.new_page()
        page.goto(site.url)
        expect(page.locator("#gis-status")).to_contain_text("無法載入 Google 登入")
        assert requested == ["https://accounts.google.com/gsi/client"]
    finally:
        context.close()
        site.stop()


def test_offline_relaunch_still_reads_the_note(browser_type, tmp_path, site, google):
    profile = str(tmp_path / "profile")
    context = browser_type.launch_persistent_context(profile)
    page = context.new_page()
    page.goto(site.url)
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled()
    context.close()

    # 真的關掉伺服器，再重新啟動瀏覽器。
    site.stop()
    google.stop()
    with pytest.raises(OSError):
        urllib.request.urlopen(site.url, timeout=5)

    context = browser_type.launch_persistent_context(profile)
    try:
        page = context.new_page()
        page.goto(site.url)
        expect(page.locator("#gis-status")).to_contain_text("無法載入 Google 登入")
        expect(page.get_by_role("button", name=LOGIN)).to_be_disabled()
        check_note_pages(page)
    finally:
        context.close()


def test_redeployed_app_files_take_effect_without_reinstall(page, site):
    open_app(page, site)
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled()
    expect(page.get_by_role("button", name=LOGIN)).to_be_enabled()
    site.client_id = ""  # 模擬重新部署了不同內容的設定檔
    page.reload()
    expect(page.locator("#auth-status")).to_contain_text("尚未設定 Client ID")


def redeploy_sample_note(site):
    for name in ("index.html", "page2.html"):
        site.changes[f"sample-note/{name}"] = lambda body: body.replace(
            "範例筆記：".encode(), "新版筆記：".encode()
        )


def test_hung_network_does_not_delay_the_cached_note(browser_type, tmp_path, site, google):
    # 用持久設定檔：WebKit 的臨時 context 會在頁面關閉後丟掉頁面寫入的 Cache。
    profile = str(tmp_path / "profile")
    context = browser_type.launch_persistent_context(profile)
    page = context.new_page()
    page.goto(site.url)
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled(timeout=15_000)
    context.close()

    # 伺服器收下連線但不回應。
    site.hang.set()
    google.hang.set()
    context = browser_type.launch_persistent_context(profile)
    try:
        page = context.new_page()
        started = time.monotonic()
        page.goto(site.url, wait_until="domcontentloaded")
        expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled(timeout=20_000)
        elapsed = time.monotonic() - started
        print(f"網路懸住時的啟動時間（{browser_type.name}）：{elapsed:.2f} 秒")
        check_note_pages(page)
        # 主程式只等一次 3 秒逾時，不逐層累加。
        assert elapsed < 5.5
    finally:
        site.stop()
        google.stop()
        context.close()


def test_cached_note_updates_in_the_background(page, site):
    open_app(page, site)
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled()
    redeploy_sample_note(site)
    page.reload()
    page.wait_for_function(
        "async () => (await (await fetch('viewer/sample/page2.html')).text()).includes('新版筆記')"
    )


def test_interrupted_update_keeps_the_old_note_complete(page, site):
    open_app(page, site)
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled()
    redeploy_sample_note(site)
    site.truncated.add("sample-note/page2.html")
    page.reload(wait_until="networkidle")  # 背景更新的請求都已結束
    expect(page.get_by_role("button", name="開啟範例筆記")).to_be_enabled()
    check_note_pages(page)


@pytest.mark.parametrize(
    "open_body",
    ["return {};", "throw new DOMException('broken', 'UnknownError');"],
    ids=["never-calls-back", "throws"],
)
def test_broken_device_storage_blocks_neither_note_nor_login(page, site, open_body):
    page.add_init_script(f"IDBFactory.prototype.open = function () {{ {open_body} }};")
    errors = []
    page.on("pageerror", errors.append)
    open_app(page, site)
    check_note_pages(page)
    login(page)
    expect(page.locator("#drive-list li")).to_have_count(3)
    assert errors == []


def test_every_app_file_is_precached_for_offline_use():
    root = Path(__file__).resolve().parent.parent
    listed = re.search(r"SHELL_FILES = \[(.*?)\];", (root / "sw.js").read_text("utf-8"), re.S)
    shell = set(re.findall(r"'([^']+)'", listed[1]))
    needed = {f"js/{file.name}" for file in (root / "js").glob("*.js")}
    html = (root / "index.html").read_text("utf-8")
    needed |= set(re.findall(r'<(?:link|script|img)\b[^>]*?\s(?:href|src)="([^"]+)"', html))
    assert needed - shell == set()
