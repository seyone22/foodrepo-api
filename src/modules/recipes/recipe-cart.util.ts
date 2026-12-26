export interface SkuQuantity<T, U extends string = string> {
  storeId: string;
  productId: string;
  quantity: number;
  unit: U;
  item: T;
}

export interface AggregatedSkuQuantity<T, U extends string = string> {
  storeId: string;
  productId: string;
  quantity: number;
  unit: U;
  items: T[];
}

export function aggregateSkuQuantities<T, U extends string>(
  lines: SkuQuantity<T, U>[],
): AggregatedSkuQuantity<T, U>[] {
  const grouped = new Map<string, AggregatedSkuQuantity<T, U>>();

  for (const line of lines) {
    const key = `${line.storeId}\u0000${line.productId}`;
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, {
        storeId: line.storeId,
        productId: line.productId,
        quantity: line.quantity,
        unit: line.unit,
        items: [line.item],
      });
      continue;
    }

    if (current.unit !== line.unit) {
      throw new Error(
        `Cannot aggregate SKU ${line.productId} across incompatible units (${current.unit}, ${line.unit})`,
      );
    }

    current.quantity += line.quantity;
    current.items.push(line.item);
  }

  return Array.from(grouped.values());
}
