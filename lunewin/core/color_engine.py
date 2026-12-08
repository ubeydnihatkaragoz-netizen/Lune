"""Algisal renk motoru: album kapagindan primary_neon, secondary_accent, deep_surface uretir."""
from __future__ import annotations

import base64
import colorsys
import io
import logging
from typing import Any

import numpy as np
from PIL import Image

log = logging.getLogger("lunewin.color")

FALLBACK_PRIMARY = "#E4572E"
FALLBACK_SECONDARY = "#FFFFFF"
FALLBACK_DEEP = "#120A08"

MIN_SECONDARY_DISTANCE = 35.0
BINS = 36


def _hex(h: float, s: float, v: float) -> str:
    r, g, b = colorsys.hsv_to_rgb((h % 360.0) / 360.0, min(max(s, 0.0), 1.0), min(max(v, 0.0), 1.0))
    return "#{:02X}{:02X}{:02X}".format(round(r * 255), round(g * 255), round(b * 255))


def fallback_palette() -> dict[str, Any]:
    return {
        "primary": FALLBACK_PRIMARY,
        "secondary": FALLBACK_SECONDARY,
        "deep": FALLBACK_DEEP,
        "monochrome": True,
    }


def hue_distance(a: float, b: float) -> float:
    d = abs(a - b) % 360.0
    return min(d, 360.0 - d)


def _circular_mean(hues: np.ndarray, weights: np.ndarray) -> float:
    rad = np.deg2rad(hues)
    x = float(np.sum(np.cos(rad) * weights))
    y = float(np.sum(np.sin(rad) * weights))
    if abs(x) < 1e-9 and abs(y) < 1e-9:
        return float(hues[0]) if len(hues) else 0.0
    return float(np.rad2deg(np.arctan2(y, x)) % 360.0)


def _peak_hue(hues: np.ndarray, weights: np.ndarray) -> float | None:
    if hues.size == 0 or float(weights.sum()) <= 0:
        return None
    hist, _ = np.histogram(hues, bins=BINS, range=(0.0, 360.0), weights=weights)
    # dairesel yumusatma
    smooth = hist + 0.5 * (np.roll(hist, 1) + np.roll(hist, -1))
    peak = int(np.argmax(smooth))
    center = (peak + 0.5) * (360.0 / BINS)
    near = np.array([hue_distance(float(h), center) <= 20.0 for h in hues])
    if not near.any():
        return center
    return _circular_mean(hues[near], weights[near])


def extract_palette(image: Image.Image) -> dict[str, Any]:
    """HSV filtreli (camurlu gri / saf siyah / asiri beyaz elenmis) 3 renk uretir."""
    small = image.convert("RGB").resize((96, 96), Image.BILINEAR)
    hsv = np.asarray(small.convert("HSV"), dtype=np.float32)
    h = hsv[..., 0] * (360.0 / 255.0)
    s = hsv[..., 1] / 255.0
    v = hsv[..., 2] / 255.0

    keep = (s >= 0.28) & (v >= 0.22) & (v <= 0.98)
    muddy = (s < 0.45) & (v < 0.40)          # camurlu koyu gri-kahve
    glare = (v > 0.92) & (s < 0.35)          # asiri beyaz
    keep &= ~(muddy | glare)

    total = h.size
    if int(keep.sum()) < max(40, int(total * 0.03)):
        return fallback_palette()

    hk = h[keep].astype(np.float64)
    sk = s[keep].astype(np.float64)
    vk = v[keep].astype(np.float64)
    weights = sk * (0.4 + vk)

    primary_h = _peak_hue(hk, weights)
    if primary_h is None:
        return fallback_palette()

    in_primary = np.array([hue_distance(float(x), primary_h) <= 25.0 for x in hk])
    p_s = float(np.average(sk[in_primary], weights=weights[in_primary])) if in_primary.any() else 0.8
    primary = _hex(primary_h, max(p_s, 0.72), 0.95)

    far = np.array([hue_distance(float(x), primary_h) >= MIN_SECONDARY_DISTANCE for x in hk])
    secondary_h: float
    far_mass = float(weights[far].sum()) if far.any() else 0.0
    if far.any() and far_mass >= 0.08 * float(weights.sum()):
        cand = _peak_hue(hk[far], weights[far])
        secondary_h = cand if cand is not None else (primary_h + 150.0) % 360.0
        if hue_distance(secondary_h, primary_h) < MIN_SECONDARY_DISTANCE:
            secondary_h = (primary_h + MIN_SECONDARY_DISTANCE + 10.0) % 360.0
    else:
        secondary_h = (primary_h + 150.0) % 360.0
    secondary = _hex(secondary_h, 0.62, 1.0)
    deep = _hex(primary_h, 0.55, 0.14)

    return {"primary": primary, "secondary": secondary, "deep": deep, "monochrome": False}


def to_data_uri(image: Image.Image, size: int = 640) -> str:
    img = image.convert("RGB")
    img.thumbnail((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=88, optimize=True)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def process_cover(raw: bytes) -> tuple[str | None, dict[str, Any]]:
    """Ham kapak baytlarindan (data_uri, palette) dondurur. Hata durumunda yedek palet."""
    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.load()
            palette = extract_palette(img)
            return to_data_uri(img), palette
    except Exception:
        log.exception("Kapak islenemedi")
        return None, fallback_palette()
