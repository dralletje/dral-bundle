import { sum, product, square } from "math-core";

export function add(a: number, b: number): number {
  return sum(a, b);
}

export function multiply(a: number, b: number): number {
  return product(a, b);
}

export function squareOf(n: number): number {
  return square(n);
}

export function greet(name: string): string {
  return `Hello, ${name}! Welcome to the bundle test.`;
}
