import greeting from "./greeting.txt" with { type: "text" }

export function getGreeting(): string {
  return greeting
}
