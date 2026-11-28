/** @jsxImportSource #custom-jsx */
type T = string;
export default function App() {
  const s: T = "pragma";
  return <p data-src="custom">{s}<>frag</></p>; /*@M1*/
}
