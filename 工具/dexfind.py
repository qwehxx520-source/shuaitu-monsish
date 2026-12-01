#!/usr/bin/env python3
"""在 dex 里按字符串反查类/方法（混淆包按字符串找类用）。

用法:
  python3 工具/dexfind.py dex/classes21.dex 白名单
  python3 工具/dexfind.py dex/classes21.dex 白名单,北斗      # 多关键词，逗号分隔
  python3 工具/dexfind.py dex/classes21.dex 'Lcom/.../o;' --dump   # 反汇编整类

依赖: pip install androguard
"""
import sys
import logging

logging.disable(logging.CRITICAL)
try:
    from loguru import logger as _lg
    _lg.remove()
except Exception:
    pass
from androguard.core.dex import DEX  # noqa: E402


def load(path):
    with open(path, "rb") as f:
        return DEX(f.read())


def find(dex, needles):
    for c in dex.get_classes():
        for m in c.get_methods():
            code = m.get_code()
            if not code:
                continue
            hits = set()
            for ins in code.get_bc().get_instructions():
                try:
                    s = ins.get_string()
                except Exception:
                    continue
                if s and any(n in s for n in needles):
                    hits.add(s)
            if hits:
                print(f"{c.get_name()} | {m.get_name()}{m.get_descriptor()}")
                for h in list(hits)[:6]:
                    print(f"    {h[:120]}")


def dump(dex, cls):
    for c in dex.get_classes():
        if c.get_name() != cls:
            continue
        print("CLASS", c.get_name(), "super=", c.get_superclassname())
        for m in c.get_methods():
            print(f"\n  METHOD {m.get_name()}{m.get_descriptor()}")
            code = m.get_code()
            if not code:
                continue
            for ins in code.get_bc().get_instructions():
                try:
                    out = ins.get_output()
                except Exception:
                    out = ""
                print("   ", ins.get_name(), "|", out)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    dex = load(sys.argv[1])
    arg = sys.argv[2]
    if len(sys.argv) > 3 and sys.argv[3] == "--dump":
        dump(dex, arg)
    else:
        find(dex, arg.split(","))
