"""供 probe-tests 调用：从标准输入读 Python 源码，用 AST 限定运算符和条件，输出 UTF-16 区间。"""
from bisect import bisect_left
import ast
import io
import json
import sys
import tokenize

source = sys.stdin.buffer.read().decode('utf-8-sig')
tree = ast.parse(source)
lines = source.split('\n')
starts = [0]
for line in lines:
    starts.append(starts[-1] + len(line) + 1)


def offset(row, byte):
    return starts[row - 1] + len(lines[row - 1].encode()[:byte].decode())


def start(node):
    return offset(node.lineno, node.col_offset)


def end(node):
    return offset(node.end_lineno, node.end_col_offset)


wide = [i for i, char in enumerate(source) if ord(char) > 65535]


def units(index):
    return index + bisect_left(wide, index)


edits = []
operators = []
for token in tokenize.generate_tokens(io.StringIO(source).readline):
    if token.type == tokenize.OP or token.string in ('is', 'not', 'in', 'and', 'or'):
        row, column = token.start
        operators.append((starts[row - 1] + column, token.string))

for node in ast.walk(tree):
    if isinstance(node, (ast.If, ast.IfExp, ast.While, ast.Assert)):
        edits.append([units(start(node.test)), units(end(node.test)), 'False'])
    if isinstance(node, ast.Compare):
        values = [node.left, *node.comparators]
    elif isinstance(node, ast.BinOp):
        values = [node.left, node.right]
    elif isinstance(node, ast.BoolOp):
        values = node.values
    else:
        continue
    for left, right in zip(values, values[1:]):
        a, b = end(left), start(right)
        between = operators[bisect_left(operators, (a,)):bisect_left(operators, (b,))]
        tokens = [(pos, text) for pos, text in between if text not in ('(', ')')]
        if tokens:
            pos, _ = tokens[0]
            last, text = tokens[-1]
            edits.append([units(pos), units(last + len(text)), None])
print(json.dumps(edits))
