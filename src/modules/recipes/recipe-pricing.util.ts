export interface ExpensiveOfferCandidate {
  price: number;
  recipeCost?: number;
  isLooseWeight?: boolean;
}

export function getExpensiveStrategyScore(
  offer: ExpensiveOfferCandidate,
): number {
  return offer.isLooseWeight ? offer.price : (offer.recipeCost ?? offer.price);
}
