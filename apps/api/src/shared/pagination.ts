/**
 * Uniform paginated envelope for list endpoints.
 * Services return `[rows, total]`; controllers map that through `paginate()`.
 */
export interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  hasNextPage: boolean;
}

export function paginate<T>(data: T[], total: number, page: number, limit: number): Paginated<T> {
  return {
    data,
    total,
    page,
    limit,
    hasNextPage: page * limit < total,
  };
}
