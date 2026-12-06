/** A valid JSON number that JavaScript would change before the database sees it. */
export class JsonNumberPrecisionError extends Error {
  readonly value: unknown;
  constructor(value: unknown) {
    super('Use strings for numeric values that cannot be transported exactly.');
    this.value = value;
  }
}

// Compare decimal values without expanding an exponent or converting the
// original coefficient through Number. Equivalent JSON spellings such as
// 1.2300e2 and 123 have the same representation here.
function decimalValue(token: string): string {
  const [, sign, whole, fraction = '', exponent = '0'] =
    /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token)!;
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  const scale = BigInt(exponent) - BigInt(fraction.length) + BigInt(digits.length - significant.length);
  return sign + significant + 'e' + scale;
}

export function parseLifeJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  // Syntax has already been checked. Skip quoted strings, including escaped
  // quotes, so numeric identifiers represented as strings are left intact.
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      while (++i < text.length) {
        if (text[i] === '\\') i++;
        else if (text[i] === '"') break;
      }
    } else if (text[i] === '-' || (text[i] >= '0' && text[i] <= '9')) {
      let end = i + 1;
      while (end < text.length && '0123456789eE.+-'.includes(text[end])) end++;
      const token = text.slice(i, end);
      const number = Number(token);
      if (!Number.isFinite(number) || decimalValue(token) !== decimalValue(String(number))) {
        throw new JsonNumberPrecisionError(value);
      }
      i = end - 1;
    }
  }
  return value;
}
