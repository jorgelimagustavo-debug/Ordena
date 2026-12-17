#!/usr/bin/env python3
"""Extrai as fotos e vídeos reais embutidos no site original (base64) e gera
versões otimizadas (AVIF + WebP + JPG de fallback, em várias larguras).

Uso (a partir de sites/posto-campos):
    python3 scripts/optimize-media.py

Requer: Pillow com suporte a AVIF/WebP e ffmpeg (para os vídeos).
"""
import base64
import json
import os
import re
import subprocess
import sys
import tempfile

from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGINAL = os.path.join(ROOT, "_original", "index-original.html")
IMG_OUT = os.path.join(ROOT, "assets", "img")
VID_OUT = os.path.join(ROOT, "assets", "video")

# Ordem em que as mídias aparecem no HTML original -> nome final.
# (índice: nome) — None = ignorar.
NAMES = {
    0: "padaria-cafe", 1: "croissant-morangos", 2: "cafe-por-do-sol",
    3: "chocolate-quente", 4: "cafe-xicara-campos", 5: "bombas-chocolate",
    6: "pao-na-chapa", 7: "croissant-chocolate-quente", 8: "sucos-laranja",
    9: "sorvete-pote", 10: "sorvete-casquinha", 11: "kids-estrutura",
    12: "kids-brinquedos", 13: "kids-letreiro", 14: "troca-de-oleo",
    15: None, 16: "video-boas-vindas", 17: None,
    18: "video-espaco-kids", 19: "fachada-cobertura", 20: "marca-totem",
}
# Quadros extraídos do vídeo de boas-vindas (fotos reais do próprio posto).
FRAMES = {"conveniencia-loja": 4.0, "padaria-vitrine": 10.0, "sorveteria-balcao": 12.0}
WIDTHS = [480, 800, 1200]


def save_variants(img, name, manifest):
    img = ImageOps.exif_transpose(img).convert("RGB")
    w0, h0 = img.size
    widths = sorted({w for w in WIDTHS if w < w0} | {min(w0, WIDTHS[-1])})
    for w in widths:
        h = round(h0 * w / w0)
        im = img.resize((w, h), Image.LANCZOS) if w != w0 else img
        im.save(os.path.join(IMG_OUT, f"{name}-{w}.avif"), quality=52, speed=4)
        im.save(os.path.join(IMG_OUT, f"{name}-{w}.webp"), quality=78, method=6)
    # Um único JPG de fallback (navegadores antigos), na largura intermediária.
    fw = widths[min(1, len(widths) - 1)]
    fb = img.resize((fw, round(h0 * fw / w0)), Image.LANCZOS)
    fb.save(os.path.join(IMG_OUT, f"{name}-{fw}.jpg"), quality=80, optimize=True, progressive=True)
    manifest[name] = {"w": w0 if w0 <= WIDTHS[-1] else WIDTHS[-1],
                      "h": round(h0 * min(w0, WIDTHS[-1]) / w0),
                      "widths": widths, "fallback": fw}


def main():
    os.makedirs(IMG_OUT, exist_ok=True)
    os.makedirs(VID_OUT, exist_ok=True)
    html = open(ORIGINAL, encoding="utf-8").read()
    blobs = re.findall(r"data:([a-z/+0-9.-]+);base64,([A-Za-z0-9+/=]+)", html)
    manifest = {}
    tmp = tempfile.mkdtemp()
    for i, (mime, b64) in enumerate(blobs):
        name = NAMES.get(i)
        if not name:
            continue
        raw = base64.b64decode(b64)
        if mime == "video/mp4":
            src = os.path.join(tmp, f"{name}.mp4")
            open(src, "wb").write(raw)
            dst = os.path.join(VID_OUT, f"{name}.mp4")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-c:v", "libx264",
                            "-preset", "slow", "-crf", "27", "-pix_fmt", "yuv420p",
                            "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", dst], check=True)
            if os.path.getsize(dst) > len(raw):  # mantém o original se ficou maior
                open(dst, "wb").write(raw)
            # Pôster do vídeo em resolução cheia (os do site original tinham 270 px).
            pp = os.path.join(tmp, f"{name}-poster.png")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "1", "-i", src,
                            "-frames:v", "1", pp], check=True)
            save_variants(Image.open(pp), name.replace("video-", "poster-"), manifest)
            if name == "video-boas-vindas":
                for fname, t in FRAMES.items():
                    fp = os.path.join(tmp, f"{fname}.png")
                    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(t), "-i", src,
                                    "-frames:v", "1", fp], check=True)
                    save_variants(Image.open(fp), fname, manifest)
            continue
        fp = os.path.join(tmp, f"{name}.jpg")
        open(fp, "wb").write(raw)
        save_variants(Image.open(fp), name, manifest)
    with open(os.path.join(IMG_OUT, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1, sort_keys=True)
    print(f"{len(manifest)} imagens otimizadas.")


if __name__ == "__main__":
    sys.exit(main())
