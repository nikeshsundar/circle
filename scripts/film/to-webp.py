"""Puts the pictures of the film together: python to-webp.py <folder> <out.webp>"""
import glob, os, sys
from PIL import Image, ImageChops

MS = 50
kept = []
for path in sorted(glob.glob(os.path.join(sys.argv[1], '*.png'))):
    picture = Image.open(path).convert('RGB')
    # The same picture for longer costs nothing.
    if kept and ImageChops.difference(kept[-1][0], picture).getbbox() is None:
        kept[-1][1] += MS
    else:
        kept.append([picture, MS])
kept[-1][1] += 1200
pictures, times = zip(*kept)
pictures[0].save(sys.argv[2], 'WEBP', save_all=True, append_images=pictures[1:], duration=list(times), loop=0, quality=68, method=4, minimize_size=False)
print(f'{len(kept)} different ones, {sum(times) / 1000:.1f} s, {os.path.getsize(sys.argv[2]) / 1e6:.2f} MB')
