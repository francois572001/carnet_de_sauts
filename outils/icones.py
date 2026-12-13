"""Génère les icônes PNG de l'appli (canopée blanche sur fond bleu), sans dépendance."""
import math, struct, sys, zlib

BG = (20, 54, 93)
FG = (255, 255, 255)
ACC = (242, 166, 59)


def pixel(x, y, n):
    # coordonnées normalisées -1..1, la zone utile reste dans le cercle central (icône "maskable")
    u, v = (x + .5) / n * 2 - 1, (y + .5) / n * 2 - 1
    cx, cy, R = 0, -0.05, 0.5
    # canopée : demi-ellipse
    if v <= cy and (u / R) ** 2 + ((v - cy) / (R * .62)) ** 2 <= 1:
        # cellules : bandes plus foncées
        cell = int((u + R) / (2 * R) * 5)
        return FG if cell % 2 == 0 else (225, 232, 240)
    # suspentes : 4 droites de la base de la canopée vers le parachutiste
    px, py = 0, 0.42
    for bx in (-R, -R / 3, R / 3, R):
        t = (v - cy) / (py - cy)
        if 0 <= t <= 1:
            lx = bx + (px - bx) * t
            if abs(u - lx) < 0.012:
                return FG
    # parachutiste
    if u ** 2 + (v - 0.47) ** 2 <= 0.055 ** 2:
        return ACC
    return BG


def png(n, path):
    raw = b''.join(b'\0' + b''.join(bytes(pixel(x, y, n)) for x in range(n)) for y in range(n))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0)) + \
        chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    open(path, 'wb').write(data)


if __name__ == '__main__':
    out = sys.argv[1]
    png(192, out + '/icon-192.png')
    png(512, out + '/icon-512.png')
