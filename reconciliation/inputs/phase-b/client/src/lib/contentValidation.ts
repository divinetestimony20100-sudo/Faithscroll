export function validCarouselFileCount(count: number): boolean {
  return Number.isInteger(count) && count >= 2 && count <= 10;
}
