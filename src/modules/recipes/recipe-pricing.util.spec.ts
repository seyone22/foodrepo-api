import { getExpensiveStrategyScore } from './recipe-pricing.util';

describe('getExpensiveStrategyScore', () => {
  it('uses package shelf price for loose produce instead of bulk pro-rata cost', () => {
    expect(
      getExpensiveStrategyScore({
        price: 1740,
        recipeCost: 174,
        isLooseWeight: true,
      }),
    ).toBe(1740);
  });

  it('continues ranking packaged goods by recipe portion cost', () => {
    expect(
      getExpensiveStrategyScore({
        price: 200,
        recipeCost: 80,
        isLooseWeight: false,
      }),
    ).toBe(80);
  });
});
