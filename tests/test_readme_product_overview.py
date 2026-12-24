import re
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
ASSET_DIR = "docs/assets/readme/2026-12"
# Current README shows actual component crops, not full desktop screenshots.
CURRENT_SCREENSHOTS = {
    f"{ASSET_DIR}/fit.webp": (1400, 998),
    f"{ASSET_DIR}/practice.webp": (1150, 748),
    f"{ASSET_DIR}/study.webp": (1025, 949),
}
MANUAL_SCREENSHOTS = {
    "R03-05-page-create-saved.png",
    "04-03-material-generated.png",
    "R03-02-pilot-create-confirm.png",
    "R08-studio-evidence.png",
    "R08-offer-comparison-polished.png",
}


def _check_readable_image(
    relative_path: str, minimum_size: tuple[int, int], expected_formats: set[str]
) -> tuple[int, int]:
    image_path = (ROOT / relative_path).resolve()
    assert image_path.is_relative_to((ROOT / "docs").resolve())
    assert image_path.is_file()
    with Image.open(image_path) as image:
        assert image.format in expected_formats
        width, height = image.size
        assert width >= minimum_size[0]
        assert height >= minimum_size[1]
        colors = image.convert("RGB").resize((64, 36)).getcolors(64 * 36)
        assert colors is not None and len(colors) > 16
    return width, height


def test_bilingual_readme_references_three_current_readable_product_screenshots():
    for filename in ("README.md", "README.en.md"):
        readme = (ROOT / filename).read_text(encoding="utf-8")
        screenshots = re.findall(r"!\[([^\]]+)\]\((docs/[^)]+\.webp)\)", readme)
        assert len(screenshots) == len(CURRENT_SCREENSHOTS)
        assert {path for _, path in screenshots} == set(CURRENT_SCREENSHOTS)
        for alt, relative_path in screenshots:
            assert alt.strip()
            assert f"]({relative_path})]({relative_path})" in readme
            _check_readable_image(relative_path, CURRENT_SCREENSHOTS[relative_path], {"WEBP"})


def test_manual_preserves_five_readable_historical_product_screenshots():
    manual = (ROOT / "docs/product-manual/产品说明书.md").read_text(encoding="utf-8")
    for name in MANUAL_SCREENSHOTS:
        assert f"](screenshots/{name})" in manual
        studio = name == "R08-studio-evidence.png"
        width, height = _check_readable_image(
            f"docs/product-manual/screenshots/{name}",
            (1280 if studio else 1440, 800),
            {"PNG", "JPEG"},
        )
        assert width / height >= (1 if studio else 1.25)


def test_readme_keeps_pilot_and_offer_negotiation_visible():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    english = (ROOT / "README.en.md").read_text(encoding="utf-8")

    assert "Pilot 求职 Agent" in readme
    assert "Haru" in readme
    assert "谈薪" in readme
    assert "默认需要用户确认" in readme
    assert "自动完成投递" not in readme
    assert "替你筛选最优 Offer" not in readme
    assert "Pilot job search agent" in english
    assert "Haru" in english
    assert "prepare negotiations" in english
    assert "writes require your confirmation by default" in english
    assert "It does not automatically apply or message recruiters." in english
