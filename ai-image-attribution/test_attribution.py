import io
import time
import unittest
from unittest.mock import patch

from PIL import Image

import attribution


def make_test_image() -> bytes:
    image = Image.new("RGB", (64, 64), color="white")
    image_bytes = io.BytesIO()
    image.save(image_bytes, format="PNG")
    return image_bytes.getvalue()


class AttributionTimeoutTests(unittest.TestCase):
    def test_c2pa_prefilter_skips_library_load_for_regular_images(self):
        def unexpected_load():
            raise AssertionError("C2PA should not load when the image has no manifest marker.")

        with patch.object(attribution, "get_c2pa", side_effect=unexpected_load):
            result = attribution.run_check_b_c2pa(b"ordinary image bytes")

        self.assertFalse(result["manifest_found"])
        self.assertFalse(result["skipped"])

    def test_c2pa_load_error_is_reported_as_skipped(self):
        def failed_load():
            raise RuntimeError("native library unavailable")

        with patch.object(attribution, "get_c2pa", side_effect=failed_load):
            result = attribution.run_check_b_c2pa(b"image with c2pa marker")

        self.assertTrue(result["skipped"])
        self.assertIn("native library unavailable", result["skip_reason"])

    def test_c2pa_timeout_returns_without_waiting_for_worker(self):
        class SlowReader:
            @staticmethod
            def try_create(*args, **kwargs):
                time.sleep(0.5)
                return None

        class FakeC2PA:
            Reader = SlowReader

        started = time.perf_counter()
        with (
            patch.object(attribution, "get_c2pa", return_value=FakeC2PA),
            patch.object(attribution, "C2PA_TIMEOUT_SECONDS", 0.05),
        ):
            result = attribution.run_check_b_c2pa(b"image with c2pa marker")

        self.assertTrue(result["skipped"])
        self.assertIn("timed out", result["skip_reason"])
        self.assertLess(time.perf_counter() - started, 0.3)


    def test_watermark_timeout_returns_without_waiting_for_worker(self):
        class SlowDecoder:
            def decode(self, image, algorithm):
                time.sleep(0.5)
                return b""

        started = time.perf_counter()
        with (
            patch.object(attribution, "get_watermark_decoder", return_value=SlowDecoder()),
            patch.object(attribution, "WATERMARK_TIMEOUT_SECONDS", 0.05),
        ):
            result = attribution.run_check_c_invisible_watermark(make_test_image())

        self.assertTrue(result["skipped"])
        self.assertIn("timed out", result["skip_reason"])
        self.assertLess(time.perf_counter() - started, 0.3)


if __name__ == "__main__":
    unittest.main()
