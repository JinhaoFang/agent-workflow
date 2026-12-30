"""把 src 里的页面打包成单个 HTML：按页面用到的字裁剪字体，转成 woff2 写进样式。用法：build.py <名字>…
页面里写 @font(名字, 字体文件, 字重或空, 额外字符)；一行一个。"""
import base64, os, re, subprocess, sys, tempfile
H = os.path.dirname(os.path.abspath(__file__))
def one(name):
    s = open(f'{H}/src/{name}.html', encoding='utf-8').read()
    s = re.sub(r'<!--include (\S+)-->', lambda m: open(f'{H}/src/{m[1]}', encoding='utf-8').read(), s)
    chars = ''.join(sorted(set(re.sub(r'@font\(.*\)', '', s)) | set('0123456789:.–—，。、：；“”‘’？！·%')))
    def face(m):
        fam, path, wght, extra = [x.strip() for x in m[1].split(',')]
        with tempfile.TemporaryDirectory() as d:
            src = f'{H}/fonts/{path}'
            if wght:
                subprocess.run(['uvx', '--from', 'fonttools[woff]', 'fonttools', 'varLib.instancer', src, f'wght={wght}', '-o', f'{d}/i.ttf', '-q'], check=True, capture_output=True); src = f'{d}/i.ttf'
            open(f'{d}/t', 'w', encoding='utf-8').write(chars + extra)
            subprocess.run(['uvx', '--from', 'fonttools[woff]', 'pyftsubset', src, f'--text-file={d}/t', '--flavor=woff2', '--layout-features=*', f'--output-file={d}/o'], check=True, capture_output=True)
            b = open(f'{d}/o', 'rb').read()
        print(name, fam, len(b) // 1024, 'KB')
        return f"@font-face{{font-family:'{fam}';src:url(data:font/woff2;base64,{base64.b64encode(b).decode()}) format('woff2');font-display:block}}"
    s = re.sub(r'@font\((.*)\)', face, s); os.makedirs(f'{H}/dist', exist_ok=True); open(f'{H}/dist/{name}.html', 'w', encoding='utf-8').write(s)
for n in sys.argv[1:]: one(n)
