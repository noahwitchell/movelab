# Bump the build number so phones fetch fresh files instead of cached ones (GitHub Pages caches for 10 min).
# Run before each push: python3 tools/bump.py
import glob, os, re
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
s = open('common.js').read()
n = int(re.search(r"BUILD = 'build (\d+)'", s).group(1)) + 1
for f in glob.glob('*.html') + glob.glob('*.js'):
    t = open(f).read()
    t2 = re.sub(r'\?v=\d+', f'?v={n}', t).replace("BUILD = 'build %d'" % (n - 1), "BUILD = 'build %d'" % n)
    if t2 != t: open(f, 'w').write(t2)
print('build', n)
