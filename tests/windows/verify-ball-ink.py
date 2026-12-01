"""Verify visible glyph pixels against the actual ellipse painted by the test design."""
import json
import sys
from PIL import Image

geometry = json.loads(sys.argv[2])
ink = geometry['ink']
cx, cy = geometry['center']
rx, ry = geometry['radii']
im = Image.open(sys.argv[1]).convert('RGB')
pixels = im.load()
distances = []
for y in range(im.height):
    for x in range(im.width):
        if max(abs(a - b) for a, b in zip(pixels[x, y], ink)) <= 10:
            distances.append(((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2)
assert len(distances) >= 4, (im.size, ink, len(distances))
assert max(distances) < 1, (sys.argv[1], max(distances))
print(json.dumps({'pixels': len(distances), 'outermostRadiusRatio': round(max(distances) ** .5, 3)}))
