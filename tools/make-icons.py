from PIL import Image, ImageDraw, ImageFont
import os

dst = r"C:\Users\konopelko-shumkovski\fifine\opendeck-opencode-status\assets"

def font(size):
    for path in [
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
    ]:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()

def icon(size, text, accent, out):
    img = Image.new("RGB", (size, size), (11, 15, 20))
    d = ImageDraw.Draw(img)
    bar = max(4, size // 24)
    d.rectangle([0, 0, size, bar], fill=accent)
    d.rectangle([bar, bar, size - bar - 1, size - bar - 1], outline=(30, 41, 59), width=max(1, size // 64))
    f = font(int(size * 0.38))
    bbox = d.textbbox((0, 0), text, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(((size - tw) / 2 - bbox[0], (size - th) / 2 - bbox[1] + size * 0.02), text, font=f, fill=(229, 231, 235))
    img.save(os.path.join(dst, out), "PNG", optimize=True)

icon(256, "OC", (34, 197, 94), "plugin-icon.png")
icon(128, "OC", (245, 158, 11), "action-icon.png")
icon(128, "OC", (239, 68, 68), "category-icon.png")

for name in ["key-idle", "key-busy", "key-wait", "key-offline"]:
    src = os.path.join(dst, name + ".png")
    img = Image.open(src)
    img.resize((img.width * 2, img.height * 2), Image.LANCZOS).save(os.path.join(dst, name + "@2x.png"), "PNG", optimize=True)

print("icons generated")
