"""把 snap.json 嵌进 src.html，生成可以直接打开的 index.html。用法：python3 build.py"""
from pathlib import Path
d = Path(__file__).parent
html = (d / 'src.html').read_text(encoding='utf-8')
assert html.count('/*DATA*/') == 1
(d / 'index.html').write_text(html.replace('/*DATA*/', (d / 'snap.json').read_text(encoding='utf-8').replace('</', '<\\/')), encoding='utf-8')
