"""Build a UI-only reference comparison from actual browser captures."""
from pathlib import Path
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
reference = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(r'D:\mo\RJ01744175\RougeInMastersBelly\docs\ui_screenshots\02_current_title_settings.png')
output = ROOT / 'tests/ui-visual/style-comparison.png'
font_file = Path('C:/Windows/Fonts/msyh.ttc')
font = ImageFont.truetype(str(font_file), 21)
small = ImageFont.truetype(str(font_file), 18)
title_font = ImageFont.truetype(str(font_file), 34)
board = Image.new('RGB', (1544, 980), '#050506')
draw = ImageDraw.Draw(board)
draw.text((28, 22), 'UI 风格对照', font=title_font, fill='#F4EFE3')
draw.text((28, 74), '左侧仅截取参考界面的控件区域；右侧均为本项目实际浏览器截图。', font=font, fill='#A19C91')

panels = [
    ('参考 · 按钮与边框', reference, (46, 202, 375, 577)),
    ('新版 · 手机设置', ROOT / 'tests/ui-visual/rouge-review/main-settings-switches-390x844.png', None),
    ('新版 · 手机背包', ROOT / 'tests/ui-visual/theme-smoke/inventory-portrait.png', None),
    ('新版 · 320px 开局分配', ROOT / 'tests/ui-visual/rouge-review/start-allocate-320x568.png', None),
]
for index, (label, source, crop) in enumerate(panels):
    x = 28 + index * 379
    draw.text((x, 126), label, font=font, fill='#E3B65A')
    image = Image.open(source).convert('RGB')
    if crop:
        image = image.crop(crop)
    ratio = min(350 / image.width, 760 / image.height)
    image = image.resize((round(image.width * ratio), round(image.height * ratio)), Image.Resampling.LANCZOS)
    board.paste(image, (x + (350 - image.width) // 2, 169))
    if index == 0:
        y = 169 + image.height + 28
        for text, color in [('墨黑底 · 象牙白细边', '#F4EFE3'), ('金色选中与角饰', '#E3B65A'), ('朱红主要操作', '#F2947E'), ('本地像素字体', '#F4EFE3')]:
            draw.text((x + 4, y), text, font=small, fill=color)
            y += 35

draw.line((28, 945, 1516, 945), fill='#58564F')
draw.text((28, 952), '截图尺寸覆盖：1280×720 / 390×844 / 844×390 / 320×568', font=small, fill='#A19C91')
board.save(output)
print(output)
