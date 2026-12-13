# Puts the raw shots of render-previews.js side by side (before | after) as the JPEGs in ../previews.
# Usage: python3 compose-previews.py <shots dir>
import sys, os
from PIL import Image
S = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'previews')
os.makedirs(OUT, exist_ok=True)
pairs = {k: (f'{k}-before.png', f'{k}-after.png') for k in ('street', 'top', 'car', 'tree')}
pairs['parallax'] = ('pom-after-pom0.png', 'pom-after-pom1.png')
for k, (a, b) in pairs.items():
    A, B = Image.open(os.path.join(S, a)).convert('RGB'), Image.open(os.path.join(S, b)).convert('RGB')
    w, h = A.size[0] * 5 // 7, A.size[1] * 5 // 7
    im = Image.new('RGB', (w * 2 + 8, h), (255, 255, 255))
    im.paste(A.resize((w, h), Image.LANCZOS), (0, 0))
    im.paste(B.resize((w, h), Image.LANCZOS), (w + 8, 0))
    im.save(os.path.join(OUT, f'{k}.jpg'), quality=88)
# contact sheet of the maps
M = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'maps')
keys = ['brick', 'concrete', 'asphalt', 'paving', 'rooftiles', 'bark', 'foliage', 'grass']
T = 200
sheet = Image.new('RGB', (T * 4 + 30, T * len(keys) + 7 * 10), (255, 255, 255))
for i, k in enumerate(keys):
    for j, m in enumerate(('albedo', 'normal', 'roughness', 'height')):
        sheet.paste(Image.open(os.path.join(M, f'{k}-{m}.jpg')).convert('RGB').resize((T, T), Image.LANCZOS), (j * (T + 10), i * (T + 10)))
sheet.save(os.path.join(OUT, 'maps-sheet.jpg'), quality=88)
