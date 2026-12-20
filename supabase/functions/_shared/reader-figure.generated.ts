// @ts-nocheck
// Generated from the OS-L31 figure validator. To refresh: node tests/mcp/reader-figure-bundle.mjs --write

// src/reader/figures/complex.ts
var re = (z) => typeof z === "number" ? z : z.re;
var im = (z) => typeof z === "number" ? 0 : z.im;
var magnitude = (z) => typeof z === "number" ? Math.abs(z) : Math.hypot(z.re, z.im);
var argument = (z) => Math.atan2(im(z), re(z));
function finite(value) {
  if (!Number.isFinite(value)) throw new RangeError("The expression is undefined");
  return value;
}
function complex(real2, imaginary) {
  return imaginary === 0 ? finite(real2) : { re: finite(real2), im: finite(imaginary) };
}
function real(value) {
  if (typeof value !== "number") throw new RangeError("Expected a real number");
  return finite(value);
}
function polar(radius, angle) {
  return complex(radius * Math.cos(angle), radius * Math.sin(angle));
}
function divide(a, b) {
  if (typeof b === "number") return complex(re(a) / b, im(a) / b);
  const scale = Math.max(Math.abs(b.re), Math.abs(b.im));
  const x = b.re / scale;
  const y = b.im / scale;
  const c = re(a) / scale;
  const d = im(a) / scale;
  const norm = x * x + y * y;
  return complex((c * x + d * y) / norm, (d * x - c * y) / norm);
}
function exp(z) {
  return typeof z === "number" ? finite(Math.exp(z)) : polar(Math.exp(z.re), z.im);
}
function log(z) {
  return complex(Math.log(magnitude(z)), argument(z));
}
function sqrt(z) {
  if (typeof z === "number") return z >= 0 ? Math.sqrt(z) : complex(0, Math.sqrt(-z));
  const root = Math.sqrt(Math.abs(z.re) / 2 + magnitude(z) / 2);
  return z.re >= 0 ? complex(root, z.im / (2 * root)) : complex(Math.abs(z.im) / (2 * root), Math.sign(z.im) * root);
}
function sin(z) {
  return typeof z === "number" ? Math.sin(z) : complex(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im));
}
function cos(z) {
  return typeof z === "number" ? Math.cos(z) : complex(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im));
}
function times(a, b) {
  return complex(re(a) * re(b) - im(a) * im(b), re(a) * im(b) + im(a) * re(b));
}
function power(base, exponent) {
  if (typeof exponent !== "number" || !Number.isSafeInteger(exponent)) return exp(times(exponent, log(base)));
  let factor = exponent < 0 ? divide(1, base) : base;
  let result = 1;
  for (let remaining = Math.abs(exponent); remaining > 0; ) {
    if (remaining % 2 === 1) result = times(result, factor);
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) factor = times(factor, factor);
  }
  return result;
}
function negate(z) {
  return typeof z === "number" ? -z : complex(-z.re, -z.im);
}
function binary(operator, a, b) {
  if (typeof a === "number" && typeof b === "number") {
    switch (operator) {
      case "+":
        return finite(a + b);
      case "-":
        return finite(a - b);
      case "*":
        return finite(a * b);
      case "/":
        return finite(a / b);
      case "^":
        if (a >= 0 || Number.isInteger(b)) return finite(a ** b);
    }
  }
  switch (operator) {
    case "+":
      return complex(re(a) + re(b), im(a) + im(b));
    case "-":
      return complex(re(a) - re(b), im(a) - im(b));
    case "*":
      return times(a, b);
    case "/":
      return divide(a, b);
    case "^":
      return power(a, b);
    default:
      throw new Error("Unknown operator");
  }
}
var unaryFunctions = /* @__PURE__ */ new Map([
  ["re", re],
  ["im", im],
  ["abs", (z) => finite(magnitude(z))],
  ["arg", argument],
  ["conj", (z) => complex(re(z), -im(z))],
  ["sin", sin],
  ["cos", cos],
  ["tan", (z) => typeof z === "number" ? Math.tan(z) : divide(sin(z), cos(z))],
  ["exp", exp],
  ["log", log],
  ["sqrt", sqrt],
  ["floor", (z) => Math.floor(real(z))]
]);

// src/reader/figures/expression.ts
var EXPRESSION_LIMITS = { length: 512, tokens: 192, depth: 32 };
var constants = /* @__PURE__ */ new Map([["pi", Math.PI], ["e", Math.E], ["i", complex(0, 1)]]);
var operators = /* @__PURE__ */ new Map([["\u2212", "-"], ["\xD7", "*"], ["\xF7", "/"]]);
var numberStart = /^[\d.]/;
var identifier = /^[a-z][a-z0-9_]*$/i;
function isReservedName(name) {
  return constants.has(name) || unaryFunctions.has(name) || ["t", "winding", "min", "max", "constructor", "prototype"].includes(name);
}
function tokenize(source) {
  if (source.length > EXPRESSION_LIMITS.length) throw new SyntaxError("Expression is too long");
  const pattern = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-z][a-z0-9_]*|[+\-−*×/÷^(),]/giy;
  const tokens = [];
  let offset = 0;
  while (offset < source.length) {
    const token = pattern.exec(source)?.[0];
    if (!token) throw new SyntaxError("Unexpected character at " + (offset + 1));
    if (!/^\s/.test(token)) tokens.push(operators.get(token) ?? token);
    if (tokens.length > EXPRESSION_LIMITS.tokens) throw new SyntaxError("Too many tokens");
    offset = pattern.lastIndex;
  }
  return tokens;
}
function compileExpression(source, options = {}) {
  const tokens = tokenize(source);
  const parameters = /* @__PURE__ */ new Set();
  let index = 0;
  function take(expected) {
    if (tokens[index++] !== expected) throw new SyntaxError("Expected " + expected);
  }
  function checkDepth(depth) {
    if (depth > EXPRESSION_LIMITS.depth) throw new SyntaxError("Expression is nested too deeply");
  }
  function windingCall(depth) {
    if (!options.checkWinding) throw new SyntaxError("winding is only available in figure readouts");
    const curve = tokens[index++];
    take(",");
    const point = tokens[index++];
    take(",");
    if (!identifier.test(curve ?? "") || !identifier.test(point ?? "")) {
      throw new SyntaxError("winding needs a curve ID and a point ID");
    }
    options.checkWinding(curve, point);
    const upto = expression(0, depth + 1);
    take(")");
    return (values, t, winding2) => {
      if (!winding2) throw new RangeError("Missing figure geometry");
      return winding2(curve, point, real(upto(values, t, winding2)));
    };
  }
  function call(name, depth) {
    if (name === "winding") return windingCall(depth);
    const operation = unaryFunctions.get(name);
    const variadic = name === "min" || name === "max";
    if (!operation && !variadic) throw new SyntaxError("Unknown function " + name);
    const first = expression(0, depth + 1);
    if (operation) {
      take(")");
      return (values, t, winding2) => operation(first(values, t, winding2));
    }
    const args = [first];
    while (tokens[index] === ",") {
      index++;
      if (args.length === 16) throw new SyntaxError("Too many function arguments");
      args.push(expression(0, depth + 1));
    }
    take(")");
    const compare = name === "min" ? Math.min : Math.max;
    return (values, t, winding2) => compare(...args.map((arg) => real(arg(values, t, winding2))));
  }
  function prefix(depth) {
    const token = tokens[index++];
    if (token === "+" || token === "-") {
      const value = expression(3, depth + 1);
      return token === "+" ? value : (values, t, winding2) => negate(value(values, t, winding2));
    }
    if (token === "(") {
      const value = expression(0, depth + 1);
      take(")");
      return value;
    }
    if (!token) throw new SyntaxError("Expected an expression");
    if (numberStart.test(token)) {
      const number = Number(token);
      if (!Number.isFinite(number)) throw new SyntaxError("Number is out of range");
      return () => number;
    }
    if (!identifier.test(token)) throw new SyntaxError("Unexpected token " + token);
    if (tokens[index] === "(") {
      index++;
      return call(token, depth);
    }
    const constant2 = constants.get(token);
    if (constant2 !== void 0) return () => constant2;
    if (token === "t" && options.allowT) return (_, t) => {
      if (t === void 0) throw new RangeError("Missing curve parameter t");
      return t;
    };
    if (!options.names?.has(token) || isReservedName(token)) throw new SyntaxError("Unknown identifier " + token);
    parameters.add(token);
    return (values) => {
      const value = values.get(token);
      if (value === void 0 || !Number.isFinite(value)) throw new RangeError("Missing parameter " + token);
      return value;
    };
  }
  function expression(minPrecedence, depth) {
    checkDepth(depth);
    let left = prefix(depth);
    while (index < tokens.length) {
      const operator = tokens[index];
      const precedence = operator === "^" ? 3 : operator === "*" || operator === "/" ? 2 : operator === "+" || operator === "-" ? 1 : -1;
      if (precedence < minPrecedence) break;
      index++;
      const a = left;
      const b = expression(operator === "^" ? precedence : precedence + 1, depth + 1);
      left = (values, t, winding2) => binary(operator, a(values, t, winding2), b(values, t, winding2));
    }
    return left;
  }
  const evaluate = expression(0, 0);
  if (index !== tokens.length) throw new SyntaxError("Unexpected token " + tokens[index]);
  return { evaluate, parameters };
}

// src/reader/figures/geometry.ts
var clamp = (value, { min, max }) => Math.min(max, Math.max(min, value));
var width = ({ min, max }) => max - min;
var atFraction = (range2, fraction) => fraction === 1 ? range2.max : range2.min + fraction * width(range2);
function sampleCurve(range2, samples, at, bounds) {
  if (!Number.isInteger(samples) || samples < 2 || samples > 2e3) throw new RangeError("Expected 2\u20132000 samples");
  const points = Array.from({ length: samples }, (_, index) => at(atFraction(range2, index / (samples - 1))));
  const breaks = /* @__PURE__ */ new Set();
  const spans = (a, b, limits) => a < limits.min && b > limits.max || b < limits.min && a > limits.max;
  if (bounds) for (let index = 1; index < samples; index++) {
    const a = points[index - 1];
    const b = points[index];
    if (a && b && (spans(a.x, b.x, bounds.x) || spans(a.y, b.y, bounds.y)) && at(atFraction(range2, (index - 0.5) / (samples - 1))) === null) breaks.add(index);
  }
  return { ...range2, points, breaks };
}
function interpolate(a, b, fraction) {
  return { x: a.x * (1 - fraction) + b.x * fraction, y: a.y * (1 - fraction) + b.y * fraction };
}
function sampleIndex(curve, t) {
  const index = (clamp(t, curve) - curve.min) / width(curve) * (curve.points.length - 1);
  const nearest = Math.round(index);
  return Math.abs(index - nearest) < 1e-10 ? nearest : index;
}
function atIndex(curve, index) {
  const previous = Math.floor(index);
  const a = curve.points[previous];
  if (index === previous) return a;
  if (curve.breaks?.has(previous + 1)) return null;
  const b = curve.points[previous + 1];
  return a && b ? interpolate(a, b, index - previous) : null;
}
function curvePoint(curve, t) {
  return atIndex(curve, sampleIndex(curve, t));
}
function stepAlongCurve(curve, t, direction, range2) {
  const target = clamp(t, range2);
  if (curvePoint(curve, target)) return target;
  const index = sampleIndex(curve, target);
  const forward = direction > 0;
  for (let n = forward ? Math.ceil(index) : Math.floor(index); n >= 0 && n < curve.points.length; n += forward ? 1 : -1) {
    const value = atFraction(curve, n / (curve.points.length - 1));
    if (value < range2.min || value > range2.max) break;
    if (curve.points[n]) return value;
  }
  return null;
}
function closestDefinedParameter(curve, t, range2) {
  const target = clamp(t, range2);
  if (curvePoint(curve, target)) return target;
  const before = stepAlongCurve(curve, target, -1, range2);
  const after = stepAlongCurve(curve, target, 1, range2);
  if (before === null) return after;
  if (after === null) return before;
  return target - before <= after - target ? before : after;
}
var distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function segmentFraction(a, b, target) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return 0;
  const projection = (target.x - a.x) / length * (dx / length) + (target.y - a.y) / length * (dy / length);
  return Number.isNaN(projection) ? 0 : Math.min(1, Math.max(0, projection));
}
function nearestCurveParameter(curve, target, range2, previous) {
  const start = sampleIndex(curve, range2.min);
  const end = sampleIndex(curve, range2.max);
  let bestT = null;
  let bestDistance = Infinity;
  for (let index = Math.floor(start); index <= Math.floor(end); index++) {
    const a = curve.points[index];
    if (!a) continue;
    const b = curve.breaks?.has(index + 1) ? null : curve.points[index + 1];
    if (!b && index < start) continue;
    const u = b ? clamp(segmentFraction(a, b, target), {
      min: Math.max(0, start - index),
      max: Math.min(1, end - index)
    }) : 0;
    const candidate = b ? interpolate(a, b, u) : a;
    const candidateDistance = distance(candidate, target);
    const t = clamp(atFraction(curve, (index + u) / (curve.points.length - 1)), range2);
    if (candidateDistance < bestDistance || candidateDistance === bestDistance && previous !== void 0 && bestT !== null && Math.abs(previous - t) < Math.abs(previous - bestT)) {
      bestDistance = candidateDistance;
      bestT = t;
    }
  }
  return bestT;
}
function insideRegion(vertices, target) {
  let inside = false;
  let closest = vertices[0];
  let shortest = Infinity;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[j];
    const b = vertices[i];
    if (a.y > target.y !== b.y > target.y && target.x < (b.x - a.x) * ((target.y - a.y) / (b.y - a.y)) + a.x) inside = !inside;
    const candidate = interpolate(a, b, segmentFraction(a, b, target));
    const delta = distance(candidate, target);
    if (delta < shortest) {
      shortest = delta;
      closest = candidate;
    }
  }
  return inside ? target : closest;
}
function decimalParts(value) {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  return { units: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
}
function decimalUnits(parts, exponent) {
  return parts.units * 10n ** BigInt(parts.exponent - exponent);
}
function divideTicks(origin, step, value) {
  const start = decimalParts(origin);
  const interval = decimalParts(step);
  const target = decimalParts(value);
  const exponent = Math.min(start.exponent, interval.exponent, target.exponent);
  const delta = decimalUnits(target, exponent) - decimalUnits(start, exponent);
  const stride = decimalUnits(interval, exponent);
  return { whole: delta / stride, remainder: delta % stride, stride };
}
function sliderTickCount(range2, step) {
  const { min, max } = range2;
  const { whole, remainder, stride } = divideTicks(min, step, max);
  const index = Number(whole);
  if (remainder === 0n) return index;
  if (Number.isSafeInteger(index)) {
    const tick = tickValue(min, step, index);
    if (max === tick || 10000000000n * remainder < stride && isAtTick(max, tick, index, { range: range2, step, origin: min })) return index;
  }
  return Number(whole + 1n);
}
function tickValue(origin, step, index) {
  const start = decimalParts(origin);
  const interval = decimalParts(step);
  const exponent = Math.min(start.exponent, interval.exponent);
  const base = decimalUnits(start, exponent);
  const stride = decimalUnits(interval, exponent);
  return Number(`${base + BigInt(index) * stride}e${exponent}`);
}
function isAtTick(value, tick, index, { range: range2, step, origin = 0 }) {
  if (value === tick) return true;
  const difference = Math.abs(value - tick);
  if (difference / step > 1e-9) return false;
  if (decimalParts(value).exponent >= -6 && decimalParts(tick).exponent >= -6) return false;
  if (value === origin + Number(index) * step) return true;
  const scale = Math.max(Math.abs(range2.min), Math.abs(range2.max), step);
  return difference / scale <= 2 * Number.EPSILON;
}

// contracts/v2/reader-figure.schema.json
var reader_figure_schema_default = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.lemma.invalid/life/v2/reader-figure.schema.json",
  title: "ReaderFigureSpecV1",
  description: "A data-only interactive figure. The consumer also checks references, expression syntax, numeric ranges and the 65536-byte UTF-8 limit.",
  type: "object",
  additionalProperties: false,
  required: ["version", "title", "description", "view_box", "elements"],
  properties: {
    version: { const: 1 },
    title: { $ref: "#/$defs/ReaderFigureText" },
    description: { type: "string", minLength: 1, maxLength: 1e3, pattern: "\\S" },
    view_box: { $ref: "#/$defs/ReaderFigureViewBox" },
    axes: { type: "boolean" },
    grid: { $ref: "#/$defs/ReaderFigureGrid" },
    elements: { type: "array", maxItems: 50, items: { $ref: "#/$defs/ReaderFigureElement" } },
    parameters: { type: "array", maxItems: 16, items: { $ref: "#/$defs/ReaderFigureParameter" } },
    play: { $ref: "#/$defs/ReaderFigurePlay" },
    chips: { type: "array", maxItems: 16, items: { $ref: "#/$defs/ReaderFigureChip" } },
    readouts: { type: "array", maxItems: 16, items: { $ref: "#/$defs/ReaderFigureReadout" } }
  },
  $defs: {
    ReaderFigureText: { title: "ReaderFigureText", type: "string", minLength: 1, maxLength: 120, pattern: "\\S" },
    ReaderFigureId: { title: "ReaderFigureId", type: "string", pattern: "^[a-z][a-z0-9_]{0,31}(?![\\s\\S])" },
    ReaderFigureExpression: {
      title: "ReaderFigureExpression",
      description: "Math expression, for example -0.5 or 2*pi. Configuration fields use constant real expressions.",
      type: "string",
      minLength: 1,
      maxLength: 512
    },
    ReaderFigureColor: {
      title: "ReaderFigureColor",
      type: "string",
      enum: ["ink", "muted", "accent", "analysis", "geometry", "success"]
    },
    ReaderFigureViewBox: {
      title: "ReaderFigureViewBox",
      type: "object",
      additionalProperties: false,
      required: ["x_min", "x_max", "y_min", "y_max"],
      properties: {
        x_min: { $ref: "#/$defs/ReaderFigureExpression" },
        x_max: { $ref: "#/$defs/ReaderFigureExpression" },
        y_min: { $ref: "#/$defs/ReaderFigureExpression" },
        y_max: { $ref: "#/$defs/ReaderFigureExpression" }
      }
    },
    ReaderFigureGrid: {
      title: "ReaderFigureGrid",
      type: "object",
      additionalProperties: false,
      required: ["x_step", "y_step"],
      properties: {
        x_step: { $ref: "#/$defs/ReaderFigureExpression" },
        y_step: { $ref: "#/$defs/ReaderFigureExpression" }
      }
    },
    ReaderFigureDomain: {
      title: "ReaderFigureDomain",
      type: "object",
      additionalProperties: false,
      required: ["min", "max"],
      properties: {
        min: { $ref: "#/$defs/ReaderFigureExpression" },
        max: { $ref: "#/$defs/ReaderFigureExpression" }
      }
    },
    ReaderFigureSamples: { title: "ReaderFigureSamples", type: "integer", minimum: 2, maximum: 2e3 },
    ReaderFigurePosition: {
      title: "ReaderFigurePosition",
      oneOf: [
        {
          title: "ReaderFigureXY",
          type: "object",
          additionalProperties: false,
          required: ["kind", "x", "y"],
          properties: {
            kind: { const: "xy" },
            x: { $ref: "#/$defs/ReaderFigureExpression" },
            y: { $ref: "#/$defs/ReaderFigureExpression" }
          }
        },
        {
          title: "ReaderFigurePointPosition",
          type: "object",
          additionalProperties: false,
          required: ["kind", "point"],
          properties: { kind: { const: "point" }, point: { $ref: "#/$defs/ReaderFigureId" } }
        },
        {
          title: "ReaderFigureCurvePosition",
          type: "object",
          additionalProperties: false,
          required: ["kind", "curve", "at"],
          properties: {
            kind: { const: "on_curve" },
            curve: { $ref: "#/$defs/ReaderFigureId" },
            at: { $ref: "#/$defs/ReaderFigureExpression" }
          }
        }
      ]
    },
    ReaderFigureXYBinding: {
      title: "ReaderFigureXYBinding",
      type: "object",
      additionalProperties: false,
      required: ["x", "y"],
      properties: { x: { $ref: "#/$defs/ReaderFigureId" }, y: { $ref: "#/$defs/ReaderFigureId" } }
    },
    ReaderFigureDrag: {
      title: "ReaderFigureDrag",
      oneOf: [
        {
          title: "ReaderFigureFreeDrag",
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: {
            kind: { const: "free" },
            snap: { $ref: "#/$defs/ReaderFigureExpression" },
            bind: { $ref: "#/$defs/ReaderFigureXYBinding" }
          }
        },
        {
          title: "ReaderFigureCurveDrag",
          type: "object",
          additionalProperties: false,
          required: ["kind", "target"],
          properties: {
            kind: { const: "curve" },
            target: { $ref: "#/$defs/ReaderFigureId" },
            parameter: { $ref: "#/$defs/ReaderFigureId" }
          }
        },
        {
          title: "ReaderFigureSegmentDrag",
          type: "object",
          additionalProperties: false,
          required: ["kind", "target"],
          properties: { kind: { const: "segment" }, target: { $ref: "#/$defs/ReaderFigureId" } }
        },
        {
          title: "ReaderFigureRegionDrag",
          type: "object",
          additionalProperties: false,
          required: ["kind", "target"],
          properties: { kind: { const: "region" }, target: { $ref: "#/$defs/ReaderFigureId" } }
        }
      ]
    },
    ReaderFigureElement: {
      title: "ReaderFigureElement",
      oneOf: [
        {
          title: "ReaderFigureFunction",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "domain", "y"],
          properties: {
            kind: { const: "function" },
            id: { $ref: "#/$defs/ReaderFigureId" },
            domain: { $ref: "#/$defs/ReaderFigureDomain" },
            samples: { $ref: "#/$defs/ReaderFigureSamples" },
            y: { $ref: "#/$defs/ReaderFigureExpression" },
            until: { $ref: "#/$defs/ReaderFigureExpression" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        },
        {
          title: "ReaderFigureParametric",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "domain", "x", "y"],
          properties: {
            kind: { const: "parametric" },
            id: { $ref: "#/$defs/ReaderFigureId" },
            domain: { $ref: "#/$defs/ReaderFigureDomain" },
            samples: { $ref: "#/$defs/ReaderFigureSamples" },
            x: { $ref: "#/$defs/ReaderFigureExpression" },
            y: { $ref: "#/$defs/ReaderFigureExpression" },
            until: { $ref: "#/$defs/ReaderFigureExpression" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        },
        {
          title: "ReaderFigureComplex",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "domain", "z"],
          properties: {
            kind: { const: "complex" },
            id: { $ref: "#/$defs/ReaderFigureId" },
            domain: { $ref: "#/$defs/ReaderFigureDomain" },
            samples: { $ref: "#/$defs/ReaderFigureSamples" },
            z: { $ref: "#/$defs/ReaderFigureExpression" },
            until: { $ref: "#/$defs/ReaderFigureExpression" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        },
        {
          title: "ReaderFigurePoint",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "label", "position"],
          properties: {
            kind: { const: "point" },
            id: { $ref: "#/$defs/ReaderFigureId" },
            label: { $ref: "#/$defs/ReaderFigureText" },
            position: { $ref: "#/$defs/ReaderFigurePosition" },
            drag: { $ref: "#/$defs/ReaderFigureDrag" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        },
        {
          title: "ReaderFigureLine",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "from", "to"],
          properties: {
            kind: { title: "ReaderFigureLineKind", type: "string", enum: ["segment", "vector"] },
            id: { $ref: "#/$defs/ReaderFigureId" },
            from: { $ref: "#/$defs/ReaderFigurePosition" },
            to: { $ref: "#/$defs/ReaderFigurePosition" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        },
        {
          title: "ReaderFigureCircle",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "center", "radius"],
          properties: {
            kind: { const: "circle" },
            id: { $ref: "#/$defs/ReaderFigureId" },
            center: { $ref: "#/$defs/ReaderFigurePosition" },
            radius: { $ref: "#/$defs/ReaderFigureExpression" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        },
        {
          title: "ReaderFigurePolygon",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "vertices"],
          properties: {
            kind: { title: "ReaderFigurePolygonKind", type: "string", enum: ["polygon", "region"] },
            id: { $ref: "#/$defs/ReaderFigureId" },
            color: { $ref: "#/$defs/ReaderFigureColor" },
            vertices: { type: "array", minItems: 3, maxItems: 100, items: { $ref: "#/$defs/ReaderFigurePosition" } }
          }
        },
        {
          title: "ReaderFigureLabel",
          type: "object",
          additionalProperties: false,
          required: ["kind", "id", "position", "text"],
          properties: {
            kind: { const: "label" },
            id: { $ref: "#/$defs/ReaderFigureId" },
            position: { $ref: "#/$defs/ReaderFigurePosition" },
            text: { $ref: "#/$defs/ReaderFigureText" },
            tex: { type: "boolean" },
            color: { $ref: "#/$defs/ReaderFigureColor" }
          }
        }
      ]
    },
    ReaderFigureParameter: {
      title: "ReaderFigureParameter",
      type: "object",
      additionalProperties: false,
      required: ["id", "label", "min", "max", "step", "initial"],
      properties: {
        id: { $ref: "#/$defs/ReaderFigureId" },
        label: { $ref: "#/$defs/ReaderFigureText" },
        min: { $ref: "#/$defs/ReaderFigureExpression" },
        max: { $ref: "#/$defs/ReaderFigureExpression" },
        step: { $ref: "#/$defs/ReaderFigureExpression" },
        initial: { $ref: "#/$defs/ReaderFigureExpression" },
        slider: { type: "boolean", description: "Set false to use a parameter without showing its slider." }
      }
    },
    ReaderFigurePlay: {
      title: "ReaderFigurePlay",
      type: "object",
      additionalProperties: false,
      required: ["parameter", "duration_ms"],
      properties: {
        parameter: { $ref: "#/$defs/ReaderFigureId" },
        duration_ms: { type: "integer", minimum: 100, maximum: 6e4 }
      }
    },
    ReaderFigureChipValue: {
      title: "ReaderFigureChipValue",
      type: "object",
      additionalProperties: false,
      required: ["parameter", "value"],
      properties: {
        parameter: { $ref: "#/$defs/ReaderFigureId" },
        value: { $ref: "#/$defs/ReaderFigureExpression" }
      }
    },
    ReaderFigureChip: {
      title: "ReaderFigureChip",
      type: "object",
      additionalProperties: false,
      required: ["label", "values"],
      properties: {
        label: { $ref: "#/$defs/ReaderFigureText" },
        values: { type: "array", minItems: 1, maxItems: 16, items: { $ref: "#/$defs/ReaderFigureChipValue" } }
      }
    },
    ReaderFigureReadoutFormat: {
      title: "ReaderFigureReadoutFormat",
      type: "string",
      enum: ["decimal", "integer", "scientific", "complex"]
    },
    ReaderFigureReadout: {
      title: "ReaderFigureReadout",
      type: "object",
      additionalProperties: false,
      required: ["label", "expression", "format"],
      properties: {
        label: { $ref: "#/$defs/ReaderFigureText" },
        expression: { $ref: "#/$defs/ReaderFigureExpression" },
        format: { $ref: "#/$defs/ReaderFigureReadoutFormat" },
        digits: { type: "integer", minimum: 0, maximum: 8 },
        unit: { $ref: "#/$defs/ReaderFigureText" }
      }
    }
  }
};

// src/reader/figures/schema.ts
var FigureSpecError = class extends Error {
  constructor(field, message) {
    super(field + ": " + message);
    this.field = field;
  }
  field;
};
var definitions = reader_figure_schema_default.$defs;
function fail(field, message) {
  throw new FigureSpecError(field, message);
}
function ownData(value, key, field) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    fail(field, "Expected a JSON data field");
  }
  return descriptor.value;
}
function decode(rule, value, field) {
  if (rule.$ref) return decode(definitions[rule.$ref.slice("#/$defs/".length)], value, field);
  if (rule.oneOf || rule.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail(field, "Expected an object");
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) fail(field, "Expected a JSON object");
    if (rule.oneOf) {
      const kind = ownData(value, "kind", field + ".kind");
      const variant = typeof kind === "string" && rule.oneOf.find(({ properties: properties2 }) => properties2?.kind?.const === kind || properties2?.kind?.enum?.includes(kind));
      if (!variant) fail(field + ".kind", "Unknown kind");
      return decode(variant, value, field);
    }
    const properties = rule.properties;
    for (const key of Reflect.ownKeys(value)) {
      const member = field + "." + String(key);
      if (typeof key !== "string" || !Object.hasOwn(properties, key)) fail(member, "Unknown field");
    }
    const result = {};
    for (const [key, property] of Object.entries(properties)) {
      const member = field + "." + key;
      if (Object.hasOwn(value, key)) result[key] = decode(property, ownData(value, key, member), member);
      else if (rule.required?.includes(key)) fail(member, "Required field");
    }
    return result;
  }
  if (rule.type === "array") {
    if (!Array.isArray(value)) fail(field, "Expected an array");
    if (value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? Infinity)) {
      fail(field, "Expected " + (rule.minItems ?? 0) + "\u2013" + rule.maxItems + " items");
    }
    if (Reflect.ownKeys(value).length !== value.length + 1) fail(field, "Expected a JSON array");
    return Array.from({ length: value.length }, (_, index) => {
      const item = field + "[" + index + "]";
      return decode(rule.items, ownData(value, index, item), item);
    });
  }
  if (rule.const !== void 0) {
    if (value !== rule.const) fail(field, "Expected " + rule.const);
  } else if (rule.type === "string") {
    if (typeof value !== "string") fail(field, "Expected text");
    if (rule.maxLength !== void 0 && value.length > rule.maxLength * 2) fail(field, "Text is too long");
    const length = rule.maxLength === void 0 && rule.minLength === void 0 ? 0 : [...value].length;
    if (length < (rule.minLength ?? 0) || length > (rule.maxLength ?? Infinity)) fail(field, "Invalid text length");
    if (rule.enum && !rule.enum.includes(value)) fail(field, "Expected one of " + rule.enum.join(", "));
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) fail(field, "Invalid text for this field");
  } else if (rule.type === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < rule.minimum || value > rule.maximum) {
      fail(field, "Expected an integer from " + rule.minimum + " to " + rule.maximum);
    }
  } else if (rule.type === "boolean") {
    if (typeof value !== "boolean") fail(field, "Expected true or false");
  } else {
    fail(field, "Unsupported figure field");
  }
  return value;
}
function decodeFigureSpec(data) {
  const result = decode(reader_figure_schema_default, data, "$");
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 64 * 1024) {
    fail("$", "Figure exceeds 64 KB of JSON");
  }
  return result;
}

// src/reader/figures/model.ts
var EMPTY = /* @__PURE__ */ new Map();
var isCurve = (element) => element.kind === "function" || element.kind === "parametric" || element.kind === "complex";
function checked(field, action) {
  try {
    return action();
  } catch (error) {
    if (error instanceof FigureSpecError) throw error;
    if (error instanceof SyntaxError || error instanceof RangeError) throw new FigureSpecError(field, error.message);
    throw error;
  }
}
function optionalValue(action) {
  try {
    return action();
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
function constant(source, field) {
  return checked(field, () => real(compileExpression(source).evaluate(EMPTY)));
}
function positive(source, field) {
  const value = constant(source, field);
  if (value <= 0) throw new FigureSpecError(field, "Expected a positive number");
  return value;
}
function range(min, max, field) {
  if (max <= min || !Number.isFinite(max - min)) throw new FigureSpecError(field, "Expected a finite range with max > min");
  return { min, max };
}
function inRange(value, limits, field) {
  if (value < limits.min || value > limits.max) throw new FigureSpecError(field, "Value is outside the parameter range");
  return value;
}
function prepareParameter(spec, field) {
  if (isReservedName(spec.id)) throw new FigureSpecError(field + ".id", "Reserved name");
  const limits = range(constant(spec.min, field + ".min"), constant(spec.max, field + ".max"), field + ".max");
  const step = positive(spec.step, field + ".step");
  const initial = inRange(constant(spec.initial, field + ".initial"), limits, field + ".initial");
  const ticks = Math.max(1, sliderTickCount(limits, step));
  if (!Number.isSafeInteger(ticks)) throw new FigureSpecError(field + ".step", "Step is too small for this range");
  return { ...limits, id: spec.id, label: spec.label, step, initial, ticks, slider: spec.slider ?? true };
}
function geometryAt(frame, id, kind) {
  const member = frame.geometry.get(id);
  return member?.kind === kind ? member : void 0;
}
function orderElements(elements) {
  const lookup = new Map(elements.map((element) => [element.id, element]));
  const visiting = /* @__PURE__ */ new Set();
  const visited = /* @__PURE__ */ new Set();
  const ordered = [];
  function visit(element) {
    if (visited.has(element.id)) return;
    visiting.add(element.id);
    for (const { id, field } of element.dependencies) {
      if (visiting.has(id)) throw new FigureSpecError(field, "Cyclic element reference");
      visit(lookup.get(id));
    }
    visiting.delete(element.id);
    visited.add(element.id);
    ordered.push(element);
  }
  for (const element of elements) visit(element);
  return ordered;
}
function compileFigure(spec) {
  const box = spec.view_box;
  const bounds = {
    x: range(constant(box.x_min, "$.view_box.x_min"), constant(box.x_max, "$.view_box.x_max"), "$.view_box.x_max"),
    y: range(constant(box.y_min, "$.view_box.y_min"), constant(box.y_max, "$.view_box.y_max"), "$.view_box.y_max")
  };
  const grid = spec.grid && { x: positive(spec.grid.x_step, "$.grid.x_step"), y: positive(spec.grid.y_step, "$.grid.y_step") };
  const parameters = /* @__PURE__ */ new Map();
  for (const [index, parameter] of (spec.parameters ?? []).entries()) {
    const field = "$.parameters[" + index + "]";
    if (parameters.has(parameter.id)) throw new FigureSpecError(field + ".id", "Duplicate parameter");
    parameters.set(parameter.id, prepareParameter(parameter, field));
  }
  const names = new Set(parameters.keys());
  const sourceElements = /* @__PURE__ */ new Map();
  const curveDomains = /* @__PURE__ */ new Map();
  for (const [index, element] of spec.elements.entries()) {
    const field = "$.elements[" + index + "]";
    if (sourceElements.has(element.id)) throw new FigureSpecError(field + ".id", "Duplicate element");
    sourceElements.set(element.id, element);
    if (isCurve(element)) {
      const min = constant(element.domain.min, field + ".domain.min");
      const max = constant(element.domain.max, field + ".domain.max");
      curveDomains.set(element.id, range(min, max, field + ".domain.max"));
    }
  }
  function parameterAt(id, field) {
    const parameter = parameters.get(id);
    if (!parameter) throw new FigureSpecError(field, "Unknown parameter " + id);
    return parameter;
  }
  function expectElement(id, field, kind) {
    const member = sourceElements.get(id);
    const correct = member && (kind === "curve" ? isCurve(member) : kind === "region" ? member.kind === "polygon" || member.kind === "region" : member.kind === kind);
    if (!correct) throw new FigureSpecError(field, "Expected a " + kind + " reference, got " + id);
  }
  function expression(source, field, allowT = false) {
    return checked(field, () => compileExpression(source, { names, allowT }));
  }
  function prepareElement(element, index) {
    const base = "$.elements[" + index + "]";
    const dependencies = [];
    const prepared = { id: element.id, color: element.color ?? "ink", dependencies };
    function reference(id, field, kind) {
      expectElement(id, field, kind);
      dependencies.push({ id, field });
    }
    function position(spec2, field) {
      switch (spec2.kind) {
        case "xy": {
          const x = expression(spec2.x, field + ".x");
          const y = expression(spec2.y, field + ".y");
          return (frame) => ({ x: real(x.evaluate(frame.values)), y: real(y.evaluate(frame.values)) });
        }
        case "point":
          reference(spec2.point, field + ".point", "point");
          return (frame) => geometryAt(frame, spec2.point, "point")?.position ?? null;
        case "on_curve": {
          reference(spec2.curve, field + ".curve", "curve");
          const at = expression(spec2.at, field + ".at");
          return (frame) => {
            const member = geometryAt(frame, spec2.curve, "curve");
            return member ? curvePoint(member.curve, real(at.evaluate(frame.values))) : null;
          };
        }
      }
    }
    function freeControl(drag, point) {
      const snap = drag.snap === void 0 ? void 0 : positive(drag.snap, base + ".drag.snap");
      if (!drag.bind) return { kind: "free", bounds, snap };
      const x = parameterAt(drag.bind.x, base + ".drag.bind.x");
      const y = parameterAt(drag.bind.y, base + ".drag.bind.y");
      if (x === y || point.position.kind !== "xy" || point.position.x.trim() !== x.id || point.position.y.trim() !== y.id) {
        throw new FigureSpecError(base + ".drag.bind", "Bind two distinct parameters used as the point\u2019s x and y");
      }
      const field = base + ".drag.bind";
      return {
        kind: "free",
        snap,
        bind: { x, y },
        bounds: {
          x: range(Math.max(bounds.x.min, x.min), Math.min(bounds.x.max, x.max), field + ".x"),
          y: range(Math.max(bounds.y.min, y.min), Math.min(bounds.y.max, y.max), field + ".y")
        }
      };
    }
    switch (element.kind) {
      case "function":
      case "parametric":
      case "complex": {
        const domain = curveDomains.get(element.id);
        const until = element.until === void 0 ? void 0 : expression(element.until, base + ".until");
        const z = element.kind === "complex" ? expression(element.z, base + ".z", true) : void 0;
        const x = element.kind === "parametric" ? expression(element.x, base + ".x", true) : void 0;
        const y = element.kind === "complex" ? void 0 : expression(element.y, base + ".y", true);
        const dependent = [.../* @__PURE__ */ new Set([...z?.parameters ?? [], ...x?.parameters ?? [], ...y?.parameters ?? []])];
        let cache;
        return { ...prepared, resolve({ values }) {
          if (!cache || dependent.some((name, n) => values.get(name) !== cache.values[n])) {
            const curve = sampleCurve(domain, element.samples ?? 256, (t) => optionalValue(() => {
              if (z) {
                const value = z.evaluate(values, t);
                return { x: re(value), y: im(value) };
              }
              return { x: x ? real(x.evaluate(values, t)) : t, y: real(y.evaluate(values, t)) };
            }), bounds);
            cache = { values: dependent.map((name) => values.get(name)), curve };
          }
          const end = until ? clamp(real(until.evaluate(values)), domain) : domain.max;
          return { kind: "curve", curve: cache.curve, until: end };
        } };
      }
      case "point": {
        const start = position(element.position, base + ".position");
        const { drag, label, id } = element;
        if (!drag) return { ...prepared, resolve(frame) {
          const position2 = start(frame);
          return position2 ? { kind: "point", position: position2, label } : null;
        } };
        if (drag.kind === "free") {
          const control = freeControl(drag, element);
          return { ...prepared, resolve(frame) {
            const move = frame.moves.get(id);
            const position2 = typeof move === "object" ? move : start(frame);
            return position2 ? {
              kind: "point",
              label,
              control,
              position: { x: clamp(position2.x, control.bounds.x), y: clamp(position2.y, control.bounds.y) }
            } : null;
          } };
        }
        reference(drag.target, base + ".drag.target", drag.kind);
        if (drag.kind === "curve") {
          const bound = drag.parameter === void 0 ? void 0 : parameterAt(drag.parameter, base + ".drag.parameter");
          const original = element.position.kind === "on_curve" && element.position.curve === drag.target ? expression(element.position.at, base + ".position.at") : void 0;
          if (bound && (!original || element.position.kind !== "on_curve" || element.position.at.trim() !== bound.id)) {
            throw new FigureSpecError(base + ".drag.parameter", "Use this parameter as the point\u2019s position on the drag curve");
          }
          const domain = curveDomains.get(drag.target);
          const limits = bound ? { min: Math.max(domain.min, bound.min), max: Math.min(domain.max, bound.max) } : domain;
          if (limits.max <= limits.min) {
            throw new FigureSpecError(base + ".drag.parameter", "The parameter and the curve need an overlapping range");
          }
          return { ...prepared, resolve(frame) {
            const curve = geometryAt(frame, drag.target, "curve")?.curve;
            if (!curve) return null;
            const move = frame.moves.get(id);
            let at = null;
            if (typeof move === "number") at = move;
            else if (original) at = real(original.evaluate(frame.values));
            else {
              const initial = start(frame);
              if (initial) at = nearestCurveParameter(curve, initial, limits);
            }
            if (at === null) return null;
            at = closestDefinedParameter(curve, at, limits);
            if (at === null) return null;
            const position2 = curvePoint(curve, at);
            return position2 ? { kind: "point", position: position2, label, control: { kind: "curve", at, curve, limits, parameter: bound } } : null;
          } };
        }
        if (drag.kind === "segment") {
          return { ...prepared, resolve(frame) {
            const line = geometryAt(frame, drag.target, "segment");
            if (!line) return null;
            const move = frame.moves.get(id);
            const initial = typeof move === "number" ? null : start(frame);
            const at = typeof move === "number" ? move : initial ? segmentFraction(line.from, line.to, initial) : null;
            if (at === null) return null;
            return {
              kind: "point",
              label,
              position: interpolate(line.from, line.to, at),
              control: { kind: "segment", from: line.from, to: line.to, at }
            };
          } };
        }
        return { ...prepared, resolve(frame) {
          const area = geometryAt(frame, drag.target, "region") ?? geometryAt(frame, drag.target, "polygon");
          const move = frame.moves.get(id);
          const initial = typeof move === "object" ? move : start(frame);
          return area && initial ? {
            kind: "point",
            label,
            position: insideRegion(area.vertices, initial),
            control: { kind: "region", vertices: area.vertices }
          } : null;
        } };
      }
      case "segment":
      case "vector": {
        const from = position(element.from, base + ".from");
        const to = position(element.to, base + ".to");
        return { ...prepared, resolve(frame) {
          const a = from(frame);
          const b = to(frame);
          return a && b ? { kind: element.kind, from: a, to: b } : null;
        } };
      }
      case "circle": {
        const center = position(element.center, base + ".center");
        const radius = expression(element.radius, base + ".radius");
        return { ...prepared, resolve(frame) {
          const origin = center(frame);
          const length = real(radius.evaluate(frame.values));
          return origin && length >= 0 ? { kind: "circle", center: origin, radius: length } : null;
        } };
      }
      case "polygon":
      case "region": {
        const vertices = element.vertices.map((vertex, n) => position(vertex, base + ".vertices[" + n + "]"));
        return { ...prepared, resolve(frame) {
          const points = vertices.map((vertex) => vertex(frame));
          return points.every((point) => point !== null) ? { kind: element.kind, vertices: points } : null;
        } };
      }
      case "label": {
        const anchor = position(element.position, base + ".position");
        return { ...prepared, resolve(frame) {
          const position2 = anchor(frame);
          return position2 ? { kind: "label", position: position2, text: element.text, tex: element.tex ?? false } : null;
        } };
      }
    }
  }
  function prepareChip(chip, index) {
    const values = /* @__PURE__ */ new Map();
    for (const [n, setting] of chip.values.entries()) {
      const field = "$.chips[" + index + "].values[" + n + "]";
      const parameter = parameterAt(setting.parameter, field + ".parameter");
      if (values.has(parameter.id)) throw new FigureSpecError(field + ".parameter", "Duplicate chip value");
      values.set(parameter.id, inRange(constant(setting.value, field + ".value"), parameter, field + ".value"));
    }
    return { label: chip.label, values };
  }
  const elements = spec.elements.map(prepareElement);
  const readouts = (spec.readouts ?? []).map((readout, index) => {
    const field = "$.readouts[" + index + "].expression";
    return { spec: readout, expression: checked(field, () => compileExpression(readout.expression, {
      names,
      checkWinding(curve, point) {
        expectElement(curve, field, "curve");
        expectElement(point, field, "point");
      }
    })) };
  });
  const play = spec.play && { parameter: parameterAt(spec.play.parameter, "$.play.parameter"), duration: spec.play.duration_ms };
  return {
    spec,
    bounds,
    grid,
    elements,
    evaluationOrder: orderElements(elements),
    readouts,
    play,
    parameters: [...parameters.values()],
    chips: (spec.chips ?? []).map(prepareChip)
  };
}
function prepareReaderFigure(data) {
  try {
    return { ok: true, figure: compileFigure(decodeFigureSpec(data)) };
  } catch (error) {
    if (!(error instanceof FigureSpecError)) throw error;
    return { ok: false, field: error.field, message: error.message };
  }
}
export {
  prepareReaderFigure,
  reader_figure_schema_default as readerFigureSchema
};
