export type MathValue = number | { readonly re: number; readonly im: number }

export const re = (z: MathValue) => typeof z === 'number' ? z : z.re
export const im = (z: MathValue) => typeof z === 'number' ? 0 : z.im
export const magnitude = (z: MathValue) => typeof z === 'number' ? Math.abs(z) : Math.hypot(z.re, z.im)
export const argument = (z: MathValue) => Math.atan2(im(z), re(z))

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('The expression is undefined')
  return value
}

export function complex(real: number, imaginary: number): MathValue {
  return imaginary === 0 ? finite(real) : { re: finite(real), im: finite(imaginary) }
}

export function real(value: MathValue): number {
  if (typeof value !== 'number') throw new RangeError('Expected a real number')
  return finite(value)
}

function polar(radius: number, angle: number) {
  return complex(radius * Math.cos(angle), radius * Math.sin(angle))
}

function divide(a: MathValue, b: MathValue) {
  if (typeof b === 'number') return complex(re(a) / b, im(a) / b)
  // Normalise the divisor before multiplying so the squared magnitude stays bounded.
  const scale = Math.max(Math.abs(b.re), Math.abs(b.im))
  const x = b.re / scale
  const y = b.im / scale
  const c = re(a) / scale
  const d = im(a) / scale
  const norm = x * x + y * y
  return complex((c * x + d * y) / norm, (d * x - c * y) / norm)
}

function exp(z: MathValue) {
  return typeof z === 'number' ? finite(Math.exp(z)) : polar(Math.exp(z.re), z.im)
}

function log(z: MathValue) {
  return complex(Math.log(magnitude(z)), argument(z))
}

function sqrt(z: MathValue) {
  if (typeof z === 'number') return z >= 0 ? Math.sqrt(z) : complex(0, Math.sqrt(-z))
  const root = Math.sqrt(Math.abs(z.re) / 2 + magnitude(z) / 2)
  return z.re >= 0 ? complex(root, z.im / (2 * root)) : complex(Math.abs(z.im) / (2 * root), Math.sign(z.im) * root)
}

function sin(z: MathValue) {
  return typeof z === 'number' ? Math.sin(z) : complex(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im))
}

function cos(z: MathValue) {
  return typeof z === 'number' ? Math.cos(z) : complex(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im))
}

function times(a: MathValue, b: MathValue) {
  return complex(re(a) * re(b) - im(a) * im(b), re(a) * im(b) + im(a) * re(b))
}

function power(base: MathValue, exponent: MathValue): MathValue {
  if (typeof exponent !== 'number' || !Number.isSafeInteger(exponent)) return exp(times(exponent, log(base)))
  let factor = exponent < 0 ? divide(1, base) : base
  let result: MathValue = 1
  for (let remaining = Math.abs(exponent); remaining > 0;) {
    if (remaining % 2 === 1) result = times(result, factor)
    remaining = Math.floor(remaining / 2)
    if (remaining > 0) factor = times(factor, factor)
  }
  return result
}

export function negate(z: MathValue) {
  return typeof z === 'number' ? -z : complex(-z.re, -z.im)
}

export function binary(operator: string, a: MathValue, b: MathValue): MathValue {
  if (typeof a === 'number' && typeof b === 'number') {
    switch (operator) {
      case '+': return finite(a + b)
      case '-': return finite(a - b)
      case '*': return finite(a * b)
      case '/': return finite(a / b)
      case '^':
        if (a >= 0 || Number.isInteger(b)) return finite(a ** b)
    }
  }
  switch (operator) {
    case '+': return complex(re(a) + re(b), im(a) + im(b))
    case '-': return complex(re(a) - re(b), im(a) - im(b))
    case '*': return times(a, b)
    case '/': return divide(a, b)
    case '^': return power(a, b)
    default: throw new Error('Unknown operator')
  }
}

export const unaryFunctions = new Map<string, (z: MathValue) => MathValue>([
  ['re', re], ['im', im], ['abs', z => finite(magnitude(z))], ['arg', argument],
  ['conj', z => complex(re(z), -im(z))],
  ['sin', sin], ['cos', cos], ['tan', z => typeof z === 'number' ? Math.tan(z) : divide(sin(z), cos(z))],
  ['exp', exp], ['log', log], ['sqrt', sqrt], ['floor', z => Math.floor(real(z))],
])
