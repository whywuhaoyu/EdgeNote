"""Turn verified Windows HWND frames into two preview clips per paid ball."""
import argparse
import json
from pathlib import Path

from PIL import Image


def preview(source, output, observed):
    frames = []
    for index in range(8):
        with Image.open(source / f"{index:02}.png") as raw:
            surface = raw.crop(observed["surface"]).convert("RGB")
        surface = surface.resize((surface.width * 2, surface.height * 2), Image.Resampling.LANCZOS)
        frames.append(surface)
    elapsed = observed["elapsedMs"]
    durations = [max(50, later - earlier) for earlier, later in zip(elapsed, elapsed[1:])]
    frames[0].save(output, format="GIF", save_all=True, append_images=frames[1:],
                   duration=durations + [250], loop=0, disposal=1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("output", type=Path)
    options = parser.parse_args()
    report = json.loads((options.run / "results.json").read_bytes())
    if report["scope"] != "windows-sales-content" or report["errors"] or len(report.get("saleBallFrames", [])) != 12:
        parser.exit(1, "需要完成且无错误的 12 组 Windows 实球验收。\n")
    options.output.mkdir(parents=True, exist_ok=True)
    seen = set()
    for item in report["saleBallFrames"]:
        state = {"idle": "日常", "deadline": "临期"}[item["scene"]]
        target = options.output / f'{item["name"]}-{state}.gif'
        if target in seen:
            parser.exit(1, "实球验收出现重复项目。\n")
        seen.add(target)
        source = options.run / item["folder"]
        preview(source, target, json.loads((source / "capture.json").read_bytes()))
    print(f"已生成 {len(seen)} 段窗口实拍：{options.output}")


if __name__ == "__main__":
    main()
