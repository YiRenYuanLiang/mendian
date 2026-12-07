# -*- coding: utf-8 -*-
"""生成元良门店 Android 与 Windows 图标：黑色背景 + 白色手机/门店标识。"""
import os
from PIL import Image, ImageDraw, ImageFilter

ANDROID_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_ROOT = os.path.dirname(ANDROID_ROOT)
OUT = os.path.join(ANDROID_ROOT, "app", "src", "main", "res")

C_TOP = (0, 0, 0)
C_MID = (0, 0, 0)
C_BOT = (0, 0, 0)

SS = 6  # 超采样倍数，保证缩放后抗锯齿


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, vertical=True):
    """生成对角渐变图。"""
    if C_TOP == C_MID == C_BOT:
        return Image.new("RGB", (size, size), C_TOP)
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (y + x * 0.35) / (size * 1.35) if vertical else (x + y * 0.35) / (size * 1.35)
            t = max(0.0, min(1.0, t))
            c = lerp(C_TOP, C_MID, t / 0.55) if t < 0.55 else lerp(C_MID, C_BOT, (t - 0.55) / 0.45)
            px[x, y] = c
    return img


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def draw_icon(size):
    """绘制传统方形图标（含黑色圆角背景）。size 为目标边长。"""
    S = size * SS
    g = gradient(S)
    mask = rounded_mask(S, int(S * 0.22))
    base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    base.paste(g, (0, 0), mask)
    d = ImageDraw.Draw(base)

    U = S / 108.0  # 以 108 viewport 为基准

    def R(v):
        return int(v * U)

    # ---- 手机外框（白色圆角矩形描边风格） ----
    # 用半透明白色.fill 让背景透出，形成玻璃感
    fx0, fy0, fx1, fy1 = R(30), R(20), R(78), R(90)
    # 外框实心白
    d.rounded_rectangle([fx0, fy0, fx1, fy1], radius=R(9), fill=(255, 255, 255, 255))
    # 屏幕内凹（露出渐变）
    sx0, sy0, sx1, sy1 = R(34), R(25), R(74), R(83)
    d.rounded_rectangle([sx0, sy0, sx1, sy1], radius=R(5), fill=C_MID + (255,))
    # 覆盖一层渐变到屏幕区域
    screen_grad = gradient(S).crop((sx0, sy0, sx1, sy1))
    smask = Image.new("L", screen_grad.size, 0)
    ImageDraw.Draw(smask).rounded_rectangle(
        [0, 0, screen_grad.size[0] - 1, screen_grad.size[1] - 1], radius=R(5), fill=255
    )
    base.paste(screen_grad, (sx0, sy0), smask)
    d = ImageDraw.Draw(base)

    # 听筒
    d.rounded_rectangle([R(48), R(21.5), R(60), R(23.5)], radius=R(1), fill=(255, 255, 255, 255))
    # Home 键
    d.ellipse([R(52), R(85.5), R(56), R(89.5)], fill=(255, 255, 255, 255))

    # ---- 屏幕内：门店/收银台图形（白色） ----
    # 招牌顶棚
    d.rounded_rectangle([R(39), R(33), R(69), R(39)], radius=R(2), fill=(255, 255, 255, 255))
    # 顶棚条纹（渐变蓝点缀）
    for i in range(5):
        bx = R(41 + i * 5.6)
        d.rounded_rectangle([bx, R(33), bx + R(2), R(39)], radius=R(1), fill=C_MID + (255,))
    # 店门 / 主体
    d.rounded_rectangle([R(42), R(42), R(66), R(66)], radius=R(3), fill=(255, 255, 255, 235))
    # 门内渐变
    door = gradient(S).crop((R(45), R(46), R(63), R(66)))
    dmask = Image.new("L", door.size, 0)
    ImageDraw.Draw(dmask).rounded_rectangle([0, 0, door.size[0] - 1, door.size[1] - 1], radius=R(2), fill=255)
    base.paste(door, (R(45), R(46)), dmask)
    d = ImageDraw.Draw(base)
    # 门把手
    d.ellipse([R(59), R(55), R(61), R(57)], fill=(255, 255, 255, 255))
    # 数据条（门店经营）
    d.rounded_rectangle([R(40), R(70), R(52), R(73)], radius=R(1.5), fill=(255, 255, 255, 230))
    d.rounded_rectangle([R(40), R(76), R(62), R(79)], radius=R(1.5), fill=(255, 255, 255, 210))

    return base.resize((size, size), Image.LANCZOS)


def draw_foreground(size):
    """绘制 adaptive icon 前景（透明背景，白色图形），108 viewport。"""
    S = size * SS
    base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(base)
    U = S / 108.0

    def R(v):
        return int(v * U)

    # 手机外框
    d.rounded_rectangle([R(30), R(20), R(78), R(90)], radius=R(9), fill=(255, 255, 255, 255))
    # 屏幕（透明镂空，露出底层背景）
    transparent = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    smask = Image.new("L", (R(40), R(58)), 0)
    ImageDraw.Draw(smask).rounded_rectangle([0, 0, R(40) - 1, R(58) - 1], radius=R(5), fill=255)
    base.paste(transparent.crop((0, 0, R(40), R(58))), (R(34), R(25)), smask)
    d = ImageDraw.Draw(base)
    # 听筒
    d.rounded_rectangle([R(48), R(21.5), R(60), R(23.5)], radius=R(1), fill=(255, 255, 255, 255))
    d.ellipse([R(52), R(85.5), R(56), R(89.5)], fill=(255, 255, 255, 255))
    # 招牌顶棚
    d.rounded_rectangle([R(39), R(33), R(69), R(39)], radius=R(2), fill=(255, 255, 255, 255))
    for i in range(5):
        bx = R(41 + i * 5.6)
        d.rounded_rectangle([bx, R(33), bx + R(2), R(39)], radius=R(1), fill=(0, 0, 0, 0))
    # 店门
    d.rounded_rectangle([R(42), R(42), R(66), R(66)], radius=R(3), fill=(255, 255, 255, 235))
    dmask = Image.new("L", (R(18), R(20)), 0)
    ImageDraw.Draw(dmask).rounded_rectangle([0, 0, R(18) - 1, R(20) - 1], radius=R(2), fill=255)
    base.paste(transparent.crop((0, 0, R(18), R(20))), (R(45), R(46)), dmask)
    d = ImageDraw.Draw(base)
    d.ellipse([R(59), R(55), R(61), R(57)], fill=(255, 255, 255, 255))
    d.rounded_rectangle([R(40), R(70), R(52), R(73)], radius=R(1.5), fill=(255, 255, 255, 230))
    d.rounded_rectangle([R(40), R(76), R(62), R(79)], radius=R(1.5), fill=(255, 255, 255, 210))

    return base.resize((size, size), Image.LANCZOS)


DENSITIES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

def save_desktop_icons():
    """Write the same black-background artwork used by the APK to Electron."""
    desktop_dir = os.path.join(PROJECT_ROOT, "desktop", "app")
    os.makedirs(desktop_dir, exist_ok=True)
    icon = draw_icon(512)
    icon.save(os.path.join(desktop_dir, "icon.png"))
    icon.save(
        os.path.join(desktop_dir, "icon.ico"),
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


if __name__ == "__main__":
    import sys
    preview_only = "--preview" in sys.argv

    if preview_only:
        preview_dir = os.path.join(os.path.dirname(__file__), "preview")
        os.makedirs(preview_dir, exist_ok=True)
        img = draw_icon(512)
        img.save(os.path.join(preview_dir, "icon_preview.png"))
        # 前景单独预览（深色背景衬托）
        fg = draw_foreground(512)
        bg = Image.new("RGBA", (512, 512), (20, 24, 40, 255))
        bg.alpha_composite(fg)
        bg.convert("RGB").save(os.path.join(preview_dir, "fg_preview.png"))
        print("preview saved in", preview_dir)
    else:
        for density, size in DENSITIES.items():
            folder = os.path.join(OUT, "mipmap-" + density)
            os.makedirs(folder, exist_ok=True)
            img = draw_icon(size)
            img.save(os.path.join(folder, "ic_launcher.png"))
            # adaptive 前景：108dp viewport，各密度对应像素 = size * 108/48
            fg_size = int(size * 108 / 48)
            fg_folder = os.path.join(OUT, "drawable-" + density)
            os.makedirs(fg_folder, exist_ok=True)
            draw_foreground(fg_size).save(os.path.join(fg_folder, "ic_launcher_foreground.png"))
            print(density, "mipmap", size, "| foreground", fg_size, "saved")
        save_desktop_icons()
        print("all mipmaps + adaptive foreground generated")
