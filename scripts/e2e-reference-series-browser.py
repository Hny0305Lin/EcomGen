"""Verify the built workbench against the local mock stack. Requires Playwright and Edge."""
import base64
import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

base, project_id, evidence_dir = sys.argv[1:]
evidence = Path(evidence_dir)
start = f"{base.removesuffix('/api/v1')}/projects/{project_id}"
prompt = "同一件商品、同一成人模特，生成半身／全身／正背面／微距／两张细节／结构标注／自拍风／手机上身风／杂志封面，详情使用中性浅灰背景"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="msedge", headless=True)
    context = browser.new_context(viewport={"width": 1480, "height": 980}, accept_downloads=True, locale="zh-CN")
    page = context.new_page()
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(start)
    page.get_by_role("button", name="参考图生成系列图", exact=True).click()
    page.get_by_label("上传系列图素材").set_input_files(
        [str(evidence / name) for name in ["front.png", "back.png", "detail.png", "try-on.png", "alternate-style.png"]]
    )
    for index, (label, x, y) in enumerate([("领口包边", .30, .388), ("下摆走线", .65, .756)], start=1):
        page.get_by_role("button", name="添加细节标注").click()
        page.get_by_label(f"细节 {index} 标签").fill(label)
        point = page.get_by_role("button", name="在照片中选择标注位置，可使用方向键移动").nth(index - 1)
        point.scroll_into_view_if_needed()
        bounds = point.bounding_box()
        point.click(position={"x": bounds["width"] * x, "y": bounds["height"] * y})
    page.get_by_label("系列图提示词").fill(prompt)
    expect(page.get_by_text("最多 11 张，每镜一张")).to_be_visible()
    page.screenshot(path=evidence / "01-workbench-input.png", full_page=True)

    with page.expect_response(lambda response: response.url.endswith("/planning-jobs") and response.request.method == "POST") as response:
        page.get_by_role("button", name="生成系列图", exact=True).click()
    plan = response.value.json()
    batch = f"{start}?view=series&batch={plan['id']}"
    expect(page.get_by_role("heading", name="后台规划分镜")).to_be_visible()
    page.screenshot(path=evidence / "02-background-planning.png")
    page.close()

    page = context.new_page()
    page.set_default_timeout(15000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/api/v1/events?*", lambda route: route.abort())
    page.goto(batch)
    expect(page.get_by_role("heading", name="系列分镜", exact=True)).to_be_visible()
    # REST polling must produce results while SSE connections are intentionally cut.
    partial = page.get_by_text(re.compile(r"^(?:[1-9]|10) 张成图 · 11 个分镜$"))
    expect(partial).to_be_visible()
    partial_count = partial.inner_text()
    expect(page.get_by_role("button", name="下载单张").first).to_be_visible()
    expect(page.get_by_text("11 张成图 · 11 个分镜")).to_be_visible(timeout=25000)
    page.unroute("**/api/v1/events?*")
    sse = context.new_cdp_session(page)
    sse.send("Network.enable")
    notifications = []
    sse.on("Network.eventSourceMessageReceived", lambda event: notifications.append(event["eventName"]))
    page.reload()
    expect(page.get_by_text("11 张成图 · 11 个分镜")).to_be_visible()
    page.get_by_role("button", name="查看用图和提示词").first.click()
    expect(page.get_by_text("Image 3:", exact=False)).to_be_visible()
    page.screenshot(path=evidence / "03-workbench-results.png", full_page=True)
    first_card = page.locator("article").filter(has=page.get_by_role("heading", name="半身上身", exact=True))
    front_card = page.locator("article").filter(has=page.get_by_role("heading", name="商品正面", exact=True))
    expect(first_card.get_by_role("checkbox", name="选入导出")).not_to_be_checked()
    with page.expect_download() as ai_example:
        first_card.get_by_role("button", name="下载单张").click()
    ai_example.value.save_as(evidence / "browser-ai-half.png")
    expect(front_card.get_by_role("checkbox", name="选入导出")).to_be_checked()
    with page.expect_download() as single:
        front_card.get_by_role("button", name="下载单张").click()
    single.value.save_as(evidence / "browser-single-front.png")

    # Force a single-shot redo while preserving unselected AI status and reviewed source screens.
    first_card.get_by_role("button", name="编辑并重做此镜").click()
    page.get_by_label("此镜提示词").fill("Keep the reference garment, use neutral daylight. series-fixture:half-redo")
    page.get_by_role("button", name="保存并重做此镜").click()
    expect(first_card.get_by_text("历史成图（1）")).to_be_visible()
    first_card.get_by_text("历史成图（1）").click()
    expect(first_card.get_by_text("历史提示词")).to_be_visible()
    expect(front_card.get_by_role("checkbox", name="选入导出")).to_be_checked()
    assert "connected" in notifications and "output.created" in notifications, notifications

    page.get_by_role("button", name="打包下载 6").click()
    page.get_by_text("合成长图", exact=True).click()
    page.get_by_text("同时导出切片（按屏边界切，不裁穿画面）").click()
    page.get_by_label("上移第 2 屏").click()
    page.screenshot(path=evidence / "04-browser-export-order.png")
    with page.expect_response(lambda response: response.url.endswith("/export-jobs") and response.request.method == "POST") as export_response:
        page.get_by_role("button", name="开始导出").click()
    bundle = export_response.value.json()
    with page.expect_download() as archive:
        page.get_by_role("link", name="打开 ZIP").click()
    archive.value.save_as(evidence / "browser-detail.zip")
    with ZipFile(evidence / "browser-detail.zip") as zip_file:
        zip_file.extractall(evidence / "browser-detail")
        long_image, = [member for member in zip_file.namelist() if "长图" in member and member.endswith(".jpg")]
        slices = sorted(member for member in zip_file.namelist() if "切片" in member and member.endswith(".jpg"))
        assert len(slices) == 6, slices
        manifest = json.loads(zip_file.read("manifest.json"))
    page.reload()
    expect(page.get_by_role("button", name="打包下载 6")).to_be_enabled()
    expect(page.get_by_role("link", name="打开 ZIP")).to_be_visible()
    page.get_by_role("button", name="打包下载 6").click()
    page.get_by_text("合成长图", exact=True).click()
    preview = page.get_by_role("list", name="长图各屏，可拖拽或用按钮调整顺序")
    expect(preview.get_by_role("listitem")).to_have_count(6)
    order = preview.locator("img").evaluate_all("(images) => images.map(image => image.src)")
    requested = export_response.value.request.post_data_json["outputIds"]
    assert [item["outputId"] for item in manifest["storyboard"]] == requested
    assert [item["outputId"] for item in manifest["longImage"]["screens"]] == requested
    assert [item["displayName"] for item in manifest["storyboard"][:2]] == ["商品背面", "商品正面"]
    assert all(item["sha256"] in url or item["outputId"] in url for item, url in zip(manifest["storyboard"], order, strict=True)), order

    mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, device_scale_factor=1)
    for members, screenshot in [([long_image], "05-mobile-long-image.png"), (slices, "06-mobile-slices.png")]:
        images = "".join('<img src="data:image/jpeg;base64,' + base64.b64encode((evidence / "browser-detail" / item).read_bytes()).decode() + '">' for item in members)
        mobile.set_content('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}img{display:block;width:100%}</style>' + images)
        assert mobile.locator("img").evaluate_all("images => images.every(image => image.complete && image.naturalWidth === 750 && image.clientWidth === 390)")
        mobile.screenshot(path=evidence / screenshot, full_page=True)
    mobile.close()
    assert not errors, errors
    (evidence / "mock-browser-evidence.json").write_text(
        json.dumps({"projectId": project_id, "batchId": plan["id"], "exportId": bundle["export"]["id"],
                    "selectedInOrder": requested, "partialStatus": partial_count, "restoredEvents": sorted(set(notifications)),
                    "mobileWidth": 390, "longImage": manifest["longImage"], "errors": errors}, ensure_ascii=False, indent=2), encoding="utf8"
    )
    browser.close()
print("Edge series workbench passed: files and evidence, one-click, close and reopen, REST fallback, provenance, single download/redo, long preview and persistent export")
