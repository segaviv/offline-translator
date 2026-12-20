"""Let Whisper's encoder run on clips shorter than 30 seconds.

The stock ONNX encoder adds a fixed 1500-row position table, so every clip has
to be padded to 30 s. This slices the table to the real input length and drops
the unused attention outputs. Weights are untouched.

Usage: python shorten_whisper_encoder.py encoder_model_quantized.onnx out.onnx
"""
import sys
import numpy as np
import onnx
from onnx import helper, numpy_helper

src, dst = sys.argv[1:3]
m = onnx.load(src)
g = m.graph
POS = "embed_positions.weight"

add = next(n for n in g.node if POS in n.input)
hidden = next(i for i in add.input if i != POS)
consts = {"pos_i1": [1], "pos_i2": [2], "pos_i0": [0]}
for name, v in consts.items():
    g.initializer.append(numpy_helper.from_array(np.array(v, np.int64), name))
at = list(g.node).index(add)
for k, n in enumerate([
    helper.make_node("Shape", [hidden], ["pos_shape"]),
    helper.make_node("Slice", ["pos_shape", "pos_i1", "pos_i2", "pos_i0"], ["pos_len"]),
    helper.make_node("Slice", [POS, "pos_i0", "pos_len", "pos_i0"], ["pos_used"]),
]):
    g.node.insert(at + k, n)
for i, name in enumerate(add.input):
    if name == POS:
        add.input[i] = "pos_used"
keep = [o for o in g.output if o.name == "last_hidden_state"]
del g.output[:]
g.output.extend(keep)
onnx.checker.check_model(m)
onnx.save(m, dst)
print("wrote", dst)
