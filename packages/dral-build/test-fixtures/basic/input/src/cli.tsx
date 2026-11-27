#!/usr/bin/env node
import { calculate } from './index.ts';
import { greet } from './greeting.ts';

interface Props {
  name: string;
}

function Welcome({ name }: Props) {
  return <div>Welcome, {name}!</div>;
}

const result = calculate(1, 2);
const greeting = greet('World');
console.log(`Result: ${result}`);
console.log(`Greeting: ${greeting.message}`);
