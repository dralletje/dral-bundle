export interface Greeting {
  message: string;
  name: string;
}

export function greet(name: string): Greeting {
  return {
    message: `Hello, ${name}!`,
    name,
  };
}
