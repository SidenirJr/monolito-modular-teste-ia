import { DomainRuleError, ValidationError } from '../../../shared/errors.ts';
import { assertPositiveCents } from '../../../shared/money.ts';

export interface ProductProps {
  sku: string;
  name: string;
  unitPriceCents: number;
  availableQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
  createdAt: string;
  updatedAt: string;
}

export class Product {
  private readonly props: ProductProps;

  constructor(props: ProductProps) {
    this.props = { ...props };
  }

  static create(input: {
    sku: string;
    name: string;
    unitPriceCents: number;
    initialQuantity: number;
    lowStockThreshold?: number;
    now?: string;
  }): Product {
    const sku = input.sku.trim().toUpperCase();
    const name = input.name.trim();

    if (!sku || !/^[A-Z0-9_-]{2,40}$/.test(sku)) {
      throw new ValidationError(
        'SKU inválido. Use de 2 a 40 caracteres alfanuméricos, hífen ou underscore.',
        { sku: input.sku },
      );
    }

    if (name.length < 2) {
      throw new ValidationError('Nome do produto deve ter ao menos 2 caracteres.');
    }

    assertPositiveCents(input.unitPriceCents, 'unitPriceCents');

    if (!Number.isInteger(input.initialQuantity) || input.initialQuantity < 0) {
      throw new ValidationError('Quantidade inicial deve ser um inteiro não-negativo.');
    }

    const lowStockThreshold = input.lowStockThreshold ?? 5;
    if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0) {
      throw new ValidationError('lowStockThreshold deve ser um inteiro não-negativo.');
    }

    const now = input.now ?? new Date().toISOString();
    return new Product({
      sku,
      name,
      unitPriceCents: input.unitPriceCents,
      availableQuantity: input.initialQuantity,
      reservedQuantity: 0,
      lowStockThreshold,
      createdAt: now,
      updatedAt: now,
    });
  }

  get sku(): string {
    return this.props.sku;
  }

  get name(): string {
    return this.props.name;
  }

  get unitPriceCents(): number {
    return this.props.unitPriceCents;
  }

  get availableQuantity(): number {
    return this.props.availableQuantity;
  }

  get reservedQuantity(): number {
    return this.props.reservedQuantity;
  }

  get lowStockThreshold(): number {
    return this.props.lowStockThreshold;
  }

  isLowStock(): boolean {
    return this.props.availableQuantity <= this.props.lowStockThreshold;
  }

  adjust(delta: number, now = new Date().toISOString()): void {
    if (!Number.isInteger(delta) || delta === 0) {
      throw new ValidationError(
        'Delta de ajuste de estoque deve ser um inteiro diferente de zero.',
      );
    }
    const nextAvailable = this.props.availableQuantity + delta;
    if (nextAvailable < 0) {
      throw new DomainRuleError(
        'INSUFFICIENT_STOCK',
        `Estoque insuficiente para ajustar ${this.props.sku}: disponível ${this.props.availableQuantity}, delta ${delta}.`,
        { sku: this.props.sku, availableQuantity: this.props.availableQuantity, delta },
      );
    }
    this.props.availableQuantity = nextAvailable;
    this.props.updatedAt = now;
  }

  reserve(quantity: number, now = new Date().toISOString()): void {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new ValidationError('Quantidade para reserva deve ser um inteiro positivo.');
    }
    if (this.props.availableQuantity < quantity) {
      throw new DomainRuleError(
        'INSUFFICIENT_STOCK',
        `Estoque insuficiente para o SKU '${this.props.sku}'. Disponível: ${this.props.availableQuantity}, solicitado: ${quantity}.`,
        {
          sku: this.props.sku,
          availableQuantity: this.props.availableQuantity,
          requestedQuantity: quantity,
        },
      );
    }
    this.props.availableQuantity -= quantity;
    this.props.reservedQuantity += quantity;
    this.props.updatedAt = now;
  }

  confirmDeduction(quantity: number, now = new Date().toISOString()): void {
    if (this.props.reservedQuantity < quantity) {
      throw new DomainRuleError(
        'INVALID_RESERVATION_STATE',
        `Quantidade reservada insuficiente para confirmar baixa do SKU '${this.props.sku}'.`,
      );
    }
    this.props.reservedQuantity -= quantity;
    this.props.updatedAt = now;
  }

  releaseReservation(quantity: number, now = new Date().toISOString()): void {
    if (this.props.reservedQuantity < quantity) {
      throw new DomainRuleError(
        'INVALID_RESERVATION_STATE',
        `Quantidade reservada insuficiente para estornar reserva do SKU '${this.props.sku}'.`,
      );
    }
    this.props.reservedQuantity -= quantity;
    this.props.availableQuantity += quantity;
    this.props.updatedAt = now;
  }

  toProps(): ProductProps {
    return { ...this.props };
  }
}
