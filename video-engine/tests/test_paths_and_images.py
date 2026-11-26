from pathlib import Path

import pytest
from PIL import Image

from app.errors import EngineError
from app.image_processor import load_image, normalize_image, viewport_size, viewport_top
from app.paths import resolve
from conftest import make_image


class TestPathSafety:
    @pytest.mark.parametrize("bad", ["../etc/passwd", "uploads/../../x", "/etc/passwd", "C:/Windows/win.ini",
                                     "C:\\Windows\\win.ini", "a\x00b", ""])
    def test_rejects_unsafe_paths(self, bad):
        with pytest.raises(EngineError) as e:
            resolve(bad)
        assert e.value.code == "UNSAFE_PATH"

    def test_resolves_inside_root(self, storage):
        assert resolve("uploads/p/x.png") == (storage / "uploads" / "p" / "x.png").resolve()

    def test_must_exist(self):
        with pytest.raises(EngineError) as e:
            resolve("uploads/nope.png", must_exist=True)
        assert e.value.code == "FILE_MISSING"


class TestImageProcessing:
    def test_normalize_keeps_aspect_ratio_and_caps_size(self, work: Path):
        src = make_image(work / "big.jpg", 4000, 2250)
        w, h = normalize_image(src, work / "out.jpg")
        assert max(w, h) == 2880
        assert abs(w / h - 4000 / 2250) < 0.01  # no stretching

    def test_exif_orientation_applied(self, work: Path):
        img = Image.new("RGB", (800, 400), (255, 0, 0))
        exif = img.getexif()
        exif[0x0112] = 6  # rotate 90 CW
        p = work / "rot.jpg"
        img.save(p, exif=exif)
        assert load_image(p).size == (400, 800)

    def test_rgba_png_flattened(self, work: Path):
        p = work / "alpha.png"
        Image.new("RGBA", (500, 500), (0, 255, 0, 128)).save(p)
        assert load_image(p).mode == "RGB"

    def test_truncated_image_rejected(self, work: Path):
        src = make_image(work / "full.jpg", 800, 600)
        data = src.read_bytes()
        bad = work / "trunc.jpg"
        bad.write_bytes(data[: len(data) // 3])
        with pytest.raises(EngineError) as e:
            load_image(bad)
        assert e.value.code == "CORRUPT_IMAGE"

    def test_non_image_rejected(self, work: Path):
        p = work / "fake.png"
        p.write_bytes(b"definitely not an image" * 50)
        with pytest.raises(EngineError):
            load_image(p)

    @pytest.mark.parametrize(
        "w,h,expected_h",
        [(1920, 1080, 900), (1600, 1200, 900), (1200, 1200, 1080), (1080, 1350, 1350), (1080, 1920, 1500), (3000, 1000, 900)],
    )
    def test_viewport_follows_aspect_ratio(self, w, h, expected_h):
        vw, vh = viewport_size(w, h)
        assert vw == 1080 and vh == expected_h and vh % 2 == 0
        top = viewport_top(vh)
        assert 40 <= top and top + vh <= 1920 - 40
