import { greet } from 'lib/greet';
import { greetFromMid } from 'mid';

// app and the vendored mid both import lib/greet: one module, so one function
export const result = String(greet === greetFromMid);
