import { aggregateSkuQuantities } from './recipe-cart.util';

describe('aggregateSkuQuantities', () => {
  it('merges quantities for the same product at the same store', () => {
    const result = aggregateSkuQuantities([
      {
        storeId: 'cargills',
        productId: 'coriander',
        quantity: 50,
        unit: 'g',
        item: 'cilantro',
      },
      {
        storeId: 'cargills',
        productId: 'coriander',
        quantity: 50,
        unit: 'g',
        item: 'coriander leaves',
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(100);
    expect(result[0].items).toEqual(['cilantro', 'coriander leaves']);
  });

  it('keeps products from different stores or SKUs separate', () => {
    const result = aggregateSkuQuantities([
      {
        storeId: 'cargills',
        productId: 'salt',
        quantity: 1,
        unit: 'g',
        item: 'sea salt',
      },
      {
        storeId: 'keells',
        productId: 'salt',
        quantity: 1,
        unit: 'g',
        item: 'kosher salt',
      },
    ]);

    expect(result).toHaveLength(2);
  });

  it('reports incompatible units instead of silently mispricing a shared SKU', () => {
    expect(() =>
      aggregateSkuQuantities([
        {
          storeId: 'cargills',
          productId: 'salt',
          quantity: 1,
          unit: 'g',
          item: 'sea salt',
        },
        {
          storeId: 'cargills',
          productId: 'salt',
          quantity: 1,
          unit: 'unit',
          item: 'kosher salt',
        },
      ]),
    ).toThrow(/incompatible units/);
  });
});
