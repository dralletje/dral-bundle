export const D = () => <div />;
export interface DProps { d: string }
declare global { namespace JSX { interface IntrinsicElements { div: {} } type Element = unknown } }
