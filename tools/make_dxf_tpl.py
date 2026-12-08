# -*- coding: utf-8 -*-
"""產生分割圖 DXF2007 的空白樣板 → nas/dxf2007.js（共作平台輸出分割圖用）

樣板照內網系統吃得下的「分割圖.dxf」設定：AC1021、UTF-8、$DWGCODEPAGE ANSI_950、$INSUNITS 4、
只有一個圖層「邊界線」（顏色 6），群組碼前面補空白（跟 AutoCAD 存出來的一樣），換行 CRLF。
ENTITIES 留空，由 core.js 的 writeDxf2007 填進 LINE／ARC 並更新 $HANDSEED。

執行：pip install ezdxf && python tools/make_dxf_tpl.py
"""
import io
import json
import os

import ezdxf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    doc = ezdxf.new('R2007', setup=False)
    doc.layers.add('邊界線', color=6)
    doc.header['$DWGCODEPAGE'] = 'ANSI_950'
    doc.header['$INSUNITS'] = 4
    doc.header['$MEASUREMENT'] = 1
    doc.header['$LUNITS'] = 2
    ms_handle = doc.modelspace().block_record_handle
    buf = io.StringIO()
    doc.write(buf)
    lines = buf.getvalue().splitlines()
    pairs = [(lines[i].strip(), lines[i + 1]) for i in range(0, len(lines) - 1, 2)]
    out, i, seed_done = [], 0, False
    while i < len(pairs):
        c, v = pairs[i]
        if c == '9' and v == '$DWGCODEPAGE':   # ezdxf 存檔時會改回 ANSI_1252
            out += [(c, v), ('3', 'ANSI_950')]
            i += 2
            continue
        if c == '9' and v == '$HANDSEED':
            out += [(c, v), ('5', '%%HANDSEED%%')]
            seed_done = int(pairs[i + 1][1], 16)
            i += 2
            continue
        if c == '2' and v == 'ENTITIES' and pairs[i - 1] == ('0', 'SECTION'):
            out.append((c, v))
            out.append(('', '%%ENTITIES%%'))
            i += 1
            while pairs[i] != ('0', 'ENDSEC'):
                i += 1
            continue
        out.append((c, v))
        i += 1
    assert seed_done
    text = ''.join('%%ENTITIES%%' if c == '' else '%3s\r\n%s\r\n' % (c, v) for c, v in out)
    js = ('/* 分割圖 DXF2007 空白樣板（tools/make_dxf_tpl.py 產生，不要手改） */\n'
          '(function (root) {\n'
          '  var T = { ms: %s, seed: %d, text: %s };\n'
          "  if (typeof module === 'object' && module.exports) module.exports = T; else root.DXF2007_TPL = T;\n"
          "})(typeof self !== 'undefined' ? self : this);\n") % (json.dumps(ms_handle), seed_done, json.dumps(text, ensure_ascii=False))
    with open(os.path.join(ROOT, 'nas', 'dxf2007.js'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(js)
    print('nas/dxf2007.js', len(js), 'bytes, modelspace', ms_handle)


if __name__ == '__main__':
    main()
