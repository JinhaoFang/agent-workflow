# 界面设计三档样品

同一份内容（虚构的赶海向导小站「退潮去」），平常、中间、不平常各做一页，用来对齐“好看要撑起多少”，也是 `ui-design` 技能的来源。设计负责人亲手做，2026-12-30，spec #85、工单 #104。

- **打开**：`python3 -m http.server 18997 --directory prototype/ui-samples/dist`，浏览器开 `http://127.0.0.1:18997/`。`dist/` 里每页一个文件，字体已经嵌好，也可以直接双击。
- **怎么看**：第二页慢慢滚到底；第三页按住月亮往下拖，在沙上划一划，再点“走过去”。
- **重新打包**：`python3 prototype/ui-samples/build.py g1 g2 g3 index`。需要 `uv`，并把三种字体放进 `fonts/`，路径见各页开头的 `@font`：得意黑 `smiley/SmileySans-Oblique.ttf`、思源宋体可变字重 `notoserif.ttf`（Google Fonts 的 Noto Serif SC）、朱雀仿宋 `zhuque/ZhuqueFangsong-Regular.ttf`。三种都是 SIL OFL 许可，可以商用和内嵌。
- **没有验证的**：第三页只用软件渲染跑过，没有在真的显卡和手机上看流畅度；声音没有听过。

用户看过以后说“先这样吧”，没有逐页提意见。以后有意见，先改这里，再改技能。
