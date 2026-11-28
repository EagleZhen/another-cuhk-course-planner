import json
from io import BytesIO
from pathlib import Path

import numpy as np
import onnxruntime
from PIL import Image

# Next to this file, so it loads from any working directory.
CAPTCHA_MODEL_PATH = Path(__file__).parent / "models" / "cuhk_captcha_model_v2_fp32.onnx"


class CaptchaModel:
    """Reads CUHK's captcha."""

    def __init__(self):
        self.session = onnxruntime.InferenceSession(
            str(CAPTCHA_MODEL_PATH), providers=["CPUExecutionProvider"]
        )
        contract = json.loads(self.session.get_modelmeta().custom_metadata_map["cuhk.contract"])
        self.alphabet: str = contract["alphabet"]

    def classification(self, image_bytes: bytes) -> str:
        """The four characters in a captcha GIF."""
        with Image.open(BytesIO(image_bytes)) as image:
            rgb = np.asarray(image.convert("RGB"))[None]
        (logits,) = self.session.run(["logits"], {"rgb": rgb})
        return "".join(self.alphabet[i] for i in logits.argmax(axis=-1)[0])
