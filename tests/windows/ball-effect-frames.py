"""在已核对 PID 的 HWND 上取样，统计读数区域外的实际帧差。"""
import itertools
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time

from PIL import Image, ImageChops, ImageDraw, ImageFont


HERE = Path(__file__).resolve().parent
SAMPLES = (0, .18, .37, .59, .81, 1.04, 1.28, 1.53)


def outline(size, description, exclude_readout):
    mask = Image.new("L", size)
    draw = ImageDraw.Draw(mask)
    left, top, right, bottom = description["surface"]
    box = (left + 1, top + 1, right - 2, bottom - 2)
    if description["shape"] == "circle":
        draw.ellipse(box, fill=255)
    else:
        radius = (bottom - top) * (.5 if description["shape"] == "capsule" else .28)
        draw.rounded_rectangle(box, radius=radius, fill=255)
    if exclude_readout:
        for x1, y1, x2, y2 in description["foreground"]:
            draw.rectangle((x1 - 1, y1 - 1, x2 + 1, y2 + 1), fill=0)
    return mask


def capture(config, target):
    if config.get("recordClip"):
        # Keep the sampler in one process to avoid a Python startup delay per native frame.
        original = sys.argv
        try:
            sys.argv = [str(HERE / "print-owned.py"), str(config["hwnd"]), str(config["pid"]), str(target)]
            runpy.run_path(sys.argv[0], run_name="__main__")
        finally:
            sys.argv = original
        return
    subprocess.run([sys.executable, str(HERE / "print-owned.py"), str(config["hwnd"]),
                    str(config["pid"]), str(target)], check=True, creationflags=subprocess.CREATE_NO_WINDOW)


def grab(config):
    folder = Path(config["folder"])
    folder.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    images = []
    elapsed = []
    cycle = config.get("cycleMs", 0) / 1000
    sample_count = max(8, round(cycle * 12.5)) if config.get("recordClip") else 8
    sample_times = tuple(cycle * i / (sample_count - 1) for i in range(sample_count)) if cycle else SAMPLES
    capture_folder = folder / "clip" if config.get("recordClip") else folder
    capture_folder.mkdir(exist_ok=True)
    for i, offset in enumerate(sample_times):
        time.sleep(max(0, start + offset - time.monotonic()))
        target = capture_folder / f"{i:02}.png"
        capture(config, target)
        with Image.open(target) as image:
            images.append(image.convert("RGB"))
        elapsed.append(round(1000 * (time.monotonic() - start)))
    assert all(image.size == images[0].size for image in images), "取样时球窗体大小发生变化"
    assert list(images[0].size) == config["size"], "窗口尺寸和前景坐标不一致"
    mask = outline(images[0].size, config, True)
    area = mask.histogram()[255]
    assert area > 200, "读数区域之外可测像素过少"
    best = 0
    pair = [0, 0]
    measured = [round(i * (len(images)-1) / 7) for i in range(8)]
    if capture_folder != folder:
        for index, source in enumerate(measured):
            images[source].save(folder / f"{index:02}.png")
    for i, j in itertools.combinations(measured, 2):
        red, green, blue = ImageChops.difference(images[i], images[j]).split()
        color_change = ImageChops.lighter(red, ImageChops.lighter(green, blue))
        changed = color_change.point(lambda x: 255 if x >= 16 else 0)
        count = ImageChops.multiply(changed, mask).histogram()[255]
        if count > best:
            best, pair = count, [i, j]
    result = {"size": list(images[0].size), "area": area, "changed": best, "ratio": best / area,
              "mostChangedFrames": pair, "elapsedMs": elapsed}
    if cycle:
        durations = [max(10, right - left) for left, right in zip(elapsed, elapsed[1:])]
        images[0].save(folder / "完整日常循环.gif", append_images=images[1:], save_all=True,
                       duration=[*durations, 10], loop=0, disposal=1)
    (folder / "capture.json").write_text(json.dumps({**result, **config}, ensure_ascii=False),
                                         encoding="utf-8")
    return result


def reference(config):
    assert config["file"] in ("no-effect.png", "no-glyphs.png")
    capture(config, Path(config["folder"]) / config["file"])
    return {}


def changed_pixels(first, second, threshold):
    red, green, blue = ImageChops.difference(first, second).split()
    return ImageChops.lighter(red, ImageChops.lighter(green, blue)).point(lambda v: 255 if v >= threshold else 0)


def ink(config):
    folder = Path(config["folder"])
    with Image.open(folder / "no-effect.png") as first, Image.open(folder / "no-glyphs.png") as second:
        base, blank = first.convert("RGB"), second.convert("RGB")
    assert list(base.size) == list(blank.size) == config["size"]
    # The two captures differ only in glyph paint. This also covers the browser's own ellipsis.
    glyphs = ImageChops.multiply(outline(base.size, config, False), changed_pixels(base, blank, 16))
    glyphs.save(folder / "ink-mask.png")
    counts = []
    for index in range(len(SAMPLES)):
        with Image.open(folder / f"{index:02}.png") as sample:
            change = changed_pixels(base, sample.convert("RGB"), 12)
        counts.append(ImageChops.multiply(glyphs, change).histogram()[255])
    result = {"pixels": glyphs.histogram()[255], "peakChanged": max(counts), "changedByFrame": counts}
    (folder / "ink.json").write_text(json.dumps(result), encoding="utf-8")
    return result


def gallery(config):
    root = Path(config["folder"])
    scene = config.get("scene", "idle")
    titles = {"idle": "实球动效", "empty": "空闲动效", "upcoming": "下一件动效"}
    rows = config["rows"]
    assert rows
    fonts = Path(os.environ["WINDIR"]) / "Fonts"
    ink = "#243934"
    normal = ImageFont.truetype(str(fonts / "msyh.ttc"), 16)
    bold = ImageFont.truetype(str(fonts / "msyhbd.ttc"), 16)
    frames = []
    captures = []
    for row in rows:
        folder = root / scene / row["id"]
        sample = json.loads((folder / "capture.json").read_text(encoding="utf-8"))
        captures.append((row, folder, outline(tuple(sample["size"]), sample, False)))
    for i in range(len(SAMPLES)):
        page = Image.new("RGB", (880, 10 + 120 * ((len(rows) + 4) // 5)), "#F5F3E9")
        drawer = ImageDraw.Draw(page)
        for n, (row, folder, mask) in enumerate(captures):
            col, line = n % 5, n // 5
            x, y = 62 + col * 162, 7 + line * 120
            if col == 0:
                drawer.text((28, y + 49), row["category"], font=bold, fill=ink, anchor="mm")
                drawer.line((62, y + 116, 857, y + 116), fill="#DEDCD2")
            with Image.open(folder / f"{i:02}.png") as raw:
                ball = raw.convert("RGBA")
            ball.putalpha(mask)
            ball.thumbnail((148, 80), Image.Resampling.LANCZOS)
            page.paste(ball, (x + (154 - ball.width) // 2, y + (85 - ball.height) // 2), ball)
            drawer.text((x + 77, y + 99), row["name"], font=normal, fill=ink, anchor="mm")
        frames.append(page)
    target = root / (titles[scene] + ".gif")
    frames[0].save(target, format="GIF", append_images=frames[1:], save_all=True,
                   duration=[180, 190, 220, 220, 230, 240, 250, 240], loop=0, disposal=1)
    return {"file": target.name, "frames": len(frames), "size": frames[0].size}


if __name__ == "__main__":
    request = json.load(sys.stdin)
    result = {"gallery": gallery, "grab": grab, "reference": reference, "ink": ink}[sys.argv[1]](request)
    print(json.dumps(result, ensure_ascii=True))
