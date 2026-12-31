// Confere o que o motor simulado responde contra os JSON Schemas que o motor
// de verdade gera (vendor/aurora/docs/schema). Uma resposta que o motor não
// daria mais reprova o teste.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';

type Schema = Record<string, unknown> & { description?: string };

const FILE = path.resolve(import.meta.dirname, '../../vendor/aurora/docs/schema/protocol-response.json');
const { $defs } = JSON.parse(readFileSync(FILE, 'utf8')) as {
  $defs: Record<string, Schema> & { Response: { anyOf: Schema[] }; Notification: Schema };
};

/** Recusa também o campo que o schema não tem: é o que sobra quando o motor
 * tira ou renomeia um campo opcional. */
function closed(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(closed);
  if (!node || typeof node !== 'object') return node;
  const copy = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, closed(value)]));
  const plain = !['$ref', 'allOf', 'anyOf', 'oneOf'].some((key) => key in copy);
  if (copy.type === 'object' && copy.properties && plain && !('additionalProperties' in copy)) {
    copy.additionalProperties = false;
  }
  return copy;
}

// `strict: false`: os formatos de número do Rust (uint32) e as descrições não
// são do JSON Schema.
const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true });
const definitions = closed($defs);
const compiled = new Map<string, ValidateFunction>();

function check(what: string, schema: Schema, value: unknown): string[] {
  let validate = compiled.get(what);
  if (!validate) {
    validate = ajv.compile({ ...(closed(schema) as Schema), $defs: definitions });
    compiled.set(what, validate);
  }
  if (validate(value)) return [];
  return validate.errors!.map((e) => `${what}${e.instancePath} ${e.message} ${JSON.stringify(e.params)}`);
}

/** O que está errado na resposta `value` do método `method`. O schema não tem
 * o nome do método num campo: ele está na descrição de cada resposta. */
export function checkResult(method: string, value: unknown): string[] {
  const schema = $defs.Response.anyOf.find((s) => s.description?.includes(`\`${method}\``));
  return schema ? check(method, schema, value) : [`${method} não está em ${path.basename(FILE)}`];
}

/** O que está errado numa notificação de uma operação. */
export function checkNotification(value: { type: string }): string[] {
  return check(`notificação ${value.type}`, $defs.Notification, value);
}
