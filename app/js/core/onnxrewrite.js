// Rewrites BiRefNet's ONNX file so a browser can run it, with the same answer (within 0.00001). As exported,
// - each deformable convolution is taken apart into about 110 gather and multiply steps, several of which make 784 MB pictures: 6.7 GB at its peak, more than a browser can
//   give. Here each is one DeformConv (ONNX opset 19): 1.9 GB, and more than twice as fast;
// - the picture is cut into tiles by splitting it into up to 32 columns, those into rows, and joining up to 1024 tiles as channels: more inputs than a graphics card takes in
//   one step. Here that is a reshape, a transpose and a reshape.
// Done on the model's own file as it is downloaded (core/subjectmodel.js), by reading only the parts of its protocol buffer that matter: the graph's nodes.

const text = new TextDecoder();
const utf8 = new TextEncoder();

// The fields of a protocol buffer message: { no, wire, from (where the field starts, its tag), at, end (its value), value (a varint) }.
function* fields(b, pos, end) {
  const varint = () => {
    let v = 0;
    let k = 1;
    for (;;) {
      if (pos >= end) throw new Error('Not an ONNX model');
      const c = b[pos++];
      v += (c & 127) * k;
      if (c < 128) return v;
      k *= 128;
    }
  };
  while (pos < end) {
    const from = pos;
    const tag = varint();
    const wire = tag % 8;
    const f = { no: Math.floor(tag / 8), wire, from, at: pos, end: pos, value: 0 };
    if (wire === 0) f.value = varint();
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else if (wire === 2) {
      const n = varint();
      f.at = pos;
      pos += n;
    } else throw new Error('Not an ONNX model');
    f.end = pos;
    if (pos > end) throw new Error('Not an ONNX model');
    yield f;
  }
}

function varintBytes(v) {
  const out = [];
  while (v > 127) {
    out.push((v % 128) + 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const bytesField = (no, bytes) => concat([varintBytes(no * 8 + 2), varintBytes(bytes.length), bytes]);
const stringField = (no, s) => bytesField(no, utf8.encode(s));
const intField = (no, v) => Uint8Array.from([...varintBytes(no * 8), ...varintBytes(v)]);
// (AttributeProto: name 1, i 3, ints 8, type 20: 2 a number, 7 numbers)
const intAttribute = (name, v) => bytesField(5, concat([stringField(1, name), intField(3, v), intField(20, 2)]));
const intsAttribute = (name, list) => bytesField(5, concat([stringField(1, name), ...list.map((v) => intField(8, v)), intField(20, 7)]));

// A NodeProto: input 1, output 2, name 3, op_type 4, attribute 5.
function readNode(b, f) {
  const n = { from: f.from, end: f.end, input: [], output: [], name: '', op: '', attributes: [] };
  for (const g of fields(b, f.at, f.end)) {
    const s = () => text.decode(b.subarray(g.at, g.end));
    if (g.no === 1) n.input.push(s());
    else if (g.no === 2) n.output.push(s());
    else if (g.no === 3) n.name = s();
    else if (g.no === 4) n.op = s();
    else if (g.no === 5) n.attributes.push(g);
  }
  return n;
}

// A node's list-of-numbers attribute, or null.
function readInts(b, node, name) {
  for (const a of node.attributes) {
    let own = '';
    const ints = [];
    for (const g of fields(b, a.at, a.end)) {
      if (g.no === 1) own = text.decode(b.subarray(g.at, g.end));
      else if (g.no === 8 && g.wire === 0) ints.push(g.value);
      else if (g.no === 8) {
        // (packed)
        let v = 0;
        let k = 1;
        for (let p = g.at; p < g.end; p++) {
          v += (b[p] & 127) * k;
          k *= 128;
          if (b[p] < 128) {
            ints.push(v);
            v = 0;
            k = 1;
          }
        }
      }
    }
    if (own === name) return ints;
  }
  return null;
}

// A Constant node's whole numbers (AttributeProto: t 5; TensorProto: int64_data 7, raw_data 9), or null.
function constantInts(b, node) {
  for (const a of node ? node.attributes : []) for (const t of fields(b, a.at, a.end)) {
    if (t.no !== 5 || t.wire !== 2) continue;
    for (const g of fields(b, t.at, t.end)) {
      if (g.no !== 9 || (g.end - g.at) % 8) continue;
      const v = new DataView(b.buffer, b.byteOffset + g.at, g.end - g.at);
      return Array.from({ length: v.byteLength / 8 }, (_, i) => Number(v.getBigInt64(i * 8, true)));
    }
  }
  return null;
}

// Nodes, as the graph's fields.
const nodeField = (op, name, input, output, attributes = []) => bytesField(1, concat([...input.map((i) => stringField(1, i)), stringField(2, output), stringField(3, name), stringField(4, op), ...attributes]));
function shapeField(name, dims) {
  const raw = new DataView(new ArrayBuffer(dims.length * 8));
  dims.forEach((d, i) => raw.setBigInt64(i * 8, BigInt(d), true));
  // (a tensor of 64-bit numbers, data_type 7; type 4: the attribute holds a tensor)
  const tensor = concat([intField(1, dims.length), intField(2, 7), bytesField(9, new Uint8Array(raw.buffer))]);
  return nodeField('Constant', name, [], name, [bytesField(5, concat([stringField(1, 'value'), bytesField(5, tensor), intField(20, 4)]))]);
}

// The nodes that give what a tiling Concat does: the c x (rows h) x (columns w) picture as 1 x (columns rows c) x h x w, its tiles column by column. Null when `node` is
// not one. (Each tile: split into columns, one of them into rows, unsqueezed.)
const MANY = 8;
function tiles(b, node, from) {
  if (node.op !== 'Concat' || node.input.length <= MANY) return null;
  const up = (name, op) => (from.get(name) && from.get(name).op === op ? from.get(name) : null);
  const rowSplits = node.input.map((i) => up((up(i, 'Unsqueeze') || { input: [] }).input[0], 'Split'));
  if (!rowSplits[0]) return null;
  const rows = rowSplits[0].output.length;
  const columnSplit = up(rowSplits[0].input[0], 'Split');
  if (!columnSplit) return null;
  const columns = columnSplit.output.length;
  const size = (split) => {
    const list = constantInts(b, from.get(split.input[1]));
    return list && list.every((v) => v === list[0]) ? list[0] : 0;
  };
  const h = size(rowSplits[0]);
  const w = size(columnSplit);
  const inOrder = node.input.length === rows * columns && node.input.every((i, k) => {
    const split = rowSplits[k];
    return split && split.input[0] === columnSplit.output[Math.floor(k / rows)] && split.output.length === rows && size(split) === h && from.get(i).input[0] === split.output[k % rows];
  });
  if (!inOrder || !h || !w) return null;
  const n = (s) => `${node.name}/${s}`;
  return concat([
    shapeField(n('cut'), [-1, rows, h, columns, w]),
    shapeField(n('join'), [1, -1, h, w]),
    nodeField('Reshape', n('Reshape'), [columnSplit.input[0], n('cut')], n('tiles')),
    nodeField('Transpose', n('Transpose'), [n('tiles')], n('ordered'), [intsAttribute('perm', [3, 1, 0, 2, 4])]),
    nodeField('Reshape', n('Reshape_1'), [n('ordered'), n('join')], node.output[0]),
  ]);
}

const GROUP = '/atrous_conv/';
const OPSET = 19;

// The model `b` (an ONNX file's bytes) rewritten: { bytes, deforms, tilings } (how many of each were replaced). Throws when a group of nodes is not the one expected.
export function rewriteBiRefNet(b) {
  const model = [...fields(b, 0, b.length)];
  const graph = model.find((f) => f.no === 7);
  if (!graph) throw new Error('Not an ONNX model');
  const parts = [...fields(b, graph.at, graph.end)];
  const nodes = new Map();
  const groups = new Map();
  for (const f of parts) {
    if (f.no !== 1) continue;
    const n = readNode(b, f);
    nodes.set(f.from, n);
    const at = n.name.indexOf(GROUP);
    if (at < 0) continue;
    const key = n.name.slice(0, at + GROUP.length);
    n.group = key;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  // what each group gives the rest of the graph
  const wanted = new Map();
  for (const n of nodes.values()) for (const i of n.input) {
    if (!wanted.has(i)) wanted.set(i, new Set());
    wanted.get(i).add(n.group || '');
  }
  const swap = new Map();
  for (const [key, list] of groups) {
    const fail = () => new Error(`The model is not the one expected (${key})`);
    const conv = (kind) => list.find((n) => n.op === 'Conv' && (n.input[1] || '').includes(kind));
    const after = (n, op) => n && list.find((m) => m.op === op && m.input.includes(n.output[0]));
    const offset = conv('offset_conv');
    const sigmoid = after(conv('modulator_conv'), 'Sigmoid');
    const mask = after(sigmoid, 'Mul');
    const weight = list.flatMap((n) => n.input).find((i) => i.endsWith('regular_conv.weight'));
    const bias = list.flatMap((n) => n.input).find((i) => i.endsWith('regular_conv.bias')) || '';
    const outs = list.filter((n) => n.output.some((o) => [...(wanted.get(o) || [])].some((g) => g !== key)));
    const kernel = offset && readInts(b, offset, 'kernel_shape');
    if (!mask || !weight || !kernel || outs.length !== 1) throw fail();
    // (in the place of the group's last step, after all it reads)
    swap.set(outs[0], bytesField(1, concat([
      ...[offset.input[0], weight, offset.output[0], bias, mask.output[0]].map((i) => stringField(1, i)),
      stringField(2, outs[0].output.find((o) => [...(wanted.get(o) || [])].some((g) => g !== key))),
      stringField(3, `${key}DeformConv`),
      stringField(4, 'DeformConv'),
      intsAttribute('kernel_shape', kernel),
      intsAttribute('pads', readInts(b, offset, 'pads') || [0, 0, 0, 0]),
      intsAttribute('strides', readInts(b, offset, 'strides') || [1, 1]),
      intsAttribute('dilations', readInts(b, offset, 'dilations') || [1, 1]),
      intAttribute('group', 1),
      intAttribute('offset_group', 1),
    ])));
  }
  const deforms = swap.size;
  const from = new Map([...nodes.values()].flatMap((n) => n.output.map((o) => [o, n])));
  for (const n of nodes.values()) {
    const made = tiles(b, n, from);
    if (made) swap.set(n, made);
  }
  // What is still read, from the graph's outputs (12) back: the steps that were taken over are left out.
  const read = new Set();
  for (const f of parts) if (f.no === 12) for (const g of fields(b, f.at, f.end)) if (g.no === 1) read.add(text.decode(b.subarray(g.at, g.end)));
  const body = [];
  for (const f of [...parts].reverse()) {
    const n = nodes.get(f.from);
    // (13: the shapes of the steps in between, some of them gone)
    if (f.no === 13) continue;
    if (!n) {
      body.push(b.subarray(f.from, f.end));
      continue;
    }
    if (!n.output.some((o) => read.has(o))) continue;
    const made = swap.get(n);
    body.push(made || b.subarray(f.from, f.end));
    let inputs = n.input;
    if (made) inputs = [...fields(made, 0, made.length)].flatMap((g) => readNode(made, g).input);
    for (const i of inputs) read.add(i);
  }
  body.reverse();
  const size = body.reduce((k, p) => k + p.length, 0);
  const out = [];
  for (const f of model) {
    if (f === graph) out.push(Uint8Array.from([...varintBytes(7 * 8 + 2), ...varintBytes(size)]), ...body);
    else if (f.no === 8) {
      // (OperatorSetIdProto: domain 1, version 2; the standard operators' version raised to the one DeformConv came in)
      let domain = '';
      let version = 0;
      for (const g of fields(b, f.at, f.end)) {
        if (g.no === 1) domain = text.decode(b.subarray(g.at, g.end));
        else if (g.no === 2) version = g.value;
      }
      if (domain === '' || domain === 'ai.onnx') out.push(bytesField(8, concat([stringField(1, domain), intField(2, Math.max(OPSET, version))])));
      else out.push(b.subarray(f.from, f.end));
    } else out.push(b.subarray(f.from, f.end));
  }
  return { bytes: concat(out), deforms, tilings: swap.size - deforms };
}
