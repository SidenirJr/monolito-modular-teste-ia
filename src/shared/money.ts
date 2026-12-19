import { ValidationError } from './errors.ts';

/**
 * Representa valores monetários em centavos (inteiros) para evitar erros de ponto flutuante.
 * Exemplo: R$ 19,90 -> 1990 centavos.
 */
export function assertValidCents(amountCents: number, fieldName = 'amountCents'): void {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new ValidationError(
      `Campo '${fieldName}' deve ser um inteiro não-negativo em centavos.`,
      { fieldName, received: amountCents },
    );
  }
}

export function assertPositiveCents(amountCents: number, fieldName = 'amountCents'): void {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new ValidationError(`Campo '${fieldName}' deve ser um inteiro positivo em centavos.`, {
      fieldName,
      received: amountCents,
    });
  }
}

export function formatCentsBRL(amountCents: number): string {
  return `R$ ${(amountCents / 100).toFixed(2)}`;
}
