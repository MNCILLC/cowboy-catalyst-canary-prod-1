import { WarehouseValidationError } from './authorization';

export class WarehouseCartAlreadySaved extends WarehouseValidationError {
  constructor(readonly cartId: string) {
    super(
      'Your warehouse already has a saved cart. Review its items before adding more.',
      409,
      'CART_CHANGED',
    );
  }
}
