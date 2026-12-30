"""Draws the avatar's icon: a tree whose crown is a voice wave. Not part of any
build; run it from this folder after changing the design (needs Pillow)."""

from PIL import Image, ImageDraw

S = 1024
K = 4  # drawn larger, then reduced, for smooth edges
BG = (26, 24, 23, 255)
ACCENT = (203, 124, 94, 255)
LIGHT = (232, 168, 140, 255)
TRUNK = (214, 205, 196, 255)


def canvas():
    im = Image.new("RGBA", (S * K, S * K), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([v * K for v in (61, 61, 963, 963)], radius=225 * K, fill=BG)
    return im, d


def line(d, a, b, width, color):
    d.line([(a[0] * K, a[1] * K), (b[0] * K, b[1] * K)], fill=color, width=width * K)
    for x, y in (a, b):
        r = width / 2
        d.ellipse([(x - r) * K, (y - r) * K, (x + r) * K, (y + r) * K], fill=color)


def reduce(im):
    return im.resize((S, S), Image.LANCZOS)


def full():
    im, d = canvas()
    line(d, (512, 600), (512, 830), 60, TRUNK)
    for side in (-1, 1):
        line(d, (512, 800), (512 + side * 112, 855), 36, TRUNK)  # roots
        line(d, (512, 700), (512 + side * 150, 600), 38, TRUNK)  # branches
    for x, height, color in ((232, 130, ACCENT), (372, 250, ACCENT), (512, 370, LIGHT), (652, 250, ACCENT), (792, 130, ACCENT)):
        line(d, (x, 390 - height / 2), (x, 390 + height / 2), 80, color)
    return reduce(im)


def small():
    """For 16 to 48 px, where five bars and the branches run together."""
    im, d = canvas()
    line(d, (512, 620), (512, 820), 110, TRUNK)
    for x, height, color in ((292, 230, ACCENT), (512, 420, LIGHT), (732, 230, ACCENT)):
        line(d, (x, 420 - height / 2), (x, 420 + height / 2), 140, color)
    return reduce(im)


if __name__ == "__main__":
    big, little = full(), small()
    big.resize((1024, 1024), Image.LANCZOS).save("icon.png")
    sizes = (16, 24, 32, 48, 64, 128, 256)
    frames = [(little if s <= 48 else big).resize((s, s), Image.LANCZOS) for s in sizes]
    frames[-1].save("icon.ico", sizes=[(s, s) for s in sizes], append_images=frames[:-1])
