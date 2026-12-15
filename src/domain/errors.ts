export type DomainErrorCode =
  | 'INVALID_MONEY' | 'INVALID_QUANTITY' | 'INVALID_PERCENTAGE' | 'DISCOUNT_TOO_LARGE'
  | 'UNBALANCED_JOURNAL' | 'INSUFFICIENT_STOCK' | 'RETURN_LIMIT_EXCEEDED'
  | 'CROSS_BUSINESS_REFERENCE' | 'DUPLICATE_OPERATION' | 'INVALID_ALLOCATION'
  | 'WORKSPACE_RECOVERY_REQUIRED' | 'DOCUMENT_NUMBER_AUTHORITY_REQUIRED';

export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
  }
}
