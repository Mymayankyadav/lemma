/** A valid JSON number that JavaScript would change before the database sees it. */
export class JsonNumberPrecisionError extends Error {
  readonly value: unknown;
  readonly argumentsOnly: boolean;
  readonly invalidId: boolean;
  constructor(value: unknown, argumentsOnly: boolean, invalidId: boolean) {
    super('Use strings for numeric values that cannot be transported exactly.');
    this.value = value;
    this.argumentsOnly = argumentsOnly;
    this.invalidId = invalidId;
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

function skipWhitespace(text: string, offset: number) {
  while (offset < text.length && ' \r\n\t'.includes(text[offset])) offset++;
  return offset;
}

export function parseLifeJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  // Syntax has already been checked. Skip quoted strings, including escaped
  // quotes. Track the envelope and the tool's arguments without recursing
  // through an untrusted payload or changing any decoded numeric value.
  let depth = 0;
  let paramsAt = -1, argsAt = -1, idAt = -1;
  let inParams = false, inArgs = false;
  let invalidArguments = false, invalidEnvelope = false, invalidId = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      const start = i;
      while (++i < text.length) {
        if (text[i] === '\\') i++;
        else if (text[i] === '"') break;
      }
      if (depth === 1 || (inParams && depth === 2)) {
        const colon = skipWhitespace(text, i + 1);
        if (text[colon] !== ':') continue;
        const key = JSON.parse(text.slice(start, i + 1));
        const next = skipWhitespace(text, colon + 1);
        if (depth === 1 && key === 'params' && text[next] === '{') paramsAt = next;
        if (depth === 1 && key === 'id') idAt = next;
        if (depth === 2 && key === 'arguments' && text[next] === '{') argsAt = next;
      }
    } else if (text[i] === '{' || text[i] === '[') {
      depth++;
      if (i === paramsAt) inParams = true;
      if (i === argsAt) inArgs = true;
    } else if (text[i] === '}' || text[i] === ']') {
      if (depth === 3) inArgs = false;
      if (depth === 2) inParams = false;
      depth--;
    } else if (text[i] === '-' || (text[i] >= '0' && text[i] <= '9')) {
      let end = i + 1;
      while (end < text.length && '0123456789eE.+-'.includes(text[end])) end++;
      const token = text.slice(i, end);
      const number = Number(token);
      if (!Number.isFinite(number) || decimalValue(token) !== decimalValue(String(number))) {
        if (inArgs) invalidArguments = true;
        else invalidEnvelope = true;
        if (i === idAt) invalidId = true;
      }
      i = end - 1;
    }
  }
  if (invalidArguments || invalidEnvelope) throw new JsonNumberPrecisionError(value, !invalidEnvelope, invalidId);
  return value;
}
