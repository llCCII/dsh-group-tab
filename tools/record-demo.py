# -*- coding: utf-8 -*-
"""录制「工作群」tab 演示 GIF。

为什么需要你手动跑一次：GIF 必须是**真界面**，而录制要求 DSH 窗口在前台、右侧栏停在工作群 tab。
脚本会自己找窗口、自己裁右侧栏、自己合成 GIF，你只要保证那一屏开着。

用法（在 DSH 里把右侧栏切到「工作群」后执行）：

    python tools/record-demo.py

可选参数：
    --title  窗口标题关键词（默认 "DSH"，找不到时脚本会列出候选让你挑）
    --pid    直接指定进程号，最稳
    --crop   右侧栏占窗口宽度的比例（默认 0.34，即只截右边三分之一）
    --frames 帧数（默认 24），--interval 间隔秒（默认 0.35）
    --out    输出路径（默认 preview/workgroup-demo.gif）

产物：preview/workgroup-demo.gif（≤900px 宽、≤3MB，GitHub README 用 jsDelivr 引用即可）
"""
from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wt
import time
from pathlib import Path

from PIL import Image, ImageGrab

ROOT = Path(__file__).resolve().parents[1]
FRAMES = ROOT / "_frames"

SKIP_CLASS = ("Progman", "Shell_TrayWnd", "Windows.UI.Core.CoreWindow",
              "CEF-OSC-WIDGET", "ThumbnailDeviceHelperWnd")
user32 = ctypes.windll.user32
WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wt.HWND, wt.LPARAM)


def list_windows() -> list[tuple]:
    out: list[tuple] = []

    def cb(hwnd, _):
        # 注意：Electron 主窗口**没有标题**且 IsWindowVisible 可能为 False，但仍可截屏，
        # 所以这里既不按标题过滤、也不按可见性过滤，只看尺寸 + 跳过桌面/任务栏/输入法层。
        n = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(n + 1)
        if n:
            user32.GetWindowTextW(hwnd, buf, n + 1)
        cls = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(hwnd, cls, 256)
        if cls.value in SKIP_CLASS:
            return True
        pid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        r = wt.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(r))
        w, h = r.right - r.left, r.bottom - r.top
        if w > 700 and h > 400:
            out.append((hwnd, buf.value, pid.value, r.left, r.top, w, h, cls.value))
        return True

    user32.EnumWindows(WNDENUMPROC(cb), 0)
    return out


def pick(title: str, pid: int | None) -> tuple:
    wins = list_windows()
    if pid:
        hit = [w for w in wins if w[2] == pid]
        if hit:
            hit.sort(key=lambda w: w[5] * w[6], reverse=True)
            return hit[0]
        print(f"pid={pid} 没有 >700x400 的窗口，当前可选：")
        for w in sorted(wins, key=lambda w: w[5] * w[6], reverse=True)[:10]:
            print(f"  pid={w[2]:<6} {w[5]}x{w[6]}  {w[7][:24]}  {w[1][:40]}")
        raise SystemExit("用 --pid 指定上面任意一个")
    cands = [w for w in wins if title.lower() in w[1].lower()]
    if not cands:
        print("没找到含关键词的窗口，当前可选：")
        for w in sorted(wins, key=lambda w: w[5] * w[6], reverse=True)[:10]:
            print(f"  pid={w[2]:<6} {w[5]}x{w[6]}  {w[7][:24]}  {w[1][:40]}")
        raise SystemExit("用 --pid 指定上面任意一个")
    cands.sort(key=lambda w: w[5] * w[6], reverse=True)
    return cands[0]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--title", default="DSH")
    ap.add_argument("--pid", type=int, default=None)
    ap.add_argument("--crop", type=float, default=0.34, help="只截右侧这一比例（右侧栏）")
    ap.add_argument("--roi", default=None,
                    help="精确裁剪，窗口比例 l,t,r,b（如 0.775,0.02,1.0,0.62）；给了就覆盖 --crop")
    ap.add_argument("--frames", type=int, default=24)
    ap.add_argument("--interval", type=float, default=0.35)
    ap.add_argument("--out", default=str(ROOT / "preview" / "workgroup-demo.gif"))
    a = ap.parse_args()

    hwnd, title, pid, x, y, w, h, cls = pick(a.title, a.pid)
    print(f"窗口：{title[:50]}  pid={pid}  {w}x{h}")
    user32.ShowWindow(hwnd, 9)
    user32.SetForegroundWindow(hwnd)
    time.sleep(1.2)

    cw = int(w * a.crop)
    box = (x + w - cw, y, x + w, y + h)
    if a.roi:
        l, t, r, b = (float(v) for v in a.roi.split(","))
        box = (x + int(w * l), y + int(h * t), x + int(w * r), y + int(h * b))
    FRAMES.mkdir(parents=True, exist_ok=True)
    for f in FRAMES.glob("*.png"):
        f.unlink()
    print(f"只截右侧栏：{box[2]-box[0]}x{box[3]-box[1]}")
    for i in range(a.frames):
        ImageGrab.grab(bbox=box, all_screens=True).save(FRAMES / f"f{i:03d}.png")
        time.sleep(a.interval)

    imgs = [Image.open(p).convert("RGB") for p in sorted(FRAMES.glob("*.png"))]
    if not imgs:
        raise SystemExit("没截到帧")
    # 目标：宽 ≤900px
    scale = min(1.0, 900 / imgs[0].width)
    if scale < 1.0:
        imgs = [im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)
                for im in imgs]
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    # 两帧一组去重，避免静止画面把体积撑爆
    frames = [im.quantize(colors=128, method=Image.MEDIANCUT) for im in imgs]
    frames[0].save(out, save_all=True, append_images=frames[1:],
                   duration=int(a.interval * 1000), loop=0, optimize=True)
    size = out.stat().st_size
    print(f"GIF：{out}  {out.stat().st_size/1024:.0f} KB  帧 {len(frames)}  "
          f"{imgs[0].width}x{imgs[0].height}")
    if size > 3 * 1024 * 1024:
        print("!! 超过 3MB，调小 --crop / --frames / 或把 colors 降到 64")
    for f in FRAMES.glob("*.png"):
        f.unlink()
    FRAMES.rmdir()
    print("下一步：git add preview/workgroup-demo.gif && git commit -m 'docs: add demo gif'")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
